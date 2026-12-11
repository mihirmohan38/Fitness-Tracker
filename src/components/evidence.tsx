"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import type { HistoryDay, HistoryResponse, PrescriptionActivity, SessionActivitySlot, TrainingBlock, WeeklyReportResponse } from "@/lib/contracts";
import { downloadJson, useResource } from "@/lib/client/api";
import { clock, dateLabel, loadLabel, target, todayIn, weekRange } from "@/lib/client/format";
import { ErrorNotice, Loading, PageShell, ResourceError, Status } from "@/components/ui";
import { DailyNumbersTable } from "@/components/daily-numbers";
import { movedFrom } from "@/lib/client/week-adjustment";
import styles from "./evidence.module.css";

export function History({ exercise }: { exercise?: string }) {
  const [offset, setOffset] = useState(0);
  const { data, error, reload } = useResource<HistoryResponse>(`/api/history?limit=20&offset=${offset}`);
  const relevantDays = exercise ? data?.days.filter((day) => day.blocks.some((block) => blockContainsExercise(block, exercise))) : data?.days;
  const exerciseName = exercise ? data?.days.flatMap((day) => day.blocks).flatMap(blockActivities).find((activity) => activity.key === exercise)?.name : undefined;
  return <PageShell title={exercise ? exerciseName || "Exercise history" : "History"} subtitle={exercise ? "Previous exposures, in the units you entered" : "Prescribed work and recorded actuals"}>
    {exercise && <Link href="/history" className="text-button">All training history</Link>}
    {error ? <ErrorNotice message={error} retry={reload} /> : !data ? <Loading label="Loading history…" /> : !relevantDays?.length ? <div className="empty-state"><h2>{exercise ? "No matching sessions" : "No recorded sessions yet"}</h2><p className="muted">{exercise ? "Recorded work and session changes for this exercise will appear here." : "Your recorded training will appear here."}</p><Link className="button primary" href="/">Go to Today</Link></div> : <>
      {relevantDays.map((day) => exercise ? <section className={styles.session} key={day.date}><h2>{dateLabel(day.date)}</h2>{day.blocks.filter((block) => blockContainsExercise(block, exercise)).map((block) => <BlockEvidence key={block.id} block={block} onlyExercise={exercise} />)}</section> : <Link href={`/history/${day.date}`} className={styles.historyLink} key={day.date}><div className="history-day-heading"><h2>{dateLabel(day.date)}</h2><span aria-hidden="true">›</span></div><p>{day.programWeek > 0 ? `Program week ${day.programWeek}` : "Before current program"}</p>{day.blocks.map((block) => <div className={styles.historyBlock} key={block.id}><div><span>{block.name}{block.replacement ? ` → ${block.replacement.activityType}` : ""}</span>{movedFrom(block) && <p className="schedule-provenance">{movedFrom(block)}</p>}{provenanceLines(block).map((line) => <p className={styles.historyProvenance} key={line}>{line}</p>)}</div><Status status={block.status} /></div>)}</Link>)}
      <div className="button-row" style={{ marginTop: 20 }}>{offset > 0 && <button className="button secondary" onClick={() => setOffset(Math.max(0, offset - 20))}>Newer days</button>}{data.nextOffset !== null && <button className="button secondary" onClick={() => setOffset(data.nextOffset!)}>Older days</button>}</div>
    </>}
  </PageShell>;
}

export function HistoryDetail({ date }: { date: string }) {
  const { data, error, reload } = useResource<HistoryResponse>(`/api/history?date=${date}`);
  return <PageShell title={dateLabel(date)} subtitle="Prescription and recorded work"><Link className="text-button" href="/history">Back to history</Link>{error ? <ErrorNotice message={error} retry={reload} /> : !data ? <Loading /> : !data.days.length ? <p className="empty-state">No session is recorded for this date.</p> : data.days[0].blocks.map((block) => <BlockEvidence key={block.id} block={block} />)}</PageShell>;
}

