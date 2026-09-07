"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { TodayResponse, TrainingBlock } from "@/lib/contracts";
import { request, useResource } from "@/lib/client/api";
import { blockHref, chicagoDate, dateLabel, target } from "@/lib/client/format";
import { ErrorNotice, Icon, Loading, Modal, PageShell, Status } from "@/components/ui";
import { TrainingWeek } from "@/components/training-week";
import { trainingFocus } from "@/lib/client/training-week";
import { movedFrom } from "@/lib/client/week-adjustment";

export function Today({ initialDate }: { initialDate?: string }) {
  const [date, setDate] = useState(() => initialDate ?? chicagoDate());
  const { data, setData, error, reload } = useResource<TodayResponse>(`/api/today?date=${date}`);
  const [preview, setPreview] = useState<TrainingBlock | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [saveError, setSaveError] = useState("");
  const router = useRouter();
  function chooseDate(next: string) { setDate(next); router.replace(`/?date=${next}`, { scroll: false }); }
  async function refreshScheduleDay() {
    setPreview(null); setSaveError("");
    try { setData(await request<TodayResponse>(`/api/today?date=${date}`)); }
    catch { setSaveError("The week changed, but this day could not be refreshed. Reload Today before starting."); }
  }
  async function start(block: TrainingBlock) {
    if (busy) return;
    setBusy(block.id); setSaveError("");
    try { if (block.status !== "in_progress") await request<TodayResponse>(`/api/blocks/${encodeURIComponent(block.id)}`, { action: "start" }); router.push(`${blockHref(block)}${block.kind === "flexibility" && block.status === "not_started" ? "?start=1" : ""}`); } catch (reason) { setSaveError((reason as Error).message); setBusy(null); }
  }
  async function skip(block: TrainingBlock) { if (busy) return; setBusy(block.id); try { const result = await request<TodayResponse>(`/api/blocks/${encodeURIComponent(block.id)}`, { action: "skip" }); setData(result); setPreview(null); } catch (reason) { setSaveError((reason as Error).message); } finally { setBusy(null); } }
  const currentData = data?.date === date ? data : null;
  const subtitle = currentData ? `Week ${currentData.program.weekNumber} of ${currentData.program.totalWeeks}${currentData.program.isCalibration ? ` · Calibration week ${currentData.program.weekNumber} of 2` : ""}` : "Your daily training";
  const scheduled = currentData && [currentData.mainBlock, ...currentData.laterBlocks, ...currentData.optionalBlocks, ...currentData.completedBlocks].find((block) => block?.category === "main");
  const focus = scheduled ? trainingFocus(scheduled.name) : undefined;
  return <PageShell title={dateLabel(date)} subtitle={subtitle} focus={focus} action={<div className="brand-mark"><Icon name="today" /></div>}>
    {currentData ? <TrainingWeek date={date} plan={currentData.program} schedule={currentData.weekSchedule} onChange={chooseDate} disabled={!!busy} onBusyChange={(pending) => setBusy(pending ? "week-adjustment" : null)} onScheduleChange={refreshScheduleDay} /> : !error && <Loading label="Loading training week…" />}
    {saveError && <ErrorNotice message={saveError} retry={() => { setSaveError(""); reload(); }} />}
    {error ? <ErrorNotice message={error} retry={reload} /> : !currentData ? <Loading /> : <>
      <div className="day-progress"><p><strong>{data!.progress.requiredCompleted}</strong> of {data!.progress.requiredTotal} required blocks complete</p><div className="progress-dashes" aria-hidden="true">{Array.from({ length: data!.progress.requiredTotal }, (_, index) => <i key={index} className={index < data!.progress.requiredCompleted ? "done" : ""} />)}</div></div>
      <div className="daily-rail">
        {data!.mainBlock ? <><h2 className="section-heading">Do now</h2><BlockCard block={data!.mainBlock} current start={start} preview={setPreview} busy={busy} /></> : <div className="empty-state"><h2>Required work is recorded</h2><p className="muted">Review completed blocks below.</p></div>}
        {!!data!.laterBlocks.length && <><h2 className="section-heading">Later today</h2>{data!.laterBlocks.map((block) => <BlockCard key={block.id} block={block} start={start} preview={setPreview} busy={busy} />)}</>}
        {!!data!.optionalBlocks.length && <><h2 className="section-heading">Optional</h2>{data!.optionalBlocks.map((block) => <BlockCard key={block.id} block={block} start={start} preview={setPreview} busy={busy} />)}</>}
        {!!data!.completedBlocks.length && <><h2 className="section-heading">Recorded</h2>{data!.completedBlocks.map((block) => <BlockCard key={block.id} block={block} start={start} preview={setPreview} busy={busy} />)}</>}
      </div>
    </>}
    {preview && <Modal title={preview.name} onClose={() => setPreview(null)}>{movedFrom(preview) && <p className="schedule-provenance">{movedFrom(preview)}</p>}<p className="muted">{preview.estimatedMinutes > 0 ? `About ${preview.estimatedMinutes} min` : preview.summary}</p>{preview.setupNotes && <p className="notice" style={{ marginTop: 16 }}>{preview.setupNotes}</p>}<ol className="preview-list">{preview.prescription.activities.map((activity) => <li key={activity.key}><strong>{activity.name}</strong><p>{target(activity)}</p></li>)}</ol>{preview.kind === "flexibility" && <p className="small muted">Two complete rounds. Each 30-second hold is followed by 15 seconds to rest and prepare. The next hold starts automatically.</p>}<p className="small muted">{preview.previousPerformance ? `Last recorded ${dateLabel(preview.previousPerformance.date, "short")}` : "No previous session recorded."}</p><div className="dialog-actions">{["not_started", "in_progress"].includes(preview.status) ? <><button className="button primary full" disabled={!!busy} onClick={() => start(preview)}>{preview.status === "in_progress" ? "Continue" : "Start"} {preview.name}</button><details><summary>Other actions</summary><button className="text-button" disabled={!!busy} onClick={() => skip(preview)}>Skip {preview.name}</button></details></> : <button className="button secondary" onClick={() => router.push(`/history/${date}`)}>View recorded details</button>}</div></Modal>}
  </PageShell>;
}

