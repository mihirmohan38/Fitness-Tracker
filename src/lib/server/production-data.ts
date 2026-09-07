/**
 * Postgres implementation used by hosted deployments.
 *
 * This deliberately does not share the SQLite repository: every query below
 * addresses the durable Supabase tables directly.  `prepare: false` is
 * required for Supabase's transaction pooler (PgBouncer).
 */
import postgres, { type Sql } from "postgres";

import { blockOnePlan, lowerABlock, lowerBBlock, planForDay, type BlockOnePlan, type PlanBlock } from "@/data/block-1";
import type { ActivityEntry, ActivityWriteInput, BlockMutationInput, BlockStatus, ExerciseBaseline, HistoryDay, JsonValue, PreviousPerformance, ProgramSummary, SetEntry, SetWriteInput, TodayResponse, TrainingBlock, WeeklyReportResponse } from "@/lib/contracts";

type Row = Record<string, any>;
const terminal = new Set<BlockStatus>(["complete", "partial", "skipped", "replaced"]);

function url() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required in hosted deployments.");
  return process.env.DATABASE_URL;
}

// A lambda may serve more than one request. Reusing this small client avoids a
// TCP/TLS handshake on warm requests without creating an unbounded pool.
const globalForDb = globalThis as typeof globalThis & { trainingPostgres?: Sql; trainingProgramSeed?: Promise<void> };
function db(): Sql {
  return globalForDb.trainingPostgres ??= postgres(url(), {
    max: 1,
    prepare: false,
    idle_timeout: 20,
    connect_timeout: 10,
    onnotice: () => undefined,
  });
}

/**
 * Postgres date columns are normally returned as ISO strings, but can also be
 * hydrated as Date objects depending on the driver/runtime configuration.
 * Never use Date#toString() here: its first ten characters are a weekday, not
 * the YYYY-MM-DD value required by the scheduling helpers.
 */
export const textDate = (value: unknown) => value == null ? null : value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);
const iso = (value: unknown) => value == null ? null : new Date(String(value)).toISOString();
const parse = <T>(value: unknown, fallback: T): T => {
  if (value == null) return fallback;
  if (typeof value === "object") return value as T;
  try { return JSON.parse(String(value)) as T; } catch { return fallback; }
};
const json = (value: unknown) => JSON.stringify(value ?? {});
function assertDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`))) throw new Error("Date must use YYYY-MM-DD.");
}
const dayName = (date: string) => ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][new Date(`${date}T00:00:00Z`).getUTCDay()];
const daysBetween = (from: string, to: string) => Math.floor((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);
const addDays = (date: string, count: number) => { const d = new Date(`${date}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + count); return d.toISOString().slice(0, 10); };

async function ensureProgram(sql: Sql): Promise<void> {
  // One idempotent insert per warm serverless instance. The primary key makes
  // concurrent cold starts safe without a destructive database-wide seed.
  globalForDb.trainingProgramSeed ??= sql`insert into programs (id,name,version,starts_on,plan_json,active)
    values (${blockOnePlan.id},${blockOnePlan.name},${blockOnePlan.version},${blockOnePlan.startsOn},${json(blockOnePlan)}::jsonb,true)
    on conflict (id) do nothing`.then(() => undefined);
  try { await globalForDb.trainingProgramSeed; } catch (error) { globalForDb.trainingProgramSeed = undefined; throw error; }
}
async function plan(sql = db()): Promise<BlockOnePlan> {
  await ensureProgram(sql);
  const [row] = await sql`select plan_json from programs where active=true order by id limit 1` as Row[];
  if (!row) throw new Error("No active training program.");
  return parse(row.plan_json, blockOnePlan);
}
function summary(p: BlockOnePlan, date: string): ProgramSummary {
  const weekNumber = Math.floor(daysBetween(p.startsOn, date) / 7) + 1;
  return { id: p.id, name: p.name, version: p.version, startsOn: p.startsOn, weekNumber, totalWeeks: p.totalWeeks, isCalibration: p.calibrationWeeks.includes(weekNumber) };
}