/** Today is this device's date in the plan's `timeZone`, which the server supplies. */
export function Review({ timeZone }: { timeZone?: string }) {
  const [today] = useState(() => todayIn(timeZone));
  const [range, setRange] = useState(() => weekRange(today));
  const [from, setFrom] = useState(range.from);
  const [to, setTo] = useState(range.to);
  const [exportMessage, setExportMessage] = useState("");
  const [exportError, setExportError] = useState("");
  const exporting = useRef(false);
  async function exportData(all = false) { if (exporting.current) return; exporting.current = true; setExportMessage("Preparing JSON…"); setExportError(""); try { await downloadJson(all ? "/api/export" : `/api/reports/weekly?from=${range.from}&to=${range.to}`, all ? "training-log-export.json" : `training-week-${range.from}.json`); setExportMessage(all ? "All training data exported." : "Week JSON exported."); } catch (reason) { setExportMessage(""); setExportError(`Export not completed. ${(reason as Error).message}`); } finally { exporting.current = false; } }
  const { data, error, errorCode, reload } = useResource<WeeklyReportResponse>(`/api/reports/weekly?from=${range.from}&to=${range.to}`);
  const upcoming = data?.sessions.filter((day) => day.date > today).flatMap((day) => day.blocks).filter((block) => block.required && block.status === "not_started").length ?? 0;
  return <PageShell title="Weekly review" subtitle={data ? `${data.program.name} · Week ${data.program.weekNumber}${data.program.isCalibration ? " · Calibration" : ""}` : "Your training evidence"} wide>
    <form className={styles.range} onSubmit={(event) => { event.preventDefault(); setRange({ from, to }); }}><label><span>From</span><input type="date" required value={from} max={to} onChange={(event) => setFrom(event.target.value)} /></label><label><span>To</span><input type="date" required value={to} min={from} onChange={(event) => setTo(event.target.value)} /></label><button className="button secondary">View period</button></form>
    {error ? <ResourceError message={error} code={errorCode} retry={reload} /> : !data ? <Loading label="Preparing your evidence…" /> : <>
      <div className={`button-row ${styles.exportActions}`}><a href={`/api/reports/weekly?from=${range.from}&to=${range.to}`} className="button primary" download={`training-week-${range.from}.json`} onClick={(event) => { event.preventDefault(); exportData(); }}>Export week JSON</a><a href="/api/export" className="button secondary" download onClick={(event) => { event.preventDefault(); exportData(true); }}>Export all data</a></div>
      <p className={styles.exportNote}>Exports preserve the frozen prescription, replacements, additions, skips, and recorded actuals.</p>
      {exportMessage && <p role="status" className="small muted" style={{ marginTop: 10 }}>{exportMessage}</p>}{exportError && <ErrorNotice message={exportError} />}
      <div className={styles.summary} aria-label="Required block results">{([{ key: "complete", label: "Complete" }, { key: "partial", label: "Partial" }, { key: "skipped", label: "Skipped" }, { key: "replaced", label: "Replaced" }] as const).map((item) => <div key={item.key}><strong>{data.requiredSummary[item.key]}</strong><span>{item.label}</span></div>)}</div>
      <p className="muted small">{data.requiredSummary.total} required blocks in this period. {data.requiredSummary.not_started - upcoming} not started. {upcoming} upcoming. {data.requiredSummary.in_progress} in progress.</p>
      <p className="muted small">Added exercises are shown in session evidence but do not increase prescribed-work totals.</p>
      <DailyNumbersTable from={range.from} to={range.to} />
      {!!data.missingCalibrationFields.length && <section><h2 className={styles.sectionLabel}>Missing calibration details</h2><ul className="plain-list">{data.missingCalibrationFields.map((entry, index) => { const block = data.sessions.flatMap((day) => day.blocks).find((b) => b.id === entry.blockId); const activity = block && blockActivities(block).find((candidate) => candidate.key === entry.exerciseKey); return <li key={index}><strong>{activity?.name ?? entry.exerciseKey.replaceAll("_", " ")}, set {entry.setNumber}</strong><p className="small muted">{dateLabel(entry.date, "short")} · {entry.fields.map((field) => ({ rir: "RIR", restSeconds: "Rest", loadValue: "Load", bandLabel: "Band name" }[field] ?? field.replaceAll("_", " "))).join(", ")} not recorded</p></li>; })}</ul></section>}
      {!!data.symptomNotes.length && <section><h2 className={styles.sectionLabel}>Symptom check-ins</h2><ul className="plain-list">{data.symptomNotes.map((entry, i) => <li key={i}><strong>{dateLabel(entry.date, "short")} · {entry.timing.replaceAll("_", " ")}</strong><p>Severity {entry.severity ?? "not recorded"}{entry.severity !== null ? "/10" : ""}{entry.note ? ` · ${entry.note}` : ""}</p></li>)}</ul></section>}
      <section className={styles.sessionList}><h2 className={styles.sectionLabel}>Sessions</h2>{!data.sessions.length ? <div className="empty-state"><p className="muted">No training has been recorded in this period.</p><Link className="button secondary" href="/">Go to Today</Link></div> : data.sessions.map((day: HistoryDay) => <section className={styles.session} key={day.date}><h2>{dateLabel(day.date)}</h2>{day.date > today && <p className="muted small">Upcoming prescribed work</p>}{day.blocks.map((block) => <BlockEvidence key={block.id} block={block} />)}</section>)}</section>
    </>}
  </PageShell>;
}