function BlockCard({ block, current = false, start, preview, busy }: { block: TrainingBlock; current?: boolean; start: (block: TrainingBlock) => void; preview: (block: TrainingBlock) => void; busy: string | null }) {
  const finished = ["complete", "partial", "skipped", "replaced"].includes(block.status);
  return <article className={`block-entry${current ? " current" : ""}${finished ? ` recorded ${block.status}` : ""}`}><span className="rail-dot" aria-hidden="true">{block.status === "complete" ? "✓" : block.status === "partial" ? "−" : block.status === "skipped" ? "×" : block.status === "replaced" ? "↻" : ""}</span><div className="block-surface"><button className="block-preview-button" onClick={() => preview(block)} aria-label={`Preview ${block.name}`}><div className="block-summary"><div><h2>{block.name}</h2>{finished ? <Status status={block.status} /> : <p className="muted small">{block.estimatedMinutes > 0 ? `${block.kind === "flexibility" ? "16 holds · " : ""}About ${block.estimatedMinutes} min` : "Recovery day"}{block.status === "in_progress" ? " · In progress" : ""}</p>}</div><span className="chevron" aria-hidden="true">›</span></div>{movedFrom(block) && <p className="schedule-provenance">{movedFrom(block)}</p>}{current && <p className="description">{block.summary}</p>}{block.replacement && <p className="description">Replaced by {block.replacement.activityType}</p>}</button>{!finished && <div className="block-action"><button className={`button full ${current ? "primary" : "secondary"}`} disabled={!!busy} onClick={() => start(block)}>{busy === block.id ? "Opening…" : `${block.status === "in_progress" ? "Continue" : "Start"} ${block.name}`}</button></div>}</div></article>;
}
