"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { TodayResponse, TrainingBlock } from "@/lib/contracts";
import { dailyNumbersResourceUrl, request, todayResourceUrl, useResource } from "@/lib/client/api";
import type { DailyNumbersResponse } from "@/lib/daily-numbers";
import { blockHref, dateLabel, target, todayIn } from "@/lib/client/format";
import { ErrorNotice, Loading, Modal, Navigation, ResourceError } from "@/components/ui";
import { TrainingWeek } from "@/components/training-week";
import { trainingFocus } from "@/lib/client/training-week";
import { movedFrom } from "@/lib/client/week-adjustment";
import { DailyNumbersLine } from "@/components/daily-numbers";
import { canEditDayWorkout, DayWorkoutEditor, dayWorkoutProvenance, type DayWorkoutIntent } from "@/components/day-workout-editor";
import styles from "./today.module.css";

/** `initialDate` is the `?date=` the page was opened with; otherwise today is this device's date in the plan's `timeZone`. */
export function Today({ initialDate, timeZone }: { initialDate?: string; timeZone?: string }) {
  const [date, setDate] = useState(() => initialDate ?? todayIn(timeZone));
  const { data, setData, error, errorCode, reload } = useResource<TodayResponse>(todayResourceUrl(date));
  // Read alongside the day, not after it renders, so the two requests overlap.
  const dailyNumbers = useResource<DailyNumbersResponse>(dailyNumbersResourceUrl(date));
  const [preview, setPreview] = useState<TrainingBlock | null>(null);
  const [workoutIntent, setWorkoutIntent] = useState<DayWorkoutIntent | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [saveError, setSaveError] = useState("");
  const [saveNotice, setSaveNotice] = useState("");
  const router = useRouter();
  function chooseDate(next: string) { setPreview(null); setWorkoutIntent(null); setSaveError(""); setSaveNotice(""); setDate(next); router.replace(`/?date=${next}`, { scroll: false }); }
  async function reloadDay() { const result = await request<TodayResponse>(todayResourceUrl(date)); setData(result); setPreview(null); }
  async function refreshScheduleDay() {
    setPreview(null); setSaveError(""); setSaveNotice("");
    try { await reloadDay(); }
    catch { setSaveError("The week changed, but this day could not be refreshed. Reload Today before starting."); }
  }
  async function start(block: TrainingBlock) {
    if (busy) return;
    setBusy(block.id); setSaveError(""); setSaveNotice("");
    try { if (block.status !== "in_progress") await request<TodayResponse>(`/api/blocks/${encodeURIComponent(block.id)}`, { action: "start" }); router.push(`${blockHref(block)}${block.kind === "flexibility" && block.status === "not_started" ? "?start=1" : ""}`); } catch (reason) { setSaveError((reason as Error).message); setBusy(null); }
  }
  async function skip(block: TrainingBlock) { if (busy) return; setBusy(block.id); try { const result = await request<TodayResponse>(`/api/blocks/${encodeURIComponent(block.id)}`, { action: "skip" }); setData(result); setPreview(null); } catch (reason) { setSaveError((reason as Error).message); } finally { setBusy(null); } }
  const currentData = data?.date === date ? data : null;
  const subtitle = currentData
    ? currentData.program.weekNumber > currentData.program.totalWeeks
      ? `Week ${currentData.program.weekNumber} · Continuing program`
      : `Week ${currentData.program.weekNumber} of ${currentData.program.totalWeeks}${currentData.program.isCalibration ? " · Calibration" : ""}`
    : "Your daily training";
  const scheduled = currentData && [currentData.mainBlock, ...currentData.laterBlocks, ...currentData.optionalBlocks, ...currentData.completedBlocks].find((block) => block?.category === "main");
  const focus = scheduled ? trainingFocus(scheduled.name) : undefined;
  const blocks = currentData ? [currentData.mainBlock, ...currentData.laterBlocks, ...currentData.optionalBlocks, ...currentData.completedBlocks].filter((block): block is TrainingBlock => Boolean(block)) : [];
  const editableDay = Boolean(currentData && date >= currentData.weekSchedule.today);
  return <><main className={styles.today}>
    <header className={styles.header}><p className={styles.brand}>FORM</p><div className={styles.headerRule} /></header>
    <section className={styles.context} aria-label="Training day"><p>{dateLabel(date)}</p><span>{subtitle}</span>{focus && <span className={styles.focus} aria-label="Training focus">{focus}</span>}</section>
    {currentData ? <TrainingWeek date={date} plan={currentData.program} schedule={currentData.weekSchedule} onChange={chooseDate} disabled={!!busy} onBusyChange={(pending) => setBusy(pending ? "week-adjustment" : null)} onScheduleChange={refreshScheduleDay} /> : !error && <Loading label="Loading training week…" />}
    {saveNotice && <p className={styles.saveNotice} role="status">{saveNotice}</p>}
    {saveError && <ErrorNotice message={saveError} retry={() => { setSaveError(""); reload(); }} />}
    {error ? <ResourceError message={error} code={errorCode} retry={reload} /> : !currentData ? <Loading /> : <>
      <section className={styles.titleArea} aria-labelledby="today-title"><h1 id="today-title">Today.</h1><p><strong>{currentData.progress.requiredCompleted}</strong> of {currentData.progress.requiredTotal} required blocks complete</p><DailyNumbersLine date={date} resource={dailyNumbers} /></section>
      <section className={styles.rail} aria-label="Today's training blocks">
        {currentData.mainBlock ? <BlockCard block={currentData.mainBlock} current start={start} preview={setPreview} busy={busy} editWorkout={editableDay ? setWorkoutIntent : undefined} /> : <div className={styles.emptyState}><h2>Required work is recorded</h2><p>Review completed blocks below.</p></div>}
        {currentData.laterBlocks.map((block) => <BlockCard key={block.id} block={block} start={start} preview={setPreview} busy={busy} editWorkout={editableDay ? setWorkoutIntent : undefined} />)}
        {currentData.optionalBlocks.map((block) => <BlockCard key={block.id} block={block} start={start} preview={setPreview} busy={busy} editWorkout={editableDay ? setWorkoutIntent : undefined} />)}
        {currentData.completedBlocks.map((block) => <BlockCard key={block.id} block={block} start={start} preview={setPreview} busy={busy} />)}
      </section>
      <DayWorkoutEditor key={`${date}-${workoutIntent?.type ?? "closed"}-${workoutIntent && "block" in workoutIntent ? workoutIntent.block.id : ""}`} date={date} blocks={blocks} revision={currentData.dayWorkoutRevision} workoutLibrary={currentData.workoutLibrary} editable={editableDay} disabled={!!busy} intent={workoutIntent} onIntentChange={setWorkoutIntent} onBusyChange={(pending) => setBusy(pending ? "day-workout" : null)} onSaved={(result) => { setData(result); setPreview(null); }} onReload={reloadDay} onMessage={setSaveNotice} />
    </>}
    {preview && <Modal title={preview.name} onClose={() => setPreview(null)}>{movedFrom(preview) && <p className="schedule-provenance">{movedFrom(preview)}</p>}{dayWorkoutProvenance(preview) && <p className="schedule-provenance">{dayWorkoutProvenance(preview)}</p>}<p className="muted">{preview.estimatedMinutes > 0 ? `About ${preview.estimatedMinutes} min` : preview.summary}</p>{preview.setupNotes && <p className="notice" style={{ marginTop: 16 }}>{preview.setupNotes}</p>}<ol className="preview-list">{preview.prescription.activities.map((activity) => <li key={activity.key}><strong>{activity.name}</strong><p>{target(activity)}</p></li>)}</ol>{preview.kind === "flexibility" && <p className="small muted">Two complete rounds. Each 30-second hold is followed by 15 seconds to rest and prepare. The next hold starts automatically.</p>}<p className="small muted">{preview.previousPerformance ? `Last recorded ${dateLabel(preview.previousPerformance.date, "short")}` : "No previous session recorded."}</p><div className="dialog-actions">{["not_started", "in_progress"].includes(preview.status) ? <><button className="button primary full" disabled={!!busy} onClick={() => start(preview)}>{preview.status === "in_progress" ? "Continue" : "Start"} {preview.name}</button><details><summary>Other actions</summary><button className="text-button" disabled={!!busy} onClick={() => skip(preview)}>Skip {preview.name}</button></details></> : <button className="button secondary" onClick={() => router.push(`/history/${date}`)}>View recorded details</button>}</div></Modal>}
  </main><Navigation /></>;
}

