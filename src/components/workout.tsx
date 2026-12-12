"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import type { JsonValue, ProgramSummary, SessionPrescriptionOperation, SessionPrescriptionResponse, SetEntry, SetWriteResponse, TodayResponse, TrainingBlock } from "@/lib/contracts";
import { request, RequestError, todayResourceUrl, useNow, useResource } from "@/lib/client/api";
import { primedResources } from "@/lib/client/primed-resources";
import { clock, completedSummary, exerciseDone, resultLabel, target } from "@/lib/client/format";
import { carryDraft, draftFor, editDraft, initialDrafts, loadModes, mergeSet, numberOrNull, preloadDraft, restElapsed, restoredRest, type SetDraft, type WorkoutRest } from "@/lib/client/workout-state";
import { ErrorNotice, Icon, Loading, Modal } from "@/components/ui";
import { ExerciseEntry, LoadUnit } from "@/components/exercise-entry";
import { ActivityForm } from "@/components/activity-form";
import { PrescriptionSheet, workoutSlots } from "@/components/workout-prescription";
import { movedFrom } from "@/lib/client/week-adjustment";
import styles from "@/components/training-instrument.module.css";

type BlockResponse = { block: TrainingBlock; date: string; program: ProgramSummary };
type Focus = { key: string; setNumber: number };
type WorkoutOverlay = { kind: "details" } | { kind: "edit-set"; focus: Focus; draft: SetDraft; original: SetDraft; returnTo: "rest" | "details" | "review" } | { kind: "finish-review" } | { kind: "replace-run" } | { kind: "exercise-actions" | "replace-exercise" | "edit-prescription"; slotId: string } | { kind: "add-exercise" } | null;
export function Workout({ id }: { id: string }) {
  const { data, error, reload } = useResource<BlockResponse>(`/api/blocks/${encodeURIComponent(id)}`);
  if (error) return <main className="app-shell"><Link className="text-button" href="/">Back to Today</Link><ErrorNotice message={/not found/i.test(error) ? "This workout moved or is no longer available. Return to Today to open its current schedule." : error} retry={reload} /></main>;
  if (!data) return <main className="app-shell"><Loading /></main>;
  return <WorkoutEditor key={id} initial={data} />;
}

