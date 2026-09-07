"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import type { JsonValue, ProgramSummary, SetWriteResponse, TrainingBlock } from "@/lib/contracts";
import { request, useNow, useResource } from "@/lib/client/api";
import { clock, completedSummary, exerciseDone, resultLabel, target } from "@/lib/client/format";
import { carryDraft, draftFor, editDraft, initialDrafts, loadModes, numberOrNull, restElapsed, restoredRest, type SetDraft, type WorkoutRest } from "@/lib/client/workout-state";
import { ErrorNotice, Icon, Loading, Modal } from "@/components/ui";
import { ExerciseEntry, LoadUnit } from "@/components/exercise-entry";
import { ActivityForm } from "@/components/activity-form";
import { movedFrom } from "@/lib/client/week-adjustment";
import styles from "@/components/training-instrument.module.css";

type BlockResponse = { block: TrainingBlock; date: string; program: ProgramSummary };
type Focus = { key: string; setNumber: number };
export function Workout({ id }: { id: string }) {
  const { data, error, reload } = useResource<BlockResponse>(`/api/blocks/${encodeURIComponent(id)}`);
  if (error) return <main className="app-shell"><Link className="text-button" href="/">Back to Today</Link><ErrorNotice message={/not found/i.test(error) ? "This workout moved or is no longer available. Return to Today to open its current schedule." : error} retry={reload} /></main>;
  if (!data) return <main className="app-shell"><Loading /></main>;
  return <WorkoutEditor key={id} initial={data} />;
}

