"use client";

import { useId, type ReactNode } from "react";
import type { PrescriptionActivity } from "@/lib/contracts";
import type { SetDraft } from "@/lib/client/workout-state";
import { duration, range } from "@/lib/client/format";
import { ErrorNotice } from "@/components/ui";

export function ExerciseEntry({ activity, draft, setNumber, setCount, onChange, onComplete, busy, error, correction = false }: {
  activity: PrescriptionActivity; draft: SetDraft; setNumber: number; setCount: number;
  onChange: (change: Partial<SetDraft>) => void; onComplete: () => void; busy: boolean; error: string; correction?: boolean;
}) {
  const unilateral = !!(activity.reps?.perSide || activity.details?.perSide);
  const timed = !!activity.durationSeconds;
  const weighted = ["external_weight", "added_weight", "machine_assistance"].includes(draft.loadMode);
  const loadRange = activity.baseline?.suggested.loadValueRange;
  return <form className="active-set" aria-label={`${activity.name} set ${setNumber}`} onSubmit={(event) => { event.preventDefault(); onComplete(); }}>
    <div className="active-set-heading">
      <h2>{activity.name}</h2>
      <p className="set-position">Set {setNumber} of {setCount}</p>
      <p className="set-prescription">{activity.reps ? `${range(activity.reps)} reps${unilateral ? " each side" : ""}` : timed ? `${duration(activity.durationSeconds)}${unilateral ? " each side" : ""}` : "Quality set"}<span>Target RIR {activity.rir ? range(activity.rir) : activity.details?.rirTarget ? String(activity.details.rirTarget) : "not specified"}</span></p>
    </div>
    <div className="suggestion-cue"><p><span>{draft.source}</span>{draft.source === "Plan start" && loadRange ? <span> · {loadRange.min}–{loadRange.max} {activity.baseline?.suggested.loadUnit} range</span> : null}</p>{!draft.done && <p>{draft.repSource}. Editable until you complete this set.</p>}</div>
    <div className={`active-values${unilateral ? " has-sides" : ""}`}>
      {weighted && <Stepper label="Load" value={draft.load} onChange={(load) => onChange({ load })} step={draft.unit === "lb" ? 2.5 : 1} disabled={busy} suffix={<select aria-label="Unit" value={draft.unit} disabled={busy} onChange={(event) => onChange({ unit: event.target.value as "lb" | "kg" })}><option value="lb">lb</option><option value="kg">kg</option></select>} hint={draft.loadMode === "added_weight" ? "Added to bodyweight" : draft.loadMode === "machine_assistance" ? "Machine assistance" : undefined} />}
      {draft.loadMode === "named_band_assistance" && <label className="band-control"><span>Band name</span><input required value={draft.band} disabled={busy} placeholder="Name your band" onChange={(event) => onChange({ band: event.target.value })} /></label>}
      {(draft.loadMode === "bodyweight" || draft.loadMode === "no_load") && <p className="load-mode-cue">{draft.loadMode === "bodyweight" ? "Bodyweight" : "No load"}</p>}
      {timed ? unilateral ? <><Stepper label="Left seconds" value={draft.leftSeconds} onChange={(leftSeconds) => onChange({ leftSeconds })} step={1} disabled={busy} /><Stepper label="Right seconds" value={draft.rightSeconds} onChange={(rightSeconds) => onChange({ rightSeconds })} step={1} disabled={busy} /></> : <Stepper label="Seconds" value={draft.seconds} onChange={(seconds) => onChange({ seconds })} step={1} disabled={busy} /> : unilateral ? <><Stepper label="Left reps" value={draft.left} onChange={(left) => onChange({ left })} step={1} disabled={busy} /><Stepper label="Right reps" value={draft.right} onChange={(right) => onChange({ right })} step={1} disabled={busy} /></> : <Stepper label="Reps" value={draft.reps} onChange={(reps) => onChange({ reps })} step={1} disabled={busy} />}
      <Stepper label="RIR" value={draft.rir} onChange={(rir) => onChange({ rir })} step={1} max={10} disabled={busy} hint="Reps in reserve · record this set’s effort" />
    </div>
    {error && <ErrorNotice message={error} />}
    <div className="state-primary"><button className="button primary full" disabled={busy} type="submit">{busy ? "Saving…" : correction ? `Save set ${setNumber} changes` : `Complete set ${setNumber}`}</button></div>
  </form>;
}

function Stepper({ label, value, onChange, step, max, suffix, hint, disabled }: { label: string; value: string; onChange: (value: string) => void; step: number; max?: number; suffix?: ReactNode; hint?: string; disabled: boolean }) {
  const id = useId();
  function adjust(direction: number) { const number = Number(value || 0); const next = Math.max(0, Math.min(max ?? Infinity, Math.round((number + step * direction) * 1000) / 1000)); onChange(String(next)); }
  return <div className="stepper"><div className="stepper-label"><label htmlFor={id}>{label}</label>{suffix}</div><div className="stepper-controls"><button type="button" aria-label={`Decrease ${label}`} disabled={disabled} onClick={() => adjust(-1)}>−</button><input id={id} aria-label={label} required={label === "Load"} type="number" inputMode={label.toLowerCase().includes("reps") ? "numeric" : "decimal"} min="0" max={max} step="any" value={value} placeholder="—" disabled={disabled} onChange={(event) => onChange(event.target.value)} /><button type="button" aria-label={`Increase ${label}`} disabled={disabled} onClick={() => adjust(1)}>+</button></div>{hint && <p className="stepper-hint">{hint}</p>}</div>;
}
