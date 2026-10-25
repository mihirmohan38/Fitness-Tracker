"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { WeekAdjustmentInput, WeekAdjustmentResponse, WeekScheduleDay, WeekScheduleResponse } from "@/lib/contracts";
import { request, RequestError } from "@/lib/client/api";
import { dateLabel } from "@/lib/client/format";
import { adjustmentDayName, adjustmentError, bundleNames, secondaryWork, swapReceipt, unavailableCopy } from "@/lib/client/week-adjustment";
import { Modal } from "@/components/ui";

type Props = {
  schedule: WeekScheduleResponse;
  disabled: boolean;
  onBusyChange: (busy: boolean) => void;
  onSaved: (schedule: WeekScheduleResponse) => Promise<void>;
  reloadSchedule: () => Promise<WeekScheduleResponse>;
};

export function WeekAdjustment({ schedule, disabled, onBusyChange, onSaved, reloadSchedule }: Props) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [sourceDate, setSourceDate] = useState<string | null>(null);
  const [targetDate, setTargetDate] = useState<string | null>(null);
  const submitting = useRef(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const source = schedule.days.find((day) => day.date === sourceDate);
  const destination = schedule.days.find((day) => day.date === targetDate);
  const receipt = swapReceipt(schedule);
  useEffect(() => {
    if (!open && !pending && !disabled && message) trigger.current?.focus({ preventScroll: true });
  }, [open, pending, disabled, message]);

  function beginPending() {
    if (submitting.current) return false;
    submitting.current = true;
    setPending(true);
    onBusyChange(true);
    return true;
  }
  function endPending() { submitting.current = false; setPending(false); onBusyChange(false); }
  function close() {
    if (submitting.current) return;
    setOpen(false); setSourceDate(null); setTargetDate(null);
  }
  async function save(input: WeekAdjustmentInput) {
    if (error || !beginPending()) return;
    setMessage("");
    try {
      const result = await request<WeekAdjustmentResponse>("/api/week-adjustments", input);
      setSourceDate(null); setTargetDate(null); setOpen(false);
      await onSaved(result.schedule);
      setMessage(input.action === "undo" ? "Swap undone." : "Week updated.");
    } catch (reason) {
      setError(adjustmentError(reason instanceof RequestError ? reason.status : undefined));
    } finally {
      endPending();
    }
  }
  async function refresh() {
    if (!beginPending()) return;
    try {
      const fresh = await reloadSchedule();
      setSourceDate(null); setTargetDate(null);
      await onSaved(fresh);
      setError("");
    } catch {
      setError("Could not reload this week. Try Reload week again.");
    } finally { endPending(); }
  }
  const errorNotice = error ? <div className="notice error" role="alert"><p>{error}</p><button className="text-button" disabled={pending} onClick={refresh}>Reload week</button></div> : null;

  return <>
    <div className="week-adjustment-tools">
      <button ref={trigger} className="text-button adjust-week-trigger" disabled={disabled || pending} onClick={() => { setSourceDate(null); setTargetDate(null); setMessage(""); setOpen(true); }}>Adjust week</button>
      {receipt && <div className="week-swap-receipt"><p>{receipt}</p><button className="text-button" disabled={disabled || pending || !!error || !schedule.undo?.canUndo} aria-describedby={!schedule.undo?.canUndo ? "undo-unavailable" : undefined} onClick={() => save({ action: "undo", weekStart: schedule.weekStart, expectedRevision: schedule.revision })}>{pending && !open ? "Saving…" : "Undo"}</button></div>}
    </div>
    {receipt && !schedule.undo?.canUndo && <p id="undo-unavailable" className="week-adjustment-note">{schedule.undo?.unavailableReason === "day_edited" ? "Undo unavailable: restore the one-day workout edit first." : "Undo unavailable: training started or a date has passed."}</p>}
    <p className={pending || receipt || !message ? "sr-only" : "week-adjustment-note"} role="status">{pending ? "Saving…" : message}</p>
    {!open && errorNotice}
    {open && <AdjustmentSheet schedule={schedule} source={source} destination={destination} pending={pending} blocked={!!error} errorNotice={errorNotice} onClose={close} onBack={() => { if (targetDate) setTargetDate(null); else setSourceDate(null); }} onChoose={(day) => { if (sourceDate) setTargetDate(day.date); else setSourceDate(day.date); }} onConfirm={() => { if (source && destination) save({ action: "swap", weekStart: schedule.weekStart, fromDate: source.date, toDate: destination.date, expectedRevision: schedule.revision }); }} />}
  </>;
}

