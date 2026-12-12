"use client";

import { useEffect, useRef, useState } from "react";
import type { DayWorkoutMutationInput, TodayResponse, TrainingBlock, WorkoutLibraryEntry } from "@/lib/contracts";
import { RequestError } from "@/lib/client/api";
import { dateLabel } from "@/lib/client/format";
import { isTrainingWorkoutKind } from "@/lib/workout-kinds";
import { Modal } from "@/components/ui";
import styles from "./day-workout-editor.module.css";

export type DayWorkoutIntent =
  | { type: "add" }
  | { type: "replace"; block: TrainingBlock }
  | { type: "restore"; block: TrainingBlock }
  | { type: "remove_added"; block: TrainingBlock };

type Props = {
  date: string;
  blocks: TrainingBlock[];
  revision: number;
  workoutLibrary: WorkoutLibraryEntry[];
  editable: boolean;
  disabled: boolean;
  intent: DayWorkoutIntent | null;
  onIntentChange: (intent: DayWorkoutIntent | null) => void;
  onBusyChange: (busy: boolean) => void;
  onSaved: (day: TodayResponse) => void;
  onReload: () => Promise<void>;
  onMessage: (message: string) => void;
};

function kindLabel(kind: string) {
  return kind.charAt(0).toUpperCase() + kind.slice(1);
}

