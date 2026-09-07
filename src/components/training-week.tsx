"use client";

import type { BlockOnePlan } from "@/data/block-1";
import { chicagoDate, dateLabel } from "@/lib/client/format";
import { adjacentTrainingWeek, trainingFocus, trainingWeek, weekDays } from "@/lib/client/training-week";

export function TrainingWeek({ date, plan, onChange, disabled }: { date: string; plan: BlockOnePlan; onChange: (date: string) => void; disabled: boolean }) {
  const week = trainingWeek(date, plan.startsOn, plan.totalWeeks);
  const today = chicagoDate();
  const monthDay = (value: string) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${value}T12:00:00Z`));
  return <nav className="training-week" aria-label="Training week">
    <div className="week-controls"><button className="week-arrow" aria-label="Previous week" disabled={disabled || week.index === 0} onClick={() => onChange(adjacentTrainingWeek(date, plan.startsOn, plan.totalWeeks, -1))}>‹</button><p>{monthDay(week.dates[0])}–{monthDay(week.dates[6])}</p><button className="week-arrow" aria-label="Next week" disabled={disabled || week.index === plan.totalWeeks - 1} onClick={() => onChange(adjacentTrainingWeek(date, plan.startsOn, plan.totalWeeks, 1))}>›</button></div>
    <div className="week-days">{week.dates.map((value, index) => {
      const primary = plan.schedule[weekDays[index].toLowerCase()]?.find((block) => block.category === "main");
      const focus = trainingFocus(primary?.name ?? "Training");
      return <button key={value} className="week-day" aria-label={`${dateLabel(value)} · ${focus}`} aria-pressed={date === value} aria-current={value === today ? "date" : undefined} disabled={disabled} onClick={() => onChange(value)}><span className="week-day-name">{weekDays[index].slice(0, 3)}</span><strong>{Number(value.slice(-2))}</strong><span className="week-day-focus">{trainingFocus(primary?.name ?? "Train", true)}</span><span className="week-today">{value === today ? "Today" : "\u00a0"}</span></button>;
    })}</div>
    {date !== today && today >= plan.startsOn && today <= week.end && <button className="text-button back-to-today" onClick={() => onChange(today)} disabled={disabled}>Back to today</button>}
  </nav>;
}