type ActivityEvidence = {
  activity: PrescriptionActivity;
  slot: SessionActivitySlot | null;
  role: "prescribed" | "original" | "superseded" | "superseded-added" | "replacement" | "added" | "skipped" | "orphan";
};

function fallbackActivity(block: TrainingBlock, key: string): PrescriptionActivity {
  const known = [
    ...block.prescription.activities,
    ...(block.sessionPrescription?.slots.flatMap((slot) => [slot.original, slot.effective]) ?? []),
    ...(block.sessionPrescription?.changes.map((change) => change.previousActivity) ?? []),
  ].find((activity) => activity?.key === key);
  if (known) return known;
  return { key, name: key.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase()), type: block.actual.sets.some((set) => set.exerciseKey === key) ? "exercise" : "skill", optional: true };
}

function blockActivities(block: TrainingBlock): PrescriptionActivity[] {
  const prescribed = block.sessionPrescription
    ? [...block.sessionPrescription.slots.flatMap((slot) => [slot.original, slot.effective]), ...block.sessionPrescription.changes.map((change) => change.previousActivity)]
    : block.prescription.activities;
  const actualKeys = [...block.actual.sets.map((set) => set.exerciseKey), ...block.actual.activities.map((activity) => activity.activityKey)];
  return [...new Map([...prescribed.filter((activity): activity is PrescriptionActivity => Boolean(activity)), ...actualKeys.map((key) => fallbackActivity(block, key))].map((activity) => [activity.key, activity])).values()];
}

function blockContainsExercise(block: TrainingBlock, exerciseKey: string): boolean {
  return blockActivities(block).some((activity) => activity.key === exerciseKey)
    || block.actual.sets.some((set) => set.exerciseKey === exerciseKey)
    || block.actual.activities.some((activity) => activity.activityKey === exerciseKey);
}

function provenanceLines(block: TrainingBlock): string[] {
  if (!block.sessionPrescription) return [];
  return block.sessionPrescription.slots.flatMap((slot) => {
    const replacements = block.sessionPrescription!.changes.filter((change) => change.slotId === slot.slotId && change.type === "replace" && change.previousActivity);
    const lines: string[] = [];
    if (!slot.original) {
      const added = replacements[0]?.previousActivity ?? (slot.provenance.kind === "added" ? slot.effective : null);
      if (added) lines.push(`${added.name} · added today`);
    }
    replacements.forEach((change, index) => {
      const previous = change.previousActivity!;
      const effective = replacements[index + 1]?.previousActivity ?? slot.effective;
      lines.push(`${effective.name} replaced ${previous.name}${change.reason ? ` · ${change.reason}` : ""}`);
      const count = block.actual.sets.filter((set) => set.exerciseKey === previous.key && set.completedAt).length;
      if (count > 0) lines.push(`${count} ${previous.name} ${count === 1 ? "set" : "sets"} recorded before replacement`);
    });
    if (!replacements.length && slot.provenance.kind === "replacement") {
      lines.push(`${slot.effective.name} replaced ${slot.provenance.replacedActivityName}${slot.provenance.reason ? ` · ${slot.provenance.reason}` : ""}`);
      const count = slot.provenance.replacedAfterCompletedSets;
      if (count > 0) lines.push(`${count} ${slot.provenance.replacedActivityName} ${count === 1 ? "set" : "sets"} recorded before replacement`);
    }
    if (slot.disposition === "skipped") lines.push(`${slot.effective.name} · ${slot.provenance.kind === "replacement" ? "replacement skipped" : slot.provenance.kind === "added" ? "added exercise skipped" : "skipped"}`);
    return lines;
  });
}

