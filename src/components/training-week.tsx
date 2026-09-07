"use client";

import type { WeekScheduleResponse } from "@/lib/contracts";
import type { ProgramSummary } from "@/lib/contracts";
import { chicagoDate, dateLabel } from "@/lib/client/format";
import { adjacentTrainingWeek, trainingFocus, trainingWeek, weekDays } from "@/lib/client/training-week";
import { request } from "@/lib/client/api";
import { WeekAdjustment } from "@/components/week-adjustment";

export function TrainingWeek({ date, plan, schedule, onChange, disabled, onBusyChange, onScheduleChange }: { date: string; plan: Pick<ProgramSummary, "startsOn" | "totalWeeks">; schedule: WeekScheduleResponse; onChange: (date: string) => void; disabled: boolean; onBusyChange: (busy: boolean) => void; onScheduleChange: () => Promise<void> }) {
  const week = trainingWeek(date, plan.startsOn, plan.totalWeeks);
  const url = `/api/week-adjustments?weekStart=${week.dates[0]}`;
  const today = schedule.today ?? chicagoDate();
  const monthDay = (value: string) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${value}T12:00:00Z`));
  async function refreshSchedule() { return request<WeekScheduleResponse>(url); }
  async function changed() { await onScheduleChange(); }
  return <nav className="training-week" aria-label="Training week">
    <div className="week-controls"><button className="week-arrow" aria-label="Previous week" disabled={disabled || week.index === 0} onClick={() => onChange(adjacentTrainingWeek(date, plan.startsOn, plan.totalWeeks, -1))}>‹</button><p>{monthDay(week.dates[0])}–{monthDay(week.dates[6])}</p><button className="week-arrow" aria-label="Next week" disabled={disabled || week.index === plan.totalWeeks - 1} onClick={() => onChange(adjacentTrainingWeek(date, plan.startsOn, plan.totalWeeks, 1))}>›</button></div>
    <div className="week-days">{week.dates.map((value, index) => {
      const scheduledDay = schedule?.days.find((day) => day.date === value);
      const focus = scheduledDay ? trainingFocus(scheduledDay.focus) : null;
      return <button key={value} className="week-day" aria-label={`${dateLabel(value)}${focus ? ` · ${focus}` : ""}`} aria-pressed={date === value} aria-current={value === today ? "date" : undefined} disabled={disabled} onClick={() => onChange(value)}><span className="week-day-name">{weekDays[index].slice(0, 3)}</span><strong>{Number(value.slice(-2))}</strong><span className="week-day-focus">{scheduledDay ? trainingFocus(scheduledDay.focus, true) : "—"}</span><span className="week-today">{value === today ? "Today" : "\u00a0"}</span></button>;
    })}</div>
    <WeekAdjustment key={schedule.weekStart} schedule={schedule} disabled={disabled} onBusyChange={onBusyChange} onSaved={changed} reloadSchedule={refreshSchedule} />
    {date !== today && today >= plan.startsOn && today <= week.end && <button className="text-button back-to-today" onClick={() => onChange(today)} disabled={disabled}>Back to today</button>}
  </nav>;
}