function BlockCard({ block, current = false, start, preview, busy, editWorkout }: { block: TrainingBlock; current?: boolean; start: (block: TrainingBlock) => void; preview: (block: TrainingBlock) => void; busy: string | null; editWorkout?: (intent: DayWorkoutIntent) => void }) {
  const finished = ["complete", "partial", "skipped", "replaced"].includes(block.status);
  const status = block.status.replaceAll("_", " ");
  const startLabel = `${block.status === "in_progress" ? "Continue" : "Start"} ${block.name}`;
  const editable = Boolean(editWorkout && canEditDayWorkout(block));
  const replaceable = editable && block.category === "main" && ["strength", "running", "skill"].includes(block.kind);
  const provenance = dayWorkoutProvenance(block);
  return <article className={`${styles.block}${current ? ` ${styles.current}` : ""}${finished ? ` ${styles.recorded}` : ""}`}><span className={styles.marker} aria-hidden="true">{block.status === "complete" ? "✓" : block.status === "partial" ? "−" : block.status === "skipped" ? "×" : block.status === "replaced" ? "↻" : ""}</span><div className={styles.blockContent}><button className={styles.preview} onClick={() => preview(block)} aria-label={`Preview ${block.name}`}><div className={styles.blockTopline}><h2>{block.name}</h2>{finished && <span className={styles.status}>{status}</span>}</div>{movedFrom(block) && <p className={styles.provenance}>{movedFrom(block)}</p>}{provenance && <p className={styles.provenance}>{provenance}</p>}<p className={styles.description}>{block.replacement ? `Replaced by ${block.replacement.activityType}` : block.summary}</p><p className={styles.metadata}>{block.estimatedMinutes > 0 ? `${block.kind === "flexibility" ? "16 holds · " : ""}${block.estimatedMinutes} min` : "Recovery day"}{block.status === "in_progress" ? " · In progress" : ""}</p></button>{!finished && <div className={styles.actionRow}><div className={styles.dayActions}>{replaceable && <button className={styles.dayAction} disabled={!!busy} onClick={() => editWorkout?.({ type: "replace", block })}>Change workout</button>}{editable && block.dayProvenance?.kind === "replacement" && <button className={styles.dayAction} disabled={!!busy} onClick={() => editWorkout?.({ type: "restore", block })}>Restore planned workout</button>}{editable && block.dayProvenance?.kind === "added" && <button className={styles.dayAction} disabled={!!busy} onClick={() => editWorkout?.({ type: "remove_added", block })}>Remove added workout</button>}</div><button className={styles.quickStart} aria-label={startLabel} disabled={!!busy} onClick={() => start(block)}>{busy === block.id ? "Opening…" : current ? `${block.status === "in_progress" ? "Continue" : "Quick start"} →` : startLabel}</button></div>}</div></article>;
}