function activityEvidence(block: TrainingBlock): ActivityEvidence[] {
  if (!block.sessionPrescription) return block.prescription.activities.map((activity) => ({ activity, slot: null, role: "prescribed" }));
  const result = block.sessionPrescription.slots.flatMap((slot): ActivityEvidence[] => {
    const prior = [...new Map([slot.original, ...block.sessionPrescription!.changes.filter((change) => change.slotId === slot.slotId && change.type === "replace").map((change) => change.previousActivity)]
      .filter((activity): activity is PrescriptionActivity => Boolean(activity))
      .map((activity) => [activity.key, activity])).values()].filter((activity) => activity.key !== slot.effective.key);
    const timeline = [...prior, slot.effective];
    return timeline.flatMap((activity, index): ActivityEvidence[] => {
      const final = index === timeline.length - 1;
      if (!final) return [{ activity, slot, role: !slot.original && index === 0 ? "superseded-added" : index === 0 ? "original" : "superseded" }];
      if (slot.provenance.kind === "replacement") return [{ activity, slot, role: "replacement" }];
      if (slot.provenance.kind === "added") return [{ activity, slot, role: "added" }];
      if (slot.disposition === "skipped") return [{ activity, slot, role: "skipped" }];
      return [{ activity, slot, role: "prescribed" }];
    });
  });
  const visibleKeys = new Set(result.map((entry) => entry.activity.key));
  const actualKeys = [...new Set([...block.actual.sets.map((set) => set.exerciseKey), ...block.actual.activities.map((activity) => activity.activityKey)])];
  return [...result, ...actualKeys.filter((key) => !visibleKeys.has(key)).map((key): ActivityEvidence => ({ activity: fallbackActivity(block, key), slot: null, role: "orphan" }))];
}

function activityContext(entry: ActivityEvidence): string | null {
  if (entry.role === "original") return "Originally prescribed · replaced during this session";
  if (entry.role === "superseded") return "Performed before a later replacement";
  if (entry.role === "superseded-added") return "Added today · performed before a later replacement";
  if (entry.role === "replacement") return entry.slot?.disposition === "skipped" ? "Effective replacement · skipped" : entry.slot?.countsTowardCompletion ? "Effective replacement · counts toward prescribed-work completion" : "Effective replacement";
  if (entry.role === "added") return entry.slot?.disposition === "skipped" ? "Added today · skipped · does not count toward prescribed-work completion" : "Added today · does not count toward prescribed-work completion";
  if (entry.role === "skipped") return "Originally prescribed · skipped";
  if (entry.role === "orphan") return "Recorded actual · prescription unavailable";
  return null;
}