/** Creates only the requested day's rows. Advisory lock keeps lower A/B choice stable under concurrent first loads. */
async function ensureDay(date: string, sql = db()): Promise<{ dayId: string; plan: BlockOnePlan }> {
  assertDate(date);
  const p = await plan(sql);
  const offset = daysBetween(p.startsOn, date);
  if (offset < 0 || offset >= p.totalWeeks * 7) throw new Error("Date is outside the active Block 1 range.");
  const dayId = `day_${date}`;
  await sql.begin(async tx => {
    await tx`select pg_advisory_xact_lock(hashtext('training-log:lower-alternation'))`;
    await tx`insert into days (id,date,program_id) values (${dayId},${date},${p.id}) on conflict (date) do nothing`;
    const [{ count }] = await tx`select count(*)::int as count from blocks b join days d on d.id=b.day_id where d.date < ${date}::date and b.status='complete' and b.block_key in ('lower_a','lower_b')` as Row[];
    let lower = Number(count) % 2 === 0 ? "lower_a" : "lower_b";
    const existing = await tx`select b.id,b.block_key,b.status from blocks b where b.day_id=${dayId} and b.block_key in ('lower_a','lower_b') limit 1` as Row[];
    if (existing[0] && existing[0].block_key !== lower) {
      const [evidence] = await tx`select exists(select 1 from sets where block_id=${existing[0].id}) or exists(select 1 from activities where block_id=${existing[0].id}) as value` as Row[];
      if (existing[0].status === "not_started" && !evidence.value) await tx`delete from blocks where id=${existing[0].id}`;
      else lower = existing[0].block_key;
    }
    for (const item of planForDay(dayName(date), lower as "lower_a" | "lower_b")) {
      await tx`insert into blocks (id,day_id,block_key,status) values (${`${date}_${item.key}`},${dayId},${item.key},'not_started') on conflict (day_id,block_key) do nothing`;
    }
  });
  return { dayId, plan: p };
}