function WorkoutEditor({ initial }: { initial: BlockResponse }) {
  const [block, setBlock] = useState(initial.block);
  const [drafts, setDrafts] = useState(() => initialDrafts(initial.block));
  const [focus, setFocus] = useState<Focus>(() => {
    const activity = initial.block.prescription.activities.find((a) => !exerciseDone(initial.block, a)) ?? initial.block.prescription.activities.at(-1)!;
    const rows = initialDrafts(initial.block)[activity.key];
    return { key: activity.key, setNumber: rows ? Math.max(1, rows.findIndex((row) => !row.done) + 1) : 1 };
  });
  const [rest, setRest] = useState<WorkoutRest | null>(() => restoredRest(initial.block));
  const restRef = useRef(rest);
  const restWrites = useRef<Promise<unknown>>(Promise.resolve());
  const [drawer, setDrawer] = useState(false);
  const [editing, setEditing] = useState<Focus | null>(null);
  const [review, setReview] = useState(false);
  const [terminal, setTerminal] = useState(false);
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState(block.note || "");
  const [replacement, setReplacement] = useState(false);
  const [sport, setSport] = useState("padel");
  const [sportMinutes, setSportMinutes] = useState("");
  const now = useNow();
  const router = useRouter();
  const activities = block.prescription.activities;
  const current = activities.find((a) => a.key === focus.key)!;
  const index = activities.findIndex((a) => a.key === focus.key);
  const completed = activities.filter((a) => exerciseDone(block, a)).length;
  const allDone = activities.filter((a) => !a.optional).every((a) => exerciseDone(block, a));
  const finished = ["complete", "partial", "replaced", "skipped"].includes(block.status);
  const missing = block.actual.sets.filter((set) => set.completedAt && (set.rir === null || set.restSeconds === null));
  const context = editing ?? focus;
  const contextActivity = activities.find((a) => a.key === context.key)!;
  const contextDraft = drafts[context.key]?.[context.setNumber - 1];

  function changeDraft(at: Focus, change: Partial<SetDraft>) {
    setDrafts((value) => ({ ...value, [at.key]: value[at.key].map((draft, i) => i === at.setNumber - 1 ? editDraft(draft, change) : draft) }));
  }
  function nextAfter(timer: WorkoutRest): Focus | null {
    if (timer.setNumber < (drafts[timer.exerciseKey]?.length ?? 0)) return { key: timer.exerciseKey, setNumber: timer.setNumber + 1 };
    const activityIndex = activities.findIndex((a) => a.key === timer.exerciseKey);
    const next = activities.slice(activityIndex + 1).find((a) => !exerciseDone(block, a));
    return next ? { key: next.key, setNumber: Math.max(1, drafts[next.key]?.findIndex((draft) => !draft.done) + 1 || 1) } : null;
  }
  const next = rest ? nextAfter(rest) : null;
  const nextActivity = next ? activities.find((a) => a.key === next.key) : null;
  const restAction = !next ? "Review workout" : next.key === rest?.exerciseKey ? "Start next set" : "Start next exercise";

  async function writeRest(timer: WorkoutRest, record: boolean) {
    const set = block.actual.sets.find((entry) => entry.id === timer.setId);
    return request<SetWriteResponse>("/api/sets", { id: timer.setId, ...(record ? { restSeconds: Math.round(restElapsed(timer, timer.endedAt ?? Date.now())) } : {}), details: { ...set?.details, restTimer: timer as unknown as JsonValue } });
  }
  function adjustRest(action: "add" | "pause") {
    const value = restRef.current;
    if (!value) return;
    const time = Date.now();
    const updated: WorkoutRest = action === "add" ? { ...value, targetSeconds: value.targetSeconds + 30 } : value.pausedAt !== null ? { ...value, pausedAt: null, pausedMs: value.pausedMs + time - value.pausedAt } : { ...value, pausedAt: time };
    restRef.current = updated; setRest(updated);
    const pending = restWrites.current.catch(() => undefined).then(() => writeRest(updated, false));
    restWrites.current = pending;
    pending.then((result) => { setBlock(result.block); setError(""); }).catch((reason: Error) => setError(`Timer change not saved. ${reason.message}`));
  }
  async function endRest(record = true, destination?: Focus) {
    const value = restRef.current;
    if (!value || saving.current) return;
    saving.current = true; setBusy(true); setError("");
    const targetFocus = destination ?? nextAfter(value);
    const ended = { ...value, endedAt: Date.now() };
    try {
      await restWrites.current.catch(() => undefined);
      const result = await writeRest(ended, record);
      setBlock(result.block); restRef.current = null; setRest(null); setDrawer(false); setEditing(null);
      if (targetFocus) { setFocus(targetFocus); setTerminal(false); }
      else { setTerminal(true); setReview(true); }
      window.scrollTo({ top: 0 });
    } catch (reason) { setError(`Rest not saved. ${(reason as Error).message}`); }
    finally { saving.current = false; setBusy(false); }
  }
  async function saveSet(at: Focus, correction = false) {
    if (saving.current) return;
    const activity = activities.find((a) => a.key === at.key)!;
    const draft = drafts[at.key][at.setNumber - 1];
    const numerical = ["external_weight", "added_weight", "machine_assistance"].includes(draft.loadMode);
    const perSide = !!(activity.reps?.perSide || activity.details?.perSide);
    const timed = !!activity.durationSeconds;
    if (numerical && numberOrNull(draft.load) === null) { setError("Enter the actual load before completing this set."); return; }
    if (draft.loadMode === "named_band_assistance" && !draft.band.trim()) { setError("Name the band used for this set."); return; }
    const hasResult = timed ? perSide ? draft.leftSeconds !== "" && draft.rightSeconds !== "" : draft.seconds !== "" : perSide ? draft.left !== "" && draft.right !== "" : draft.reps !== "" || (!!activity.details?.qualitySets && draft.seconds !== "");
    if (!hasResult) { setError(`Enter actual ${timed ? "time" : perSide ? "left and right reps" : "reps"} before completing this set.`); return; }
    saving.current = true; setBusy(true); setError("");
    const timer: WorkoutRest = { setId: draft.id ?? 0, exerciseKey: at.key, setNumber: at.setNumber, startedAt: Date.now(), targetSeconds: 120, pausedAt: null, pausedMs: 0, endedAt: null };
    const existing = block.actual.sets.find((set) => set.id === draft.id);
    try {
      await restWrites.current.catch(() => undefined);
      const result = await request<SetWriteResponse>("/api/sets", {
        id: draft.id, blockId: block.id, exerciseKey: at.key, setNumber: at.setNumber,
        loadMode: draft.loadMode, loadValue: numerical ? numberOrNull(draft.load) : null, loadUnit: numerical ? draft.unit : null, bandLabel: draft.loadMode === "named_band_assistance" ? draft.band.trim() : null,
        reps: perSide ? null : numberOrNull(draft.reps), leftReps: perSide ? numberOrNull(draft.left) : null, rightReps: perSide ? numberOrNull(draft.right) : null, rir: numberOrNull(draft.rir), completed: true,
        details: { ...existing?.details, durationSeconds: numberOrNull(draft.seconds), leftDurationSeconds: numberOrNull(draft.leftSeconds), rightDurationSeconds: numberOrNull(draft.rightSeconds), note: draft.note, variation: draft.variation, quality: draft.quality, contactHeight: draft.contactHeight, distance: numberOrNull(draft.distance), ...(!correction ? { restTimer: timer as unknown as JsonValue } : restRef.current?.setId === draft.id ? { restTimer: restRef.current as unknown as JsonValue } : {}) },
      });
      setBlock(result.block);
      setDrafts((value) => ({ ...value, [at.key]: value[at.key].map((entry, i) => i === at.setNumber - 1 ? { ...draft, id: result.set.id, done: true, touched: false, source: "Recorded actual" } : i === at.setNumber && !entry.done && !entry.touched ? carryDraft(draft, at.setNumber) : entry) }));
      if (correction) { setEditing(null); }
      else { const running = { ...timer, setId: result.set.id }; restRef.current = running; setRest(running); setDrawer(false); window.scrollTo({ top: 0 }); }
    } catch (reason) { setError(`Set not saved. Your entry is still here. ${(reason as Error).message}`); }
    finally { saving.current = false; setBusy(false); }
  }
  function goTo(key: string) {
    const rows = drafts[key];
    const destination = { key, setNumber: Math.max(1, rows?.findIndex((row) => !row.done) + 1 || 1) };
    if (rest) { endRest(true, destination); return; }
    setFocus(destination); setTerminal(false); setDrawer(false); setEditing(null); setError(""); window.scrollTo({ top: 0 });
  }
  async function finish(action: "complete" | "partial" | "replace") {
    if (saving.current) return;
    saving.current = true; setBusy(true); setError("");
    try { await request(`/api/blocks/${encodeURIComponent(block.id)}`, { action, note, ...(action === "replace" ? { replacement: { activityType: sport.trim(), durationSeconds: Math.round(Number(sportMinutes) * 60), note } } : {}) }); router.push(`/?date=${initial.date}`); }
    catch (reason) { setError((reason as Error).message); saving.current = false; setBusy(false); }
  }
  function showReview() { setDrawer(false); setEditing(null); setReview(true); }
  const restSeconds = rest ? restElapsed(rest, now) : 0;
  const overtime = rest ? restSeconds >= rest.targetSeconds : false;

  return <main className={`${styles.workoutFocus} workout-focus${rest ? " is-resting" : ""}`}>
    <header className="focus-header"><Link className="back-link" href={`/?date=${initial.date}`} aria-label="Back to Today"><Icon name="back" /></Link><h1>{block.name}</h1><span className="data workout-elapsed" aria-label="Workout elapsed time">{clock(block.startedAt ? ((block.completedAt ? Date.parse(block.completedAt) : now) - Date.parse(block.startedAt)) / 1000 : 0)}</span></header>
    <div className="workout-navigation"><div className="exercise-progress" aria-label={`${completed} of ${activities.length} activities complete`}>{activities.map((activity) => <span key={activity.key} className={exerciseDone(block, activity) ? "done" : activity.key === (rest?.exerciseKey ?? focus.key) ? "current" : ""} />)}</div><button className="text-button" onClick={() => { setDrawer(true); setEditing(null); setError(""); }}>Workout details</button></div>
    {finished ? <section className="workout-terminal"><h2>{block.name} is recorded</h2><Link className="button primary full" href={`/history/${initial.date}`}>View recorded details</Link></section> : rest ? <aside className="rest-stage" aria-label="Rest timer">
      <p className="rest-completed">✓ {activities.find((a) => a.key === rest.exerciseKey)?.name}, set {rest.setNumber} saved</p>
      <div className="rest-dominant"><p className="rest-phase" role="status">{rest.pausedAt !== null ? overtime ? "Overtime paused" : "Rest paused" : overtime ? "Overtime" : "Rest"}</p><div className="rest-clock" role="timer">{overtime ? "+" : ""}{clock(overtime ? Math.floor(restSeconds - rest.targetSeconds) : rest.targetSeconds - restSeconds)}</div><div className="rest-adjustments"><button className="button secondary" disabled={busy} onClick={() => adjustRest("pause")}>{rest.pausedAt !== null ? "Resume" : "Pause"}</button><button className="button secondary" disabled={busy} onClick={() => adjustRest("add")}>+30 sec</button></div></div>
      <div className="rest-next">{nextActivity && next ? <><span>Next</span><h2>{nextActivity.name}</h2><p>{nextActivity.sets ? `Set ${next.setNumber} of ${drafts[next.key].length}` : target(nextActivity)}</p></> : <><span>Next</span><h2>Workout review</h2><p>Check recorded work and finish.</p></>}</div>
      {error && <ErrorNotice message={error} />}<div className="state-primary"><button className="button primary full" disabled={busy} onClick={() => endRest()}>{busy ? "Saving…" : restAction}</button></div>
    </aside> : terminal ? <section className="workout-terminal"><h2>Ready to review</h2><p>{completed} of {activities.length} activities recorded</p><button className="button primary full" onClick={showReview}>Review workout</button></section> : current.sets ? <ExerciseEntry key={`${current.key}-${focus.setNumber}`} activity={current} draft={drafts[focus.key][focus.setNumber - 1]} setNumber={focus.setNumber} setCount={drafts[focus.key].length} onChange={(change) => changeDraft(focus, change)} onComplete={() => saveSet(focus, !!drafts[focus.key][focus.setNumber - 1].done)} busy={busy} error={error} correction={!!drafts[focus.key][focus.setNumber - 1].done} /> : <section className="focused-activity"><h2>{current.name}</h2>{block.blockKey === "easy_run" && <button className="text-button" onClick={() => setReplacement(true)}>Replace with sport</button>}<ActivityForm key={current.key} activity={current} block={block} disabled={finished} onSavingChange={setBusy} onSaved={(updated) => { setBlock(updated); const nextActivity = activities[index + 1]; if (nextActivity) goTo(nextActivity.key); else { setTerminal(true); setReview(true); } }} /></section>}

    {drawer && <Modal title="Workout details" onClose={() => { setDrawer(false); setEditing(null); setError(""); }}>
      {movedFrom(block) && <p className="schedule-provenance">{movedFrom(block)}</p>}
      {editing && contextDraft ? <><button className="text-button" onClick={() => { setEditing(null); setError(""); }}>Back to workout details</button><ExerciseEntry key={`${context.key}-${context.setNumber}`} activity={contextActivity} draft={contextDraft} setNumber={context.setNumber} setCount={drafts[context.key].length} onChange={(change) => changeDraft(context, change)} onComplete={() => saveSet(context, true)} busy={busy} error={error} correction /></> : <>
        {contextDraft && <section className="drawer-current"><h3>{contextActivity.name} · set {context.setNumber}</h3><div className="form-grid"><label><span>Load mode</span><select value={contextDraft.loadMode} onChange={(event) => changeDraft(context, { loadMode: event.target.value as SetDraft["loadMode"] })}>{loadModes.map((mode) => <option value={mode.value} key={mode.value}>{mode.label}</option>)}</select></label><div><span className="field-label">Load unit</span><LoadUnit value={contextDraft.unit} disabled={busy} onChange={(unit) => changeDraft(context, { unit })} /></div></div><div className="details-fields">{!!contextActivity.details?.variationRequired && <label><span>Variation used</span><input value={contextDraft.variation} onChange={(event) => changeDraft(context, { variation: event.target.value })} /></label>}{!!(contextActivity.details?.contactHeightRequired || contextActivity.details?.contactHeightOptional) && <label><span>Torso contact height</span><input value={contextDraft.contactHeight} onChange={(event) => changeDraft(context, { contactHeight: event.target.value })} /></label>}{!!(contextActivity.details?.qualityOptional || contextActivity.details?.qualitySets || contextActivity.details?.cleanLandingPriority) && <label><span>Quality</span><input value={contextDraft.quality} onChange={(event) => changeDraft(context, { quality: event.target.value })} /></label>}{!!contextActivity.details?.qualitySets && <label><span>Hold time in seconds (if timed)</span><input type="number" inputMode="decimal" value={contextDraft.seconds} onChange={(event) => changeDraft(context, { seconds: event.target.value })} /></label>}<label><span>Comment</span><textarea value={contextDraft.note} onChange={(event) => changeDraft(context, { note: event.target.value })} /></label></div>{!rest && <button className="text-button" onClick={() => setDrafts((value) => ({ ...value, [context.key]: [...value[context.key], carryDraft(value[context.key].at(-1) ?? draftFor(contextActivity), value[context.key].length)] }))}>+ Add set</button>}</section>}
        <details className="drawer-history"><summary>Recorded sets and previous training</summary>{activities.filter((a) => a.sets).map((activity) => <section key={activity.key}><h3>{activity.name}</h3>{block.actual.sets.filter((set) => set.exerciseKey === activity.key).map((set) => <button className="saved-set-link" key={set.id} onClick={() => { setEditing({ key: set.exerciseKey, setNumber: set.setNumber }); setError(""); }}> <span>Edit {activity.name}, set {set.setNumber}</span><small>{resultLabel(set)}</small></button>)}<p className="small muted">{activity.baseline?.basis === "logged_actual" ? activity.baseline.label : activity.baseline?.status === "available" ? `Plan reference: ${activity.baseline.label}` : "No baseline yet"}</p></section>)}</details>
        <h3 className="section-heading">Exercise order</h3><ol className="drawer-exercises">{activities.map((activity, i) => <li key={activity.key}><button aria-label={`${rest ? "End rest and open " : "Go to "}${activity.name}`} onClick={() => goTo(activity.key)} disabled={busy}><span className="navigator-index">{exerciseDone(block, activity) ? "✓" : i + 1}</span><span><strong>{rest ? "End rest and open " : "Go to "}{activity.name}</strong><small>{exerciseDone(block, activity) ? completedSummary(block, activity) : target(activity)}</small></span></button></li>)}</ol>
        <label><span>Session note (optional)</span><textarea value={note} onChange={(event) => setNote(event.target.value)} /></label><div className="dialog-actions">{rest ? <button className="button secondary" disabled={busy} onClick={() => endRest(false)}>End rest without recording</button> : <button className="button secondary" disabled={busy} onClick={showReview}>Review and finish</button>}</div>
      </>}
    </Modal>}
    {review && <Modal title={`${block.name} · finish review`} onClose={() => setReview(false)}><p>{completed} of {activities.length} activities complete</p>{!allDone && <div className="notice warning"><h3>Unfinished activities</h3><ul>{activities.filter((a) => !a.optional && !exerciseDone(block, a)).map((a) => <li key={a.key}>{a.name}</li>)}</ul></div>}{initial.program.isCalibration && missing.length > 0 && <details><summary>Missing calibration details</summary><ul className="plain-list">{missing.map((set) => <li key={set.id}><button className="text-button" onClick={() => { setReview(false); setDrawer(true); setEditing({ key: set.exerciseKey, setNumber: set.setNumber }); }}>{activities.find((a) => a.key === set.exerciseKey)?.name}, set {set.setNumber}</button><p className="small muted">{[set.rir === null ? "RIR" : "", set.restSeconds === null ? "Rest" : ""].filter(Boolean).join(" and ")} not recorded</p></li>)}</ul></details>}<label><span>Session note (optional)</span><textarea value={note} onChange={(event) => setNote(event.target.value)} /></label>{error && <ErrorNotice message={error} />}<div className="dialog-actions"><button className="button primary" disabled={busy} onClick={() => finish(allDone ? "complete" : "partial")}>{busy ? "Saving…" : allDone ? `Finish ${block.name}` : "Finish as partial"}</button><button className="button secondary" onClick={() => setReview(false)}>Return to workout</button></div></Modal>}
    {replacement && <Modal title="Replace run with sport" onClose={() => setReplacement(false)}><p className="muted small">The prescribed run and performed sport both remain in your history.</p><form className="activity-form" onSubmit={(event) => { event.preventDefault(); finish("replace"); }}><label><span>Sport</span><input required value={sport} onChange={(event) => setSport(event.target.value)} /></label><label><span>Actual duration (minutes)</span><input type="number" inputMode="decimal" min="1" step="any" required value={sportMinutes} onChange={(event) => setSportMinutes(event.target.value)} /></label><label><span>Note (optional)</span><textarea value={note} onChange={(event) => setNote(event.target.value)} /></label>{error && <ErrorNotice message={error} />}<button className="button primary" disabled={busy}>Record sport replacement</button></form></Modal>}
  </main>;
}