function AdjustmentSheet({ schedule, source, destination, pending, blocked, errorNotice, onClose, onBack, onChoose, onConfirm }: {
  schedule: WeekScheduleResponse;
  source?: WeekScheduleDay;
  destination?: WeekScheduleDay;
  pending: boolean;
  blocked: boolean;
  errorNotice: ReactNode;
  onClose: () => void;
  onBack: () => void;
  onChoose: (day: WeekScheduleDay) => void;
  onConfirm: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const step = destination ? "review" : source ? "target" : "source";
  useEffect(() => { heading.current?.focus({ preventScroll: true }); body.current?.scrollTo({ top: 0 }); }, [step]);
  const includesWednesday = source?.dayName === "Wednesday" || destination?.dayName === "Wednesday";
  const includesLower = [source, destination].some((day) => day?.movableBundle?.mainBlockKey.startsWith("lower_"));
  return <Modal title="Adjust week" onClose={onClose} className="week-adjustment-sheet" busy={pending} initialFocus={heading} containScroll>
    <div className="adjustment-step-heading">{source && <button className="text-button" disabled={pending} onClick={onBack}>Back</button>}<h3 ref={heading} tabIndex={-1}>{step === "review" ? "Review swap" : step === "target" ? "Swap with which day?" : "Choose a day to move"}</h3></div>
    <div ref={body} className="adjustment-body" aria-busy={pending}>
      {errorNotice}
      {source && destination ? <>
        <SwapPreview day={source} incoming={destination} />
        <SwapPreview day={destination} incoming={source} />
        <div className="adjustment-reminders"><p>Flexibility stays on both days.</p>{includesWednesday && <p>Your knee check-in from Tuesday stays Wednesday.</p>}{includesLower && <p>The Lower A/B variant is fixed when this swap is saved.</p>}</div>
      </> : <>
        <p className="adjustment-help">{source ? `Moving: ${dateLabel(source.date, "short")} · ${source.movableBundle?.name}` : "Only future, unstarted work can be swapped."}</p>
        {schedule.days.filter((day) => day.canSwap).length < 2 && <p className="notice">No two future, unstarted days are available to swap this week.</p>}
        <ol className="adjustment-days">{schedule.days.map((day) => {
          const reason = unavailableCopy(day, source?.date);
          const secondary = secondaryWork(day);
          return <li key={day.date}><button className="adjustment-day" aria-label={adjustmentDayName(day)} aria-describedby={reason ? `reason-${day.date}` : undefined} aria-pressed={day.date === source?.date} disabled={pending || blocked || !day.canSwap || !!reason} onClick={() => onChoose(day)}>
            <span className="adjustment-day-main"><strong>{dateLabel(day.date, "short")} · {day.movableBundle?.name ?? day.focus}</strong>{!reason && <span aria-hidden="true">›</span>}</span>
            {secondary && <span className="adjustment-day-secondary">{secondary}</span>}
            {reason && <span id={`reason-${day.date}`} className="adjustment-day-reason">{reason}</span>}
          </button></li>;
        })}</ol>
        <p className="adjustment-help">Daily flexibility stays on its date.</p>
      </>}
    </div>
    {source && destination && <div className="adjustment-footer"><button className="button primary full" disabled={pending || blocked} onClick={onConfirm}>{pending ? "Saving…" : "Confirm swap"}</button></div>}
  </Modal>;
}

function SwapPreview({ day, incoming }: { day: WeekScheduleDay; incoming: WeekScheduleDay }) {
  return <section className="swap-preview" role="group" aria-label={dateLabel(day.date)}>
    <h3>{dateLabel(day.date, "short")}</h3>
    <dl><div><dt>Before</dt><dd>{bundleNames(day).join(" + ")}</dd></div><div><dt>After</dt><dd>{bundleNames(incoming).join(" + ")}</dd></div></dl>
  </section>;
}