function WorkoutEditor({ initial }: { initial: BlockResponse }) {
  const [block, setBlock] = useState(initial.block);
  const blockRef = useRef(block);
  function commitSet(set: SetEntry) { blockRef.current = mergeSet(blockRef.current, set); setBlock(blockRef.current); }
  const [drafts, setDrafts] = useState(() => initialDrafts(initial.block));
  const [focus, setFocus] = useState<Focus>(() => {
    const activity = initial.block.prescription.activities.find((a) => !exerciseDone(initial.block, a)) ?? initial.block.prescription.activities.at(-1)!;
    const rows = activity ? initialDrafts(initial.block)[activity.key] : undefined;
    return { key: activity?.key ?? "", setNumber: rows ? Math.max(1, rows.findIndex((row) => !row.done) + 1) : 1 };
  });
  const [rest, setRest] = useState<WorkoutRest | null>(() => restoredRest(initial.block));
  const restRef = useRef(rest);
  const restWrites = useRef<Promise<unknown>>(Promise.resolve());
  const [overlay, setOverlay] = useState<WorkoutOverlay>(null);
  const drawer = overlay?.kind === "details" || overlay?.kind === "edit-set";
  const editing = overlay?.kind === "edit-set" ? overlay.focus : null;
  const review = overlay?.kind === "finish-review";
  function setDrawer(open: boolean) { setOverlay(open ? { kind: "details" } : null); }
  function setReview(open: boolean) { setOverlay(open ? { kind: "finish-review" } : null); }
  function setReplacement(open: boolean) { setOverlay(open ? { kind: "replace-run" } : null); }
  function setEditing(at: Focus | null, returnTo: "rest" | "details" | "review" = "details") {
    if (!at) { setOverlay((value) => value?.kind === "edit-set" ? value.returnTo === "rest" ? null : { kind: value.returnTo === "review" ? "finish-review" : "details" } : value); return; }
    const activity = evidenceActivities.find((entry) => entry.key === at.key);
    const set = block.actual.sets.find((entry) => entry.exerciseKey === at.key && entry.setNumber === at.setNumber);
    if (!activity || !set) return;
    const draft = draftFor(activity, set);
    setOverlay({ kind: "edit-set", focus: at, original: draft, draft, returnTo });
  }
  const [terminal, setTerminal] = useState(false);
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const modificationUnconfirmed = useRef(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [note, setNote] = useState(block.note || "");
  const replacement = overlay?.kind === "replace-run";
  const [carryOffer, setCarryOffer] = useState<{ focus: Focus; draft: SetDraft } | null>(null);
  const [sport, setSport] = useState("padel");
  const [sportMinutes, setSportMinutes] = useState("");
  const now = useNow();
  const router = useRouter();
  const activities = block.prescription.activities;
  const slots = workoutSlots(block);
  const evidenceActivities = [...new Map([...(block.sessionPrescription?.changes.flatMap((change) => change.previousActivity ? [change.previousActivity] : []) ?? []), ...activities].map((activity) => [activity.key, activity])).values()];
  const current = activities.find((a) => a.key === focus.key) ?? activities[0];
  const index = activities.findIndex((a) => a.key === focus.key);
  const completed = activities.filter((a) => exerciseDone(block, a)).length;
  const allDone = slots.filter((slot) => slot.countsTowardCompletion).every((slot) => slot.disposition === "active" && exerciseDone(block, slot.effective));
  const finished = ["complete", "partial", "replaced", "skipped"].includes(block.status);
  const missing = block.actual.sets.filter((set) => set.completedAt && (set.rir === null || set.restSeconds === null));
  const context = editing ?? focus;
  const contextActivity = evidenceActivities.find((a) => a.key === context.key)!;
  const contextDraft = overlay?.kind === "edit-set" ? overlay.draft : drafts[context.key]?.[context.setNumber - 1];

  function changeDraft(at: Focus, change: Partial<SetDraft>) {
    if (overlay?.kind === "edit-set" && overlay.focus.key === at.key && overlay.focus.setNumber === at.setNumber) { setOverlay({ ...overlay, draft: editDraft(overlay.draft, change) }); return; }
    setDrafts((value) => ({ ...value, [at.key]: value[at.key].map((draft, i) => i === at.setNumber - 1 ? editDraft(draft, change) : draft) }));
  }
  function nextAfter(timer: WorkoutRest): Focus | null {
    if (activities.some((a) => a.key === timer.exerciseKey) && timer.setNumber < (drafts[timer.exerciseKey]?.length ?? 0)) return { key: timer.exerciseKey, setNumber: timer.setNumber + 1 };
    const replacement = slots.find((slot) => slot.disposition === "active" && slot.provenance.kind === "replacement" && (slot.provenance.replacedActivityKey === timer.exerciseKey || block.sessionPrescription?.changes.some((change) => change.slotId === slot.slotId && change.previousActivity?.key === timer.exerciseKey)));
    if (replacement && !exerciseDone(block, replacement.effective)) return { key: replacement.effective.key, setNumber: 1 };
    const activityIndex = activities.findIndex((a) => a.key === timer.exerciseKey);
    const next = activities.slice(activityIndex + 1).find((a) => !exerciseDone(block, a));
    return next ? { key: next.key, setNumber: Math.max(1, drafts[next.key]?.findIndex((draft) => !draft.done) + 1 || 1) } : null;
  }
  const next = rest ? nextAfter(rest) : null;
  const nextActivity = next ? activities.find((a) => a.key === next.key) : null;
  const restAction = !next ? "Review workout" : next.key === rest?.exerciseKey ? "Start next set" : "Start next exercise";

  async function writeRest(timer: WorkoutRest, record: boolean) {
    const set = blockRef.current.actual.sets.find((entry) => entry.id === timer.setId);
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
    pending.then((result) => { commitSet(result.set); setError(""); }).catch((reason: Error) => setError(`Timer change not saved. ${reason.message}`));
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
      commitSet(result.set); restRef.current = null; setRest(null); setOverlay(null); setCarryOffer(null);
      if (targetFocus) { setFocus(targetFocus); setTerminal(false); }
      else { setTerminal(true); setReview(true); }
      window.scrollTo({ top: 0 });
    } catch (reason) { setError(`Rest not saved. ${(reason as Error).message}`); }
    finally { saving.current = false; setBusy(false); }
  }
  async function saveSet(at: Focus, correction = false) {
    if (saving.current) return;
    const activity = evidenceActivities.find((a) => a.key === at.key)!;
    const draft = correction && overlay?.kind === "edit-set" ? overlay.draft : drafts[at.key][at.setNumber - 1];
    const numerical = ["external_weight", "added_weight", "machine_assistance"].includes(draft.loadMode);
    const perSide = !!(activity.reps?.perSide || activity.details?.perSide);
    const timed = !!activity.durationSeconds;
    if (numerical && numberOrNull(draft.load) === null) { setError("Enter the actual load before completing this set."); return; }
    if (draft.loadMode === "named_band_assistance" && !draft.band.trim()) { setError("Name the band used for this set."); return; }
    const hasResult = timed ? perSide ? draft.leftSeconds !== "" && draft.rightSeconds !== "" : draft.seconds !== "" : perSide ? draft.left !== "" && draft.right !== "" : draft.reps !== "" || (!!activity.details?.qualitySets && draft.seconds !== "");
    if (!hasResult) { setError(`Enter actual ${timed ? "time" : perSide ? "left and right reps" : "reps"} before completing this set.`); return; }
    saving.current = true; setBusy(true); setError("");
    const timer: WorkoutRest = { setId: draft.id ?? 0, exerciseKey: at.key, setNumber: at.setNumber, startedAt: Date.now(), targetSeconds: activity.restSeconds ?? 120, pausedAt: null, pausedMs: 0, endedAt: null };
    try {
      await restWrites.current.catch(() => undefined);
      const existing = blockRef.current.actual.sets.find((set) => set.id === draft.id);
      const result = await request<SetWriteResponse>("/api/sets", {
        id: draft.id, blockId: block.id, exerciseKey: at.key, setNumber: at.setNumber,
        loadMode: draft.loadMode, loadValue: numerical ? numberOrNull(draft.load) : null, loadUnit: numerical ? draft.unit : null, bandLabel: draft.loadMode === "named_band_assistance" ? draft.band.trim() : null,
        reps: perSide ? null : numberOrNull(draft.reps), leftReps: perSide ? numberOrNull(draft.left) : null, rightReps: perSide ? numberOrNull(draft.right) : null, rir: numberOrNull(draft.rir), completed: true,
        details: { ...existing?.details, durationSeconds: numberOrNull(draft.seconds), leftDurationSeconds: numberOrNull(draft.leftSeconds), rightDurationSeconds: numberOrNull(draft.rightSeconds), note: draft.note, variation: draft.variation, quality: draft.quality, contactHeight: draft.contactHeight, distance: numberOrNull(draft.distance), ...(!correction ? { restTimer: timer as unknown as JsonValue } : restRef.current?.setId === draft.id ? { restTimer: existing?.details.restTimer ?? restRef.current as unknown as JsonValue } : {}) },
      });
      commitSet(result.set);
      const saved = draftFor(activity, result.set);
      setDrafts((value) => ({ ...value, [at.key]: (value[at.key] ?? block.actual.sets.filter((set) => set.exerciseKey === at.key).map((set) => draftFor(activity, set))).map((entry, i) => i === at.setNumber - 1 ? saved : !correction && i === at.setNumber ? preloadDraft(activity, i + 1, block.exerciseMemory?.[at.key], entry, saved) : entry) }));
      if (correction) {
        const following = drafts[at.key]?.[at.setNumber];
        if (following && !following.done && !following.touched && ["load", "unit", "loadMode", "band", "reps", "left", "right"].some((field) => following[field as keyof SetDraft] !== saved[field as keyof SetDraft])) setCarryOffer({ focus: { key: at.key, setNumber: at.setNumber + 1 }, draft: saved });
        setEditing(null);
      }
      else {
        const running = { ...timer, setId: result.set.id, targetSeconds: result.prescribedRestSeconds ?? timer.targetSeconds };
        restRef.current = running; setRest(running); setDrawer(false); window.scrollTo({ top: 0 });
        if (running.targetSeconds !== timer.targetSeconds) {
          const pending = restWrites.current.catch(() => undefined).then(() => writeRest(running, false));
          restWrites.current = pending;
          pending.then((response) => commitSet(response.set)).catch((reason: Error) => setError(`Set saved. Updated rest target not saved. ${reason.message}`));
        }
      }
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
    try {
      const day = await request<TodayResponse>(`/api/blocks/${encodeURIComponent(block.id)}`, { action, note, ...(action === "replace" ? { replacement: { activityType: sport.trim(), durationSeconds: Math.round(Number(sportMinutes) * 60), note } } : {}) });
      // The response is this day's Today: hand it over so Today shows it without reading it again.
      primedResources.prime(todayResourceUrl(day.date), day);
      router.push(`/?date=${initial.date}`);
    }
    catch (reason) { setError((reason as Error).message); saving.current = false; setBusy(false); }
  }
  function showReview() { setDrawer(false); setEditing(null); setReview(true); }
  function closeCorrection() {
    if (busy) return;
    if (overlay?.kind === "edit-set" && JSON.stringify({ ...overlay.draft, touched: false, loadAnchor: undefined }) !== JSON.stringify({ ...overlay.original, touched: false, loadAnchor: undefined }) && !window.confirm("Discard changes?")) return;
    setEditing(null); setError("");
  }
  function applyBlock(updated: TrainingBlock) {
    blockRef.current = updated; setBlock(updated); setDrafts((value) => ({ ...value, ...initialDrafts(updated, value) }));
    if (!updated.prescription.activities.some((activity) => activity.key === focus.key)) {
      const activity = updated.prescription.activities.find((a) => !exerciseDone(updated, a)) ?? updated.prescription.activities[0];
      if (activity) setFocus({ key: activity.key, setNumber: 1 }); else setTerminal(true);
    }
  }
  async function modify(operation: SessionPrescriptionOperation) {
    if (saving.current) return;
    saving.current = true; setBusy(true); setError(""); setNotice("");
    const revision = block.prescriptionRevision ?? 0;
    try {
      if (modificationUnconfirmed.current) {
        const refreshed = await request<BlockResponse>(`/api/blocks/${encodeURIComponent(block.id)}`);
        applyBlock(refreshed.block); modificationUnconfirmed.current = false;
        setOverlay({ kind: "details" }); setNotice("Workout refreshed. Review the order before making another change."); return;
      }
      await restWrites.current.catch(() => undefined);
      modificationUnconfirmed.current = true;
      const response = await fetch(`/api/blocks/${encodeURIComponent(block.id)}/prescription`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ expectedRevision: revision, operation }) });
      const payload = await response.json();
      if (!response.ok) throw new RequestError(payload.error?.message ?? "Workout change not saved. Try again.", response.status, payload.error?.code);
      const result = payload as SessionPrescriptionResponse;
      modificationUnconfirmed.current = false;
      applyBlock({ ...blockRef.current, sessionPrescription: result.prescription, prescriptionRevision: result.prescriptionRevision, prescription: { activities: result.prescription.slots.filter((slot) => slot.disposition === "active").map((slot) => slot.effective) }, exerciseMemory: { ...block.exerciseMemory, ...result.exerciseMemory } });
      setOverlay({ kind: "details" }); setNotice("Workout updated. This workout only.");
    } catch (reason) {
      try {
        const refreshed = await request<BlockResponse>(`/api/blocks/${encodeURIComponent(block.id)}`);
        modificationUnconfirmed.current = false;
        applyBlock(refreshed.block);
        if (reason instanceof RequestError && reason.code === "STALE_WORKOUT") { setOverlay({ kind: "details" }); setNotice("Workout changed in another tab. Review the updated order."); }
        else if ((refreshed.block.prescriptionRevision ?? 0) !== revision) { setOverlay({ kind: "details" }); setNotice("The workout changed. Review the updated order before making another change."); }
        else setError((reason as Error).message || "Workout change not saved. Try again.");
      } catch { setError("Could not confirm the workout change. Try again to refresh before making another change."); }
    } finally { saving.current = false; setBusy(false); }
  }
  const restSeconds = rest ? restElapsed(rest, now) : 0;
  const overtime = rest ? restSeconds >= rest.targetSeconds : false;

  return <main className={`${styles.workoutFocus} workout-focus${rest ? " is-resting" : ""}`}>
    <header className="focus-header"><Link className="back-link" href={`/?date=${initial.date}`} aria-label="Back to Today"><Icon name="back" /></Link><h1>{block.name}</h1><span className="data workout-elapsed" aria-label="Workout elapsed time">{clock(block.startedAt ? ((block.completedAt ? Date.parse(block.completedAt) : now) - Date.parse(block.startedAt)) / 1000 : 0)}</span></header>
    <div className="workout-navigation"><div className="exercise-progress" role="img" aria-label={`${completed} of ${activities.length} activities complete`}>{activities.map((activity) => <span aria-hidden="true" key={activity.key} className={exerciseDone(block, activity) ? "done" : activity.key === (rest?.exerciseKey ?? focus.key) ? "current" : ""} />)}</div><button className="text-button" onClick={() => { setDrawer(true); setEditing(null); setError(""); }}>Workout details</button></div>
    {finished ? <section className="workout-terminal"><h2>{block.name} is recorded</h2><Link className="button primary full" href={`/history/${initial.date}`}>View recorded details</Link></section> : rest ? <aside className="rest-stage" aria-label="Rest timer">
      <div className="rest-saved-row"><p className="rest-completed">✓ {evidenceActivities.find((a) => a.key === rest.exerciseKey)?.name}, set {rest.setNumber} saved</p><button className="text-button" disabled={busy} aria-label={`Edit ${evidenceActivities.find((a) => a.key === rest.exerciseKey)?.name}, set ${rest.setNumber}`} onClick={() => { setEditing({ key: rest.exerciseKey, setNumber: rest.setNumber }, "rest"); setError(""); }}>Edit</button></div>
      <div className="rest-dominant"><p className="rest-phase" role="status">{rest.pausedAt !== null ? overtime ? "Overtime paused" : "Rest paused" : overtime ? "Overtime" : "Rest"}</p><div className="rest-clock" role="timer">{overtime ? "+" : ""}{clock(overtime ? Math.floor(restSeconds - rest.targetSeconds) : rest.targetSeconds - restSeconds)}</div><div className="rest-adjustments"><button className="button secondary" disabled={busy} onClick={() => adjustRest("pause")}>{rest.pausedAt !== null ? "Resume" : "Pause"}</button><button className="button secondary" disabled={busy} onClick={() => adjustRest("add")}>+30 sec</button></div></div>
      <div className="rest-next">{nextActivity && next ? <><span>Next</span><h2>{nextActivity.name}</h2><p>{nextActivity.sets ? `Set ${next.setNumber} of ${drafts[next.key].length}` : target(nextActivity)}</p></> : <><span>Next</span><h2>Workout review</h2><p>Check recorded work and finish.</p></>}</div>
      {error && <ErrorNotice message={error} />}<div className="state-primary"><button className="button primary full" disabled={busy || !!overlay} onClick={() => endRest()}>{busy ? "Saving…" : restAction}</button></div>
    </aside> : terminal || !current ? <section className="workout-terminal"><h2>Ready to review</h2><p>{completed} of {activities.length} activities recorded</p><button className="button primary full" onClick={showReview}>Review workout</button></section> : current.sets ? <ExerciseEntry key={`${current.key}-${focus.setNumber}`} activity={current} memory={block.exerciseMemory?.[current.key]} draft={drafts[focus.key][focus.setNumber - 1]} setNumber={focus.setNumber} setCount={drafts[focus.key].length} onChange={(change) => changeDraft(focus, change)} onComplete={() => saveSet(focus, !!drafts[focus.key][focus.setNumber - 1].done)} busy={busy} error={error} correction={!!drafts[focus.key][focus.setNumber - 1].done} /> : <section className="focused-activity"><h2>{current.name}</h2>{block.blockKey === "easy_run" && <button className="text-button" onClick={() => setReplacement(true)}>Replace with sport</button>}<ActivityForm key={current.key} activity={current} block={block} disabled={finished} onSavingChange={setBusy} onSaved={(updated) => { blockRef.current = updated; setBlock(updated); const nextActivity = activities[index + 1]; if (nextActivity) goTo(nextActivity.key); else { setTerminal(true); setReview(true); } }} /></section>}

    {carryOffer && !overlay && <button className="text-button" onClick={() => { const offer = carryOffer; setDrafts((value) => ({ ...value, [offer.focus.key]: value[offer.focus.key].map((draft, index) => index === offer.focus.setNumber - 1 && !draft.touched && !draft.done ? { ...carryDraft(offer.draft, offer.focus.setNumber - 1), touched: true } : draft) })); setCarryOffer(null); }}>Use for next set</button>}
    {drawer && <Modal title={editing ? `Edit ${contextActivity.name} · set ${context.setNumber}` : "Workout details"} busy={busy} onClose={() => { if (editing) closeCorrection(); else { setDrawer(false); setError(""); } }}>
      {movedFrom(block) && <p className="schedule-provenance">{movedFrom(block)}</p>}{notice && <p role="status">{notice}</p>}{!editing && error && <ErrorNotice message={error} />}
      {editing && contextDraft ? <><button className="text-button" disabled={busy} onClick={closeCorrection}>Cancel</button>{rest && <p className="correction-rest" role="timer">Rest {rest.pausedAt === null ? "running" : "paused"} · {clock(Math.max(0, rest.targetSeconds - restSeconds))}{overtime ? ` · ${clock(restSeconds - rest.targetSeconds)} overtime` : ""}</p>}<ExerciseEntry key={`${context.key}-${context.setNumber}`} activity={contextActivity} draft={contextDraft} setNumber={context.setNumber} setCount={drafts[context.key]?.length ?? context.setNumber} onChange={(change) => changeDraft(context, change)} onComplete={() => saveSet(context, true)} busy={busy} error={error} correction /></> : <>
        {contextDraft && <section className="drawer-current"><h3>{contextActivity.name} · set {context.setNumber}</h3><div className="form-grid"><label><span>Load mode</span><select value={contextDraft.loadMode} onChange={(event) => changeDraft(context, { loadMode: event.target.value as SetDraft["loadMode"] })}>{loadModes.map((mode) => <option value={mode.value} key={mode.value}>{mode.label}</option>)}</select></label><div><span className="field-label">Load unit</span><LoadUnit value={contextDraft.unit} disabled={busy} onChange={(unit) => changeDraft(context, { unit })} /></div></div><div className="details-fields">{!!contextActivity.details?.variationRequired && <label><span>Variation used</span><input value={contextDraft.variation} onChange={(event) => changeDraft(context, { variation: event.target.value })} /></label>}{!!(contextActivity.details?.contactHeightRequired || contextActivity.details?.contactHeightOptional) && <label><span>Torso contact height</span><input value={contextDraft.contactHeight} onChange={(event) => changeDraft(context, { contactHeight: event.target.value })} /></label>}{!!(contextActivity.details?.qualityOptional || contextActivity.details?.qualitySets || contextActivity.details?.cleanLandingPriority) && <label><span>Quality</span><input value={contextDraft.quality} onChange={(event) => changeDraft(context, { quality: event.target.value })} /></label>}{!!contextActivity.details?.qualitySets && <label><span>Hold time in seconds (if timed)</span><input type="number" inputMode="decimal" value={contextDraft.seconds} onChange={(event) => changeDraft(context, { seconds: event.target.value })} /></label>}<label><span>Comment</span><textarea value={contextDraft.note} onChange={(event) => changeDraft(context, { note: event.target.value })} /></label></div></section>}
        <details className="drawer-history"><summary>Recorded sets and previous training</summary>{evidenceActivities.filter((a) => a.sets).map((activity) => <section key={activity.key}><h3>{activity.name}</h3>{block.actual.sets.filter((set) => set.exerciseKey === activity.key).map((set) => <button className="saved-set-link" key={set.id} onClick={() => { setEditing({ key: set.exerciseKey, setNumber: set.setNumber }); setError(""); }}> <span>Edit {activity.name}, set {set.setNumber}</span><small>{resultLabel(set)}</small></button>)}<p className="small muted">{activity.baseline?.basis === "logged_actual" ? activity.baseline.label : activity.baseline?.status === "available" ? `Plan reference: ${activity.baseline.label}` : "No baseline yet"}</p></section>)}</details>
        <h3 className="section-heading">Exercise order</h3><ol className="drawer-exercises">{slots.map((slot, i) => <li key={slot.slotId}><div className="exercise-order-row"><button aria-label={`${rest ? "End rest and open " : "Go to "}${slot.effective.name}`} onClick={() => goTo(slot.effective.key)} disabled={busy || slot.disposition === "skipped"}><span className="navigator-index">{exerciseDone(block, slot.effective) ? "✓" : i + 1}</span><span><strong>{slot.effective.name}</strong><small>{slot.disposition === "skipped" ? "Skipped" : exerciseDone(block, slot.effective) ? completedSummary(block, slot.effective) : target(slot.effective)}</small>{slot.provenance.kind === "added" && <small>Added today</small>}{slot.provenance.kind === "replacement" && <small>Replaced {slot.provenance.replacedActivityName}{slot.provenance.reason ? ` · ${slot.provenance.reason}` : ""}</small>}</span></button>{block.kind === "strength" && slot.effective.type === "exercise" && slot.effective.sets && slot.disposition === "active" && !finished && <button className="text-button exercise-more" aria-label={`More actions for ${slot.effective.name}`} disabled={busy} onClick={() => { setOverlay({ kind: "exercise-actions", slotId: slot.slotId }); setError(""); }}>More</button>}</div></li>)}</ol>{block.kind === "strength" && !finished && <button className="text-button" disabled={busy} onClick={() => { setOverlay({ kind: "add-exercise" }); setError(""); }}>+ Add exercise</button>}
        <label><span>Session note (optional)</span><textarea value={note} onChange={(event) => setNote(event.target.value)} /></label><div className="dialog-actions">{rest ? <button className="button secondary" disabled={busy} onClick={() => endRest(false)}>End rest without recording</button> : <button className="button secondary" disabled={busy} onClick={showReview}>Review and finish</button>}</div>
      </>}
    </Modal>}
    {overlay && (overlay.kind === "exercise-actions" || overlay.kind === "replace-exercise" || overlay.kind === "edit-prescription" || overlay.kind === "add-exercise") && <PrescriptionSheet overlay={overlay} block={block} busy={busy} error={error} onOverlay={(value) => { setOverlay(value); setError(""); }} onClose={() => { setOverlay({ kind: "details" }); setError(""); }} onModify={modify} onEditSet={(key, setNumber) => setEditing({ key, setNumber })} onExisting={(key) => { setOverlay({ kind: "details" }); setNotice(`${slots.find((slot) => slot.effective.key === key)?.effective.name ?? "Exercise"} is already in this workout. Open its row below.`); }} />}
    {review && <Modal title={`${block.name} · finish review`} onClose={() => setReview(false)}><p>{completed} of {activities.length} activities complete</p>{!allDone && <div className="notice warning"><h3>Unfinished activities</h3><ul>{slots.filter((slot) => slot.countsTowardCompletion && (slot.disposition === "skipped" || !exerciseDone(block, slot.effective))).map((slot) => <li key={slot.slotId}>{slot.effective.name}{slot.disposition === "skipped" ? " · skipped" : ""}</li>)}</ul></div>}{initial.program.isCalibration && missing.length > 0 && <details><summary>Missing calibration details</summary><ul className="plain-list">{missing.map((set) => <li key={set.id}><button className="text-button" onClick={() => { setReview(false); setDrawer(true); setEditing({ key: set.exerciseKey, setNumber: set.setNumber }, "review"); }}>{activities.find((a) => a.key === set.exerciseKey)?.name}, set {set.setNumber}</button><p className="small muted">{[set.rir === null ? "RIR" : "", set.restSeconds === null ? "Rest" : ""].filter(Boolean).join(" and ")} not recorded</p></li>)}</ul></details>}<label><span>Session note (optional)</span><textarea value={note} onChange={(event) => setNote(event.target.value)} /></label>{error && <ErrorNotice message={error} />}<div className="dialog-actions"><button className="button primary" disabled={busy} onClick={() => finish(allDone ? "complete" : "partial")}>{busy ? "Saving…" : allDone ? `Finish ${block.name}` : "Finish as partial"}</button><button className="button secondary" onClick={() => setReview(false)}>Return to workout</button></div></Modal>}
    {replacement && <Modal title="Replace run with sport" onClose={() => setReplacement(false)}><p className="muted small">The prescribed run and performed sport both remain in your history.</p><form className="activity-form" onSubmit={(event) => { event.preventDefault(); finish("replace"); }}><label><span>Sport</span><input required value={sport} onChange={(event) => setSport(event.target.value)} /></label><label><span>Actual duration (minutes)</span><input type="number" inputMode="decimal" min="1" step="any" required value={sportMinutes} onChange={(event) => setSportMinutes(event.target.value)} /></label><label><span>Note (optional)</span><textarea value={note} onChange={(event) => setNote(event.target.value)} /></label>{error && <ErrorNotice message={error} />}<button className="button primary" disabled={busy}>Record sport replacement</button></form></Modal>}
  </main>;
}