function setEntry(row: Row): SetEntry { return { id: Number(row.id), blockId: row.block_id, exerciseKey: row.exercise_key, setNumber: row.set_number, loadMode: row.load_mode, loadValue: row.load_value, loadUnit: row.load_unit, bandLabel: row.band_label, reps: row.reps, leftReps: row.left_reps, rightReps: row.right_reps, rir: row.rir, restSeconds: row.rest_seconds, details: parse(row.details_json, {}), completedAt: iso(row.completed_at) }; }
function activityEntry(row: Row): ActivityEntry { return { id: Number(row.id), blockId: row.block_id, activityKey: row.activity_key, status: row.status, durationSeconds: row.duration_seconds, details: parse(row.details_json, {}), completedAt: iso(row.completed_at) }; }
function planned(p: BlockOnePlan, date: string, key: string): PlanBlock {
  const lower = key === "lower_b" ? "lower_b" : "lower_a";
  const result = planForDay(dayName(date), lower).find(x => x.key === key);
  if (!result) throw new Error(`Block ${key} is not prescribed for ${date}.`);
  return result;
}
async function baseline(sql: Sql, date: string, activity: PlanBlock["activities"][number]): Promise<ExerciseBaseline | undefined> {
  if (!activity.baseline) return undefined;
  const [row] = await sql`select s.*,d.date from sets s join blocks b on b.id=s.block_id join days d on d.id=b.day_id where s.exercise_key=${activity.key} and d.date < ${date}::date and s.completed_at is not null order by d.date desc,s.completed_at desc,s.id desc limit 1` as Row[];
  if (!row) return activity.baseline;
  const e = setEntry(row);
  const load = e.loadMode === "named_band_assistance" ? e.bandLabel : e.loadMode === "added_weight" && e.loadValue != null ? `+${e.loadValue} ${e.loadUnit ?? ""}`.trim() : e.loadValue != null ? `${e.loadValue} ${e.loadUnit ?? ""}`.trim() : e.loadMode === "bodyweight" ? "bodyweight" : e.loadMode === "no_load" ? "no load" : null;
  const result = e.leftReps != null || e.rightReps != null ? `L ${e.leftReps ?? "—"} / R ${e.rightReps ?? "—"}` : e.reps != null ? `${e.reps} reps` : null;
  return { status: "available", basis: "logged_actual", label: `Last logged ${textDate(row.date)}: ${[load, result].filter(Boolean).join(" · ") || "completed set"}`, suggested: { loadMode:e.loadMode,loadValue:e.loadValue,loadUnit:e.loadUnit,bandLabel:e.bandLabel,reps:e.reps,leftReps:e.leftReps,rightReps:e.rightReps,rir:null }, observed: { loadMode:e.loadMode,loadValue:e.loadValue,loadUnit:e.loadUnit,bandLabel:e.bandLabel,reps:e.reps,leftReps:e.leftReps,rightReps:e.rightReps,rir:e.rir }, provenance: { sourcePath:null,sourceLine:null,sourceDate:textDate(row.date),sourceSetId:e.id,evidenceKind:"logged_set",confidence:"high" } };
}
async function previous(sql: Sql, block: Row, date: string): Promise<PreviousPerformance | null> {
  const [row] = await sql`select b.*,d.date from blocks b join days d on d.id=b.day_id where b.block_key=${block.block_key} and d.date < ${date}::date and b.status <> 'not_started' order by d.date desc limit 1` as Row[];
  if (!row) return null;
  const [ss, aa] = await Promise.all([sql`select * from sets where block_id=${row.id} order by exercise_key,set_number`, sql`select * from activities where block_id=${row.id} order by id`]);
  return { date:textDate(row.date)!,status:row.status,sets:(ss as Row[]).map(setEntry),activities:(aa as Row[]).map(activityEntry) };
}
async function hydrate(sql: Sql, p: BlockOnePlan, date: string, row: Row): Promise<TrainingBlock> {
  const item = planned(p,date,row.block_key);
  const [ss, aa, prev, bases] = await Promise.all([
    sql`select * from sets where block_id=${row.id} order by id`, sql`select * from activities where block_id=${row.id} order by id`, previous(sql,row,date), Promise.all(item.activities.map(a => baseline(sql,date,a))),
  ]);
  return { id:row.id,dayId:row.day_id,blockKey:row.block_key,name:item.name,kind:item.kind,status:row.status,category:item.category,required:item.required,estimatedMinutes:item.estimatedMinutes,summary:item.summary,...(item.setupNotes?{setupNotes:item.setupNotes}:{}),startedAt:iso(row.started_at),completedAt:iso(row.completed_at),note:row.note,replacement:parse(row.replacement,null),prescription:{activities:item.activities.map((a,index)=>({...a,baseline:bases[index]}))},actual:{sets:(ss as Row[]).map(setEntry),activities:(aa as Row[]).map(activityEntry)},previousPerformance:prev };
}
async function blocksForDate(sql: Sql, p: BlockOnePlan, date: string): Promise<TrainingBlock[]> {
  const rows = await sql`select b.* from blocks b join days d on d.id=b.day_id where d.date=${date}::date` as Row[];
  const lower = rows.some(x=>x.block_key === "lower_b") ? "lower_b" : "lower_a";
  const order = planForDay(dayName(date),lower).map(x=>x.key);
  return (await Promise.all(rows.map(row=>hydrate(sql,p,date,row)))).sort((a,b)=>order.indexOf(a.blockKey)-order.indexOf(b.blockKey));
}

