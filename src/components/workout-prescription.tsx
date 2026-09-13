"use client";

import { useState } from "react";
import type { EditableTarget, PrescriptionActivity, SessionActivitySlot, SessionPrescriptionOperation, TrainingBlock } from "@/lib/contracts";
import { dateLabel, exerciseDone, resultLabel, target } from "@/lib/client/format";
import { additionalSetTarget, draftFor, loadModes, slotHasEvidence } from "@/lib/client/workout-state";
import { ErrorNotice, Modal } from "@/components/ui";

export type PrescriptionOverlay = { kind: "exercise-actions" | "replace-exercise" | "edit-prescription"; slotId: string } | { kind: "add-exercise" };
export function workoutSlots(block: TrainingBlock): SessionActivitySlot[] {
  return block.sessionPrescription?.slots ?? block.prescription.activities.map((activity) => ({ slotId: activity.key, original: activity, effective: activity, disposition: "active", countsTowardCompletion: !activity.optional, provenance: { kind: "prescribed" } }));
}
export function PrescriptionSheet({ overlay, block, busy, error, onOverlay, onClose, onModify, onEditSet, onExisting }: {
  overlay: PrescriptionOverlay; block: TrainingBlock; busy: boolean; error: string;
  onOverlay: (overlay: PrescriptionOverlay) => void; onClose: () => void;
  onModify: (operation: SessionPrescriptionOperation) => void;
  onEditSet: (key: string, setNumber: number) => void; onExisting: (key: string) => void;
}) {
  const slots = workoutSlots(block);
  const slot = "slotId" in overlay ? slots.find((entry) => entry.slotId === overlay.slotId) : undefined;
  const evidence = (entry: SessionActivitySlot) => slotHasEvidence(block, entry);
  const movable = slots.filter((entry) => entry.disposition === "active" && entry.effective.type !== "warmup" && !evidence(entry));
  const moveIndex = slot ? movable.indexOf(slot) : -1;
  function move(direction: -1 | 1) {
    if (!slot) return;
    const other = movable[moveIndex + direction]; if (!other) return;
    const order = slots.map((entry) => entry.slotId);
    const a = order.indexOf(slot.slotId), b = order.indexOf(other.slotId);
    [order[a], order[b]] = [order[b], order[a]];
    onModify({ type: "reorder", orderedSlotIds: order });
  }
  return <Modal title={overlay.kind === "add-exercise" ? "Add exercise" : overlay.kind === "exercise-actions" ? slot?.effective.name ?? "Exercise actions" : overlay.kind === "replace-exercise" ? "Change exercise" : "Edit prescription"} busy={busy} onClose={onClose}>
    {overlay.kind === "exercise-actions" && slot ? <>
      <p className="small muted">This workout only</p>{block.actual.sets.filter((set) => set.exerciseKey === slot.effective.key).map((set) => <button className="saved-set-link" key={set.id} onClick={() => onEditSet(set.exerciseKey, set.setNumber)}><span>Edit {slot.effective.name}, set {set.setNumber}</span><small>{resultLabel(set)}</small></button>)}
      {!exerciseDone(block, slot.effective) && <div className="exercise-actions">
        <button className="text-button" disabled={busy} onClick={() => onOverlay({ kind: "replace-exercise", slotId: slot.slotId })}>{evidence(slot) ? "Replace remaining work" : "Change exercise"}</button>
        {evidence(slot) ? <button className="text-button" disabled={busy || (slot.effective.sets?.max ?? 0) >= 10} onClick={() => onModify({ type: "update", slotId: slot.slotId, prescription: { sets: additionalSetTarget(slot.effective) } })}>+ Add set</button> : <>
          <button className="text-button" disabled={busy} onClick={() => onOverlay({ kind: "edit-prescription", slotId: slot.slotId })}>Edit this workout’s prescription</button>
          <button className="text-button" disabled={busy || moveIndex <= 0} onClick={() => move(-1)}>Move earlier</button>
          <button className="text-button" disabled={busy || moveIndex < 0 || moveIndex >= movable.length - 1} onClick={() => move(1)}>Move later</button>
          <button className="text-button" disabled={busy} onClick={() => onModify(slot.provenance.kind === "added" ? { type: "remove_added", slotId: slot.slotId } : { type: "skip", slotId: slot.slotId })}>{slot.provenance.kind === "added" ? "Remove exercise" : "Skip this exercise"}</button>
        </>}
      </div>}{error && <ErrorNotice message={error} />}
    </> : <PrescriptionEditor key={`${overlay.kind}-${slot?.slotId ?? "new"}`} mode={overlay.kind === "exercise-actions" ? "edit-prescription" : overlay.kind} slot={slot} block={block} busy={busy} error={error} onSubmit={onModify} onExisting={onExisting} />}
  </Modal>;
}

