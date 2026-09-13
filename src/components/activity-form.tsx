"use client";

import { useRef, useState } from "react";
import type { ActivityWriteResponse, PrescriptionActivity, TrainingBlock } from "@/lib/contracts";
import { request, useNow } from "@/lib/client/api";
import { mergeActivity } from "@/lib/client/workout-state";
import { clock, target } from "@/lib/client/format";
import { ErrorNotice } from "@/components/ui";
import styles from "@/components/training-instrument.module.css";

export function ActivityForm({ activity, block, disabled, onSaved, onSavingChange }: { activity: PrescriptionActivity; block: TrainingBlock; disabled: boolean; onSavingChange: (saving: boolean) => void; onSaved: (block: TrainingBlock) => void }) {
  const actual = block.actual.activities.find((entry) => entry.activityKey === activity.key);
  const [minutes, setMinutes] = useState(actual?.durationSeconds ? String(actual.durationSeconds / 60) : "");
  const [effort, setEffort] = useState(actual?.details.effort === undefined ? "" : String(actual.details.effort));
  const [distance, setDistance] = useState(actual?.details.distance === undefined ? "" : String(actual.details.distance));
  const [distanceUnit, setDistanceUnit] = useState(String(actual?.details.distanceUnit ?? "mi"));
  const [note, setNote] = useState(String(actual?.details.note ?? ""));
  const [severity, setSeverity] = useState(actual?.details.severity === undefined ? "" : String(actual.details.severity));
  const [bestHold, setBestHold] = useState(actual?.details.bestHoldSeconds === undefined ? "" : String(actual.details.bestHoldSeconds));
  const [rounds, setRounds] = useState<{ fast: boolean; recovery: boolean }[]>(() => Array.from({ length: Number(activity.details?.rounds ?? 6) }, (_, index) => { const saved = (actual?.details.rounds as { fast: boolean; recovery: boolean }[] | undefined)?.[index]; return saved ?? { fast: false, recovery: false }; }));
  const [warmupStarted] = useState(() => Date.parse(block.startedAt || new Date().toISOString()));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const now = useNow();
  const warmup = activity.type === "warmup";
  const checkin = activity.type === "check_in";
  const intervals = activity.type === "intervals";
  const recovery = activity.type === "recovery";
  const complete = actual?.status === "complete";
  async function save() {
    if (saving.current) return;
    if (!warmup && !checkin && !recovery && !intervals && (!minutes || Number(minutes) <= 0)) { setError("Enter the actual duration before saving."); return; }
    if (checkin && severity === "") { setError("Record knee severity from 0 to 10."); return; }
    if (intervals && !rounds.some((round) => round.fast || round.recovery)) { setError("Check the intervals you completed before saving."); return; }
    saving.current = true; setBusy(true); setError(""); onSavingChange(true);
    const partial = intervals && !rounds.every((round) => round.fast && round.recovery);
    const durationSeconds = warmup ? Math.round((Date.now() - warmupStarted) / 1000) : minutes ? Math.round(Number(minutes) * 60) : intervals ? rounds.reduce((total, round) => total + (round.fast ? 60 : 0) + (round.recovery ? 120 : 0), 0) : null;
    try { const result = await request<ActivityWriteResponse>("/api/activities", { id: actual?.id, blockId: block.id, activityKey: activity.key, status: partial ? "partial" : "complete", durationSeconds, completed: !partial, details: { note, ...(checkin ? { timing: activity.details?.timing, severity: Number(severity) } : {}), ...(effort ? { effort: Number(effort) } : {}), ...(distance ? { distance: Number(distance), distanceUnit } : {}), ...(intervals ? { rounds } : {}), ...(bestHold ? { bestHoldSeconds: Number(bestHold) } : {}) } }); onSaved(mergeActivity(block, result.activity)); } catch (reason) { setError(`Entry not saved. ${(reason as Error).message}`); } finally { saving.current = false; setBusy(false); onSavingChange(false); }
  }
  if (warmup) return <div className={`${styles.warmup} warmup`}><p className="muted small">{target(activity)}</p><span className="time data">{clock(complete ? actual.durationSeconds ?? 0 : (now - warmupStarted) / 1000)}</span>{error && <ErrorNotice message={error} />}<button className={`button ${complete ? "secondary" : "primary"} full`} disabled={busy || complete || disabled} onClick={save}>{busy ? "Saving…" : complete ? "✓ Warm-up recorded" : "Done warming up"}</button></div>;
  return <form className={`${styles.activityForm} activity-form`} aria-label={activity.name} onSubmit={(event) => { event.preventDefault(); save(); }}><p className="muted small">Target: {target(activity)}</p>
    {intervals && <div><p className="small muted" style={{ marginBottom: 10 }}>1 minute fast at 7/10, then 2 minutes very easy jog or walk.</p>{rounds.map((round, index) => <div className="interval-row" key={index}><strong className="data small">{index + 1}</strong><label className="check-row"><input type="checkbox" aria-label={`Round ${index + 1} fast minute`} checked={round.fast} disabled={disabled} onChange={(event) => setRounds((value) => value.map((r, i) => i === index ? { ...r, fast: event.target.checked } : r))} />Fast</label><label className="check-row"><input type="checkbox" aria-label={`Round ${index + 1} recovery`} checked={round.recovery} disabled={disabled} onChange={(event) => setRounds((value) => value.map((r, i) => i === index ? { ...r, recovery: event.target.checked } : r))} />Recovery</label></div>)}</div>}
    {!checkin && !recovery && <div className="form-grid"><label><span>Actual duration (minutes){intervals ? " (optional)" : ""}</span><input type="number" inputMode="decimal" min="0.1" step="any" required={!intervals} value={minutes} disabled={disabled} onChange={(event) => setMinutes(event.target.value)} placeholder="—" /></label>{["run", "walk", "sport", "intervals"].includes(activity.type) && <label><span>Effort (1–10)</span><input type="number" inputMode="numeric" min="1" max="10" value={effort} disabled={disabled} onChange={(event) => setEffort(event.target.value)} placeholder="—" /></label>}</div>}
    {checkin && <><p className="notice">{activity.details?.timing === "next_morning" ? "Record this check-in the morning after your intervals." : activity.details?.timing === "evening" ? "Record this check-in in the evening after your intervals." : "Record knee symptoms during your intervals."}</p><label><span>Knee severity (0–10)</span><input type="number" inputMode="numeric" min="0" max="10" required value={severity} disabled={disabled} onChange={(event) => setSeverity(event.target.value)} placeholder="0 = none" /></label></>}
    {activity.type === "run" && <div className="form-grid"><label><span>Distance (optional)</span><input type="number" inputMode="decimal" min="0" step="any" value={distance} disabled={disabled} onChange={(event) => setDistance(event.target.value)} /></label><label><span>Distance unit</span><select value={distanceUnit} disabled={disabled} onChange={(event) => setDistanceUnit(event.target.value)}><option value="mi">Miles</option><option value="km">Kilometers</option></select></label></div>}
    {!!activity.details?.bestControlledHoldOptional && <label><span>Best controlled hold (seconds, optional)</span><input type="number" inputMode="numeric" min="0" value={bestHold} disabled={disabled} onChange={(event) => setBestHold(event.target.value)} /></label>}
    <details className="notes"><summary>Note (optional)</summary><label><span>Activity note</span><textarea value={note} disabled={disabled} onChange={(event) => setNote(event.target.value)} /></label></details>{error && <ErrorNotice message={error} />}
    <button className="button primary full" disabled={busy || disabled} type="submit">{busy ? "Saving…" : complete ? "Save changes" : checkin ? "Save check-in" : intervals ? "Save intervals" : recovery ? "Record recovery day" : "Record activity"}</button>{complete && <p className="status complete">✓ Activity recorded</p>}
  </form>;
}