export async function getToday(date: string): Promise<TodayResponse> {
  const sql=db(); const { dayId, plan:p }=await ensureDay(date,sql); const all=await blocksForDate(sql,p,date); const complete=all.filter(x=>terminal.has(x.status)); const open=all.filter(x=>!terminal.has(x.status)); const main=open.find(x=>x.status==="in_progress") ?? open.find(x=>x.category==="main") ?? open.find(x=>x.required) ?? null; const required=all.filter(x=>x.required);
  return {date,dayId,dayName:dayName(date),program:summary(p,date),progress:{requiredCompleted:required.filter(x=>x.status==="complete"||x.status==="replaced").length,requiredTotal:required.length},mainBlock:main,laterBlocks:open.filter(x=>x.id!==main?.id&&x.category!=="optional"),optionalBlocks:open.filter(x=>x.id!==main?.id&&x.category==="optional"),completedBlocks:complete};
}
export async function getBlock(id: string) { const sql=db(); const [row]=await sql`select b.*,d.date from blocks b join days d on d.id=b.day_id where b.id=${id}` as Row[]; if(!row) throw new Error("Block not found."); const p=await plan(sql); const date=textDate(row.date)!; return {block:await hydrate(sql,p,date,row),date,program:summary(p,date)}; }
export async function mutateBlock(id: string,input: BlockMutationInput) {
  if(input.action==="replace"&&!input.replacement?.activityType) throw new Error("A replacement activity type is required.");
  const sql=db(); const [old]=await sql`select b.*,d.date from blocks b join days d on d.id=b.day_id where b.id=${id}` as Row[]; if(!old) throw new Error("Block not found.");
  const status:BlockStatus=input.action==="start"?"in_progress":input.action==="complete"?"complete":input.action==="skip"?"skipped":input.action==="replace"?"replaced":"partial"; const now=new Date().toISOString();
  await sql`update blocks set status=${status},note=${input.note ?? old.note},replacement=${input.action==="replace"?json(input.replacement):old.replacement == null ? null : json(old.replacement)}::jsonb,started_at=${input.action==="start"?(old.started_at ?? now):old.started_at},completed_at=${terminal.has(status)?now:null} where id=${id}`;
  return getToday(textDate(old.date)!);
}
async function prescribed(sql:Sql,blockId:string,key:string) { const found=await getBlock(blockId); return found.block.prescription.activities.find(x=>x.key===key); }
export async function writeSet(input:SetWriteInput) {
  const sql=db(); const existing=input.id ? (await sql`select * from sets where id=${input.id}` as Row[])[0] : undefined; if(input.id&&!existing) throw new Error("Set not found.");
  const blockId=input.blockId ?? existing?.block_id, exerciseKey=input.exerciseKey ?? existing?.exercise_key, setNumber=input.setNumber ?? existing?.set_number, loadMode=input.loadMode ?? existing?.load_mode; if(!blockId||!exerciseKey||!setNumber||!loadMode) throw new Error("New sets require blockId, exerciseKey, setNumber, and loadMode."); if(input.blockId&&existing&&existing.block_id!==input.blockId) throw new Error("Set not found in this block."); const activity=await prescribed(sql,blockId,exerciseKey); if(!activity||!["exercise","skill"].includes(activity.type)) throw new Error("Exercise is not prescribed in this block."); if(input.loadUnit&&!['lb','kg'].includes(input.loadUnit)) throw new Error("Load unit must be lb or kg.");
  const done=input.completed===true?new Date().toISOString():input.completed===false?null:undefined; const v={loadValue:input.loadValue!==undefined?input.loadValue:existing?.load_value??null,loadUnit:input.loadUnit!==undefined?input.loadUnit:existing?.load_unit??null,bandLabel:input.bandLabel!==undefined?input.bandLabel:existing?.band_label??null,reps:input.reps!==undefined?input.reps:existing?.reps??null,leftReps:input.leftReps!==undefined?input.leftReps:existing?.left_reps??null,rightReps:input.rightReps!==undefined?input.rightReps:existing?.right_reps??null,rir:input.rir!==undefined?input.rir:existing?.rir??null,restSeconds:input.restSeconds!==undefined?input.restSeconds:existing?.rest_seconds??null,details:input.details!==undefined?json(input.details):json(existing?.details_json),completedAt:done===undefined?existing?.completed_at??null:done};
  if((!input.id||input.completed===true)&&["external_weight","added_weight","machine_assistance"].includes(loadMode)&&(v.loadValue==null||!v.loadUnit)) throw new Error("Numerical load modes require a load value and unit."); if((!input.id||input.completed===true)&&loadMode==="named_band_assistance"&&!v.bandLabel?.trim()) throw new Error("Named band assistance requires a nonblank band label.");
  let row:Row; if(input.id) { [row]=await sql`update sets set block_id=${blockId},exercise_key=${exerciseKey},set_number=${setNumber},load_mode=${loadMode},load_value=${v.loadValue},load_unit=${v.loadUnit},band_label=${v.bandLabel},reps=${v.reps},left_reps=${v.leftReps},right_reps=${v.rightReps},rir=${v.rir},rest_seconds=${v.restSeconds},details_json=${v.details}::jsonb,completed_at=${v.completedAt} where id=${input.id} returning *`; } else { [row]=await sql`insert into sets (block_id,exercise_key,set_number,load_mode,load_value,load_unit,band_label,reps,left_reps,right_reps,rir,rest_seconds,details_json,completed_at) values (${blockId},${exerciseKey},${setNumber},${loadMode},${v.loadValue},${v.loadUnit},${v.bandLabel},${v.reps},${v.leftReps},${v.rightReps},${v.rir},${v.restSeconds},${v.details}::jsonb,${v.completedAt}) on conflict (block_id,exercise_key,set_number) do update set load_mode=excluded.load_mode,load_value=excluded.load_value,load_unit=excluded.load_unit,band_label=excluded.band_label,reps=excluded.reps,left_reps=excluded.left_reps,right_reps=excluded.right_reps,rir=excluded.rir,rest_seconds=excluded.rest_seconds,details_json=excluded.details_json,completed_at=excluded.completed_at returning *`; }
  return {set:setEntry(row),prescribedRestSeconds:activity.restSeconds??null,block:(await getBlock(blockId)).block};
}
export async function writeActivity(input:ActivityWriteInput) {
  const sql=db(); const activity=await prescribed(sql,input.blockId,input.activityKey); if(!activity) throw new Error("Activity is not prescribed in this block."); const done=input.completed===true||input.status==="complete"?new Date().toISOString():input.completed===false?null:undefined; let row:Row;
  if(input.id) { const [current]=await sql`select block_id from activities where id=${input.id}` as Row[]; if(!current||current.block_id!==input.blockId) throw new Error("Activity not found in this block."); [row]=await sql`update activities set activity_key=${input.activityKey},status=${input.status},duration_seconds=${input.durationSeconds??null},details_json=${json(input.details)}::jsonb,completed_at=${done===undefined?null:done} where id=${input.id} returning *`; } else { [row]=await sql`insert into activities (block_id,activity_key,status,duration_seconds,details_json,completed_at) values (${input.blockId},${input.activityKey},${input.status},${input.durationSeconds??null},${json(input.details)}::jsonb,${done??null}) on conflict (block_id,activity_key) do update set status=excluded.status,duration_seconds=excluded.duration_seconds,details_json=excluded.details_json,completed_at=excluded.completed_at returning *`; }
  return {activity:activityEntry(row),block:(await getBlock(input.blockId)).block};
}
async function historyDay(date:string):Promise<HistoryDay>{const sql=db();const {plan:p}=await ensureDay(date,sql);return {date,dayName:dayName(date),programWeek:summary(p,date).weekNumber,blocks:await blocksForDate(sql,p,date)};}
export async function getHistory(options:{limit?:number;offset?:number;date?:string}={}) { if(options.date){assertDate(options.date);return {days:[await historyDay(options.date)],nextOffset:null};} const sql=db();await plan(sql);const limit=Math.min(Math.max(options.limit??30,1),100),offset=Math.max(options.offset??0,0);const rows=await sql`select d.date from days d where d.note is not null or exists(select 1 from blocks b where b.day_id=d.id and (b.status <> 'not_started' or b.started_at is not null or b.completed_at is not null or b.replacement is not null or b.note is not null or exists(select 1 from sets s where s.block_id=b.id) or exists(select 1 from activities a where a.block_id=b.id))) order by d.date desc offset ${offset} limit ${limit + 1}` as Row[];const shown=rows.slice(0,limit);return {days:await Promise.all(shown.map(x=>historyDay(textDate(x.date)!))),nextOffset:rows.length>limit?offset+limit:null}; }
export async function getWeeklyReport(from:string,to:string):Promise<WeeklyReportResponse>{assertDate(from);assertDate(to);const count=daysBetween(from,to);if(count<0||count>13)throw new Error("Weekly report range must be 1 to 14 days.");const p=await plan();const end=addDays(p.startsOn,p.totalWeeks*7-1);const sessions=await Promise.all(Array.from({length:count+1},(_,i)=>addDays(from,i)).filter(d=>d>=p.startsOn&&d<=end).map(historyDay));const requiredSummary:any={not_started:0,in_progress:0,complete:0,partial:0,skipped:0,replaced:0,total:0};const missingCalibrationFields:any[]=[];const symptomNotes:any[]=[];for(const session of sessions)for(const block of session.blocks){if(block.required){requiredSummary[block.status]++;requiredSummary.total++;}for(const entry of block.actual.sets.filter(x=>x.completedAt)){const rx=block.prescription.activities.find(x=>x.key===entry.exerciseKey);const fields:string[]=[];if(rx?.rir&&entry.rir==null)fields.push("rir");if(entry.restSeconds==null)fields.push("restSeconds");if(["added_weight","external_weight","machine_assistance"].includes(entry.loadMode)&&entry.loadValue==null)fields.push("loadValue");if(entry.loadMode==="named_band_assistance"&&!entry.bandLabel)fields.push("bandLabel");if(fields.length)missingCalibrationFields.push({date:session.date,blockId:block.id,exerciseKey:entry.exerciseKey,setNumber:entry.setNumber,fields});}for(const entry of block.actual.activities){const rx=block.prescription.activities.find(x=>x.key===entry.activityKey);if(rx?.type==="check_in")symptomNotes.push({date:session.date,timing:String(entry.details.timing??rx.details?.timing??entry.activityKey),severity:typeof entry.details.severity==="number"?entry.details.severity:null,note:typeof entry.details.note==="string"?entry.details.note:null});}}return {range:{from,to},program:summary(p,sessions[0]?.date??(to<p.startsOn?p.startsOn:end)),requiredSummary,sessions,missingCalibrationFields,symptomNotes};}
export async function getProgram(){const p=await plan();return {program:p,lowerVariants:[lowerABlock,lowerBBlock]};}
export async function getExport(){const sql=db();const [ps,ds,bs,ss,aa]=await Promise.all([sql`select * from programs`,sql`select * from days order by date`,sql`select * from blocks`,sql`select * from sets order by id`,sql`select * from activities order by id`]);return {exportedAt:new Date().toISOString(),programs:(ps as Row[]).map(x=>({...x,starts_on:textDate(x.starts_on),plan:parse(x.plan_json,{}),planJson:undefined})),days:(ds as Row[]).map(d=>({...d,date:textDate(d.date),blocks:(bs as Row[]).filter(b=>b.day_id===d.id).map(b=>({...b,replacement:parse(b.replacement,null),sets:(ss as Row[]).filter(s=>s.block_id===b.id).map(setEntry),activities:(aa as Row[]).filter(a=>a.block_id===b.id).map(activityEntry)}))}))};}