function PrescriptionEditor({ mode, slot, block, busy, error, onSubmit, onExisting }: { mode: "add-exercise" | "replace-exercise" | "edit-prescription"; slot?: SessionActivitySlot; block: TrainingBlock; busy: boolean; error: string; onSubmit: (operation: SessionPrescriptionOperation) => void; onExisting: (key: string) => void }) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<PrescriptionActivity | null>(mode === "edit-prescription" ? slot?.effective ?? null : null);
  const [sets, setSets] = useState(String(slot?.effective.sets?.min ?? 3));
  const [setsEdited, setSetsEdited] = useState(false);
  const [minReps, setMinReps] = useState(String(slot?.effective.reps?.min ?? 5));
  const [maxReps, setMaxReps] = useState(String(slot?.effective.reps?.max ?? 8));
  const [rest, setRest] = useState(String(slot?.effective.restSeconds ?? 120));
  const [minRir, setMinRir] = useState(String(slot?.effective.rir?.min ?? ""));
  const [maxRir, setMaxRir] = useState(String(slot?.effective.rir?.max ?? ""));
  const [reason, setReason] = useState("");
  const recorded = block.actual.sets.filter((set) => set.exerciseKey === slot?.effective.key && set.completedAt).length;
  const library = (block.exerciseLibrary ?? []).filter((activity) => activity.sets && activity.name.toLowerCase().includes(query.toLowerCase())).sort((a, b) => {
    const aDate = block.exerciseMemory?.[a.key]?.lastExposure?.date ?? "", bDate = block.exerciseMemory?.[b.key]?.lastExposure?.date ?? "";
    return bDate.localeCompare(aDate) || a.name.localeCompare(b.name);
  });
  function choose(activity: PrescriptionActivity) {
    if (workoutSlots(block).some((entry) => entry.effective.key === activity.key)) { onExisting(activity.key); return; }
    setSelected(activity); setSets(String(recorded ? Math.max(1, (slot?.effective.sets?.min ?? 3) - recorded) : activity.sets?.min ?? slot?.effective.sets?.min ?? 3)); setMinReps(String(activity.reps?.min ?? slot?.effective.reps?.min ?? 5)); setMaxReps(String(activity.reps?.max ?? slot?.effective.reps?.max ?? 8)); setRest(String(activity.restSeconds ?? slot?.effective.restSeconds ?? 120)); setMinRir(String(activity.rir?.min ?? "")); setMaxRir(String(activity.rir?.max ?? ""));
  }
  return <form className="prescription-editor" onSubmit={(event) => {
    event.preventDefault(); if (!selected) return;
    const prescribedSets = mode === "edit-prescription" && !setsEdited && slot?.effective.sets ? slot.effective.sets : { min: Number(sets), max: Number(sets) };
    const prescription: EditableTarget = { sets: prescribedSets, ...(selected.reps ? { reps: { min: Number(minReps), max: Number(maxReps), ...(selected.reps.perSide ? { perSide: true } : {}) } } : {}), ...(minRir !== "" && maxRir !== "" ? { rir: { min: Number(minRir), max: Number(maxRir) } } : {}), restSeconds: Number(rest) };
    if (mode === "add-exercise") onSubmit({ type: "add", exerciseKey: selected.key, prescription });
    else if (mode === "replace-exercise" && slot) onSubmit({ type: "replace", slotId: slot.slotId, exerciseKey: selected.key, prescription, reason });
    else if (slot) onSubmit({ type: "update", slotId: slot.slotId, prescription });
  }}>
    <p className="small muted">This workout only</p>{!selected ? <><label><span>Search exercises</span><input type="search" value={query} disabled={busy} onChange={(event) => setQuery(event.target.value)} /></label><ul className="exercise-search">{library.map((activity) => <li key={activity.key}><button type="button" disabled={busy} onClick={() => choose(activity)}><strong>{activity.name}</strong><small>{loadModes.find((entry) => entry.value === draftFor(activity).loadMode)?.label}{block.exerciseMemory?.[activity.key]?.lastExposure ? ` · Last ${dateLabel(block.exerciseMemory[activity.key].lastExposure!.date, "short")}` : ""}{workoutSlots(block).some((entry) => entry.effective.key === activity.key) ? " · Already in workout" : ""}</small></button></li>)}</ul>{!library.length && <p>No matching exercises in this program.</p>}{mode === "replace-exercise" && slot && !recorded && <button type="button" className="text-button" disabled={busy} onClick={() => onSubmit({ type: "skip", slotId: slot.slotId })}>Skip this exercise</button>}</> : <>
      <h3>{selected.name}</h3><p className="small muted">{loadModes.find((entry) => entry.value === draftFor(selected).loadMode)?.label} · {target(selected)}</p>{mode !== "edit-prescription" && <button type="button" className="text-button" disabled={busy} onClick={() => setSelected(null)}>Choose another exercise</button>}
      <div className="form-grid"><label><span>{mode === "replace-exercise" && recorded ? "Remaining sets" : "Sets"}</span><input type="number" required min="1" max="10" value={sets} disabled={busy} onChange={(event) => { setSets(event.target.value); setSetsEdited(true); }} /></label><label><span>Rest (seconds)</span><input type="number" required min="0" max="900" value={rest} disabled={busy} onChange={(event) => setRest(event.target.value)} /></label>{selected.reps && <><label><span>Minimum reps</span><input type="number" required min="1" max="100" value={minReps} disabled={busy} onChange={(event) => setMinReps(event.target.value)} /></label><label><span>Maximum reps</span><input type="number" required min={Number(minReps)} max="100" value={maxReps} disabled={busy} onChange={(event) => setMaxReps(event.target.value)} /></label></>}<label><span>Minimum target RIR</span><input type="number" min="0" max="10" value={minRir} disabled={busy} required={maxRir !== ""} onChange={(event) => setMinRir(event.target.value)} /></label><label><span>Maximum target RIR</span><input type="number" min={Number(minRir)} max="10" value={maxRir} disabled={busy} required={minRir !== ""} onChange={(event) => setMaxRir(event.target.value)} /></label></div>
      {mode === "replace-exercise" && <label><span>Reason (optional)</span><input value={reason} maxLength={500} disabled={busy} onChange={(event) => setReason(event.target.value)} /></label>}{recorded > 0 && <p className="small muted">{recorded} recorded {recorded === 1 ? "set stays" : "sets stay"} in history.</p>}
      <button className="button primary full" disabled={busy}>{busy ? "Saving…" : mode === "add-exercise" ? "Add to workout" : "Save workout change"}</button>
    </>}{error && <ErrorNotice message={error} />}
  </form>;
}