async function mutateDay(date: string, input: DayWorkoutMutationInput): Promise<TodayResponse> {
  const response = await fetch(`/api/days/${encodeURIComponent(date)}/workouts`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  const payload = await response.json().catch(() => null) as TodayResponse | { error?: { code?: string; message?: string } } | null;
  if (!response.ok) {
    const error = payload && "error" in payload ? payload.error : undefined;
    throw new RequestError(error?.message ?? "Workout change not saved. Try again.", response.status, error?.code);
  }
  if (!payload || !("date" in payload)) throw new RequestError("The server returned an invalid response. Try again.", 502, "INVALID_RESPONSE");
  return payload;
}

export function DayWorkoutEditor({ date, blocks, revision, workoutLibrary, editable, disabled, intent, onIntentChange, onBusyChange, onSaved, onReload, onMessage }: Props) {
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [reviewReplacement, setReviewReplacement] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const submitting = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const activeKeys = new Set(blocks.map((block) => block.blockKey));
  // Change workout offers training workouts only; an extra such as a class is added beside the day's workout.
  const choices = workoutLibrary.filter((entry) => !activeKeys.has(entry.key) && (intent?.type !== "replace" || isTrainingWorkoutKind(entry.kind)));
  const selected = workoutLibrary.find((entry) => entry.key === selectedKey);

  useEffect(() => {
    if (intent) heading.current?.focus({ preventScroll: true });
  }, [intent, reviewReplacement]);

  function close() {
    if (!submitting.current) onIntentChange(null);
  }

  async function save(operation: DayWorkoutMutationInput["operation"]) {
    if (submitting.current) return;
    submitting.current = true;
    setPending(true);
    onBusyChange(true);
    setError("");
    onMessage("");
    try {
      const result = await mutateDay(date, { expectedRevision: revision, operation });
      onSaved(result);
      onIntentChange(null);
      onMessage(operation.type === "add" ? "Workout added for this date." : operation.type === "replace" ? "Workout changed for this date." : operation.type === "restore" ? "Planned workout restored." : "Added workout removed.");
    } catch (reason) {
      if (reason instanceof RequestError && reason.code === "STALE_DAY") {
        onIntentChange(null);
        try { await onReload(); } catch { /* The required stale message remains actionable without masking it. */ }
        onMessage("This day changed. Review it again before editing.");
      } else {
        setError(reason instanceof Error ? reason.message : "Workout change not saved. Try again.");
      }
    } finally {
      submitting.current = false;
      setPending(false);
      onBusyChange(false);
    }
  }

  function confirmSelection() {
    if (!selected || !intent) return;
    if (intent.type === "replace" && !reviewReplacement) {
      setReviewReplacement(true);
      return;
    }
    if (intent.type === "add") void save({ type: "add", workoutKey: selected.key });
    if (intent.type === "replace") void save({ type: "replace", slotId: intent.block.daySlotId, workoutKey: selected.key });
  }

  const modalTitle = intent?.type === "add" ? "Add workout" : intent?.type === "replace" ? "Change workout" : intent?.type === "restore" ? "Restore planned workout" : "Remove added workout";
  const confirmation = intent?.type === "restore" ? `Restore ${intent.block.dayProvenance.kind === "replacement" ? intent.block.dayProvenance.replacedBlockName : "the planned workout"} for ${dateLabel(date, "short")}?` : intent?.type === "remove_added" ? `Remove ${intent.block.name} from ${dateLabel(date, "short")}?` : null;

  return <>
    {editable && <div className={styles.entry}><button className={styles.addAction} disabled={disabled || pending || choices.length === 0} onClick={() => onIntentChange({ type: "add" })}>Add workout</button></div>}
    {intent && <Modal title={modalTitle} onClose={close} className={styles.sheet} busy={pending} initialFocus={heading} containScroll>
      {(intent.type === "add" || intent.type === "replace") && !(intent.type === "replace" && reviewReplacement) ? <>
        <div className={styles.stepHeading}><h3 ref={heading} tabIndex={-1}>{intent.type === "add" ? "Choose a workout" : `Replace ${intent.block.name}`}</h3></div>
        <div className={styles.body} aria-busy={pending}>
          {error && <div className="notice error" role="alert"><p>{error}</p></div>}
          <p className={styles.support}>Choose from workouts in this program.</p>
          <p className={styles.dateOnly}>This date only. Your program will not change.</p>
          {choices.length ? <ol className={styles.workouts}>{choices.map((entry) => <li key={entry.key}><button className={styles.workout} aria-pressed={selectedKey === entry.key} disabled={pending} onClick={() => setSelectedKey(entry.key)}>
            <span className={styles.workoutTopline}><strong>{entry.name}</strong><span>{kindLabel(entry.kind)}{entry.estimatedMinutes > 0 ? ` · ${entry.estimatedMinutes} min` : ""}</span></span>
            <span className={styles.summary}>{entry.summary}</span>
          </button></li>)}</ol> : <p className={styles.empty}>Every workout in this program is already active on this date.</p>}
        </div>
        <div className={styles.footer}><button className="button primary full" disabled={pending || !selected} onClick={confirmSelection}>{intent.type === "replace" ? "Review change" : pending ? "Saving…" : "Add workout"}</button></div>
      </> : intent.type === "replace" && selected ? <>
        <div className={styles.stepHeading}><button className={styles.back} disabled={pending} onClick={() => setReviewReplacement(false)}>Back</button><h3 ref={heading} tabIndex={-1}>Review change</h3></div>
        <div className={styles.body} aria-busy={pending}>
          {error && <div className="notice error" role="alert"><p>{error}</p></div>}
          <p className={styles.question}>Replace {intent.block.name} with {selected.name} for {dateLabel(date, "short")}?</p>
          <p className={styles.dateOnly}>This date only. Your program will not change.</p>
        </div>
        <div className={styles.footer}><button className="button primary full" disabled={pending} onClick={confirmSelection}>{pending ? "Saving…" : "Change workout"}</button></div>
      </> : confirmation && (intent.type === "restore" || intent.type === "remove_added") ? <>
        <div className={styles.stepHeading}><h3 ref={heading} tabIndex={-1}>Review change</h3></div>
        <div className={styles.body} aria-busy={pending}>{error && <div className="notice error" role="alert"><p>{error}</p></div>}<p className={styles.question}>{confirmation}</p><p className={styles.dateOnly}>This date only. Your program will not change.</p></div>
        <div className={styles.footer}><button className="button primary full" disabled={pending} onClick={() => void save({ type: intent.type, slotId: intent.block.daySlotId })}>{pending ? "Saving…" : modalTitle}</button></div>
      </> : null}
    </Modal>}
  </>;
}

export function dayWorkoutProvenance(block: TrainingBlock): string | null {
  if (block.dayProvenance?.kind === "added") return "Added for this date.";
  if (block.dayProvenance?.kind === "replacement") return `Planned ${block.dayProvenance.replacedBlockName} · changed to ${block.name} for this date.`;
  return null;
}

export function canEditDayWorkout(block: TrainingBlock) {
  return block.status === "not_started"
    && !block.startedAt
    && !block.completedAt
    && block.actual.sets.length === 0
    && block.actual.activities.length === 0
    && !block.note
    && !block.replacement
    && !block.sessionPrescription;
}