function BlockEvidence({ block, onlyExercise }: { block: TrainingBlock; onlyExercise?: string }) {
  const lines = provenanceLines(block);
  const evidence = activityEvidence(block).filter(({ activity }) => !onlyExercise || activity.key === onlyExercise);
  return <section className={styles.session}><div className="history-day-heading"><h2>{block.name}</h2><Status status={block.status} /></div>{movedFrom(block) && <p className="schedule-provenance">{movedFrom(block)}</p>}{!block.required && <p className="small muted">Optional block</p>}{block.startedAt && block.completedAt && <p className="small muted">Session elapsed: {clock((Date.parse(block.completedAt) - Date.parse(block.startedAt)) / 1000)}</p>}{block.replacement && <p className="notice">{block.name} replaced by {block.replacement.activityType}{block.replacement.durationSeconds ? ` · ${Math.round(block.replacement.durationSeconds / 60)} min` : ""}{block.replacement.note ? ` · ${block.replacement.note}` : ""}</p>}
    {!!lines.length && <div className={styles.provenanceList} aria-label="Session changes">{lines.map((line) => <p key={line}>{line}</p>)}</div>}
    {evidence.map((item) => { const { activity } = item; const sets = block.actual.sets.filter((set) => set.exerciseKey === activity.key); const entry = block.actual.activities.find((actual) => actual.activityKey === activity.key); const context = activityContext(item); return <div className={`${styles.exercise}${["original", "superseded", "superseded-added"].includes(item.role) ? ` ${styles.originalExercise}` : ""}`} key={`${item.slot?.slotId ?? activity.key}:${activity.key}:${item.role}`}><h3>{activity.sets || sets.length ? <Link href={`/history?exercise=${encodeURIComponent(activity.key)}`}>{activity.name}</Link> : activity.name}</h3>{context && <p className={styles.activityContext}>{context}</p>}{item.role === "orphan" ? <p className="muted">Recorded actual; the matching prescription is unavailable.</p> : <p className="muted">Target: {target(activity)}</p>}{sets.length > 0 ? <table className={styles.table}><caption className="sr-only">{activity.name} actual sets</caption><thead><tr><th scope="col">Set</th><th scope="col">Actual</th><th scope="col">RIR</th><th scope="col">Rest</th></tr></thead><tbody>{sets.map((set) => <tr key={set.id}><td>{set.setNumber}{!set.completedAt ? " (draft)" : ""}</td><td><strong>{loadLabel(set)}</strong><br />{set.leftReps !== null || set.rightReps !== null ? `L ${set.leftReps ?? "—"} / R ${set.rightReps ?? "—"} reps` : set.reps !== null ? `${set.reps} reps` : set.details.durationSeconds ? `${set.details.durationSeconds} sec` : "Reps not recorded"}{set.details.leftDurationSeconds || set.details.rightDurationSeconds ? <p>L {String(set.details.leftDurationSeconds ?? "—")} / R {String(set.details.rightDurationSeconds ?? "—")} sec</p> : null}{["variation", "band", "quality", "contactHeight", "note"].map((key) => set.details[key] ? <p className="muted small" key={key}>{key === "contactHeight" ? "Contact height" : key[0].toUpperCase() + key.slice(1)}: {String(set.details[key])}</p> : null)}</td><td>{set.rir ?? "Not recorded"}</td><td>{set.restSeconds === null ? "Not recorded" : `${set.restSeconds}s`}</td></tr>)}</tbody></table> : entry ? <div style={{ marginTop: 8 }}><p><Status status={entry.status} />{entry.durationSeconds !== null ? ` · ${clock(entry.durationSeconds)}` : ""}</p>{activity.type === "flexibility" && <p className="small">{String(entry.details.completedHolds ?? 0)} of 16 holds complete{entry.details.skippedHolds ? ` · ${entry.details.skippedHolds} skipped` : ""}</p>}{entry.details.effort ? <p className="small">Effort: {String(entry.details.effort)}/10</p> : null}{entry.details.severity !== undefined ? <p className="small">Knee severity: {String(entry.details.severity)}/10</p> : null}{entry.details.distance ? <p className="small">Distance: {String(entry.details.distance)} {String(entry.details.distanceUnit ?? "")}</p> : null}{entry.details.note ? <p className="small">{String(entry.details.note)}</p> : null}</div> : <p className="muted" style={{ marginTop: 6 }}>{item.slot?.disposition === "skipped" ? "No actuals recorded before skip." : "No actuals recorded."}</p>}</div>; })}
    {block.note && <p className="small">Session note: {block.note}</p>}
  </section>;
}
