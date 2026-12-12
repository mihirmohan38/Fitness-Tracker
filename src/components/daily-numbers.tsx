"use client";

import { useRef, useState, type FormEvent } from "react";

import type { DailyNumbersDay, DailyNumbersResponse, StepsRecord } from "@/lib/daily-numbers";
import { dailyNumbersResourceUrl, request, useResource } from "@/lib/client/api";
import { dailyLine, dailyTable, hasDailyNumbers, parseStepsInput, shortDayLabel } from "@/lib/client/daily-numbers";
import { dateLabel } from "@/lib/client/format";
import { Modal } from "@/components/ui";
import styles from "./daily-numbers.module.css";

export interface DailyNumbersResource {
  data: DailyNumbersResponse | null;
  setData: (data: DailyNumbersResponse) => void;
  error: string;
}

/**
 * Today's one quiet line of daily numbers. A separate request from /api/today,
 * so Today's own read is unchanged; if it fails, nothing is shown. Today makes
 * the request itself, so it starts with the day's read instead of after it.
 */
export function DailyNumbersLine({ date, resource }: { date: string; resource: DailyNumbersResource }) {
  const { data, setData, error } = resource;
  const [editing, setEditing] = useState(false);
  const day = data && data.from === date ? data.days[0] : null;
  if (error || !data || !day || !hasDailyNumbers(day, data.targets)) return null;
  const line = dailyLine(day, data.targets);
  const saved = (record: StepsRecord) => setData({ ...data, days: [{ ...day, steps: record.steps, stepsSource: record.source }] });
  return <>
    <button type="button" className={styles.line} onClick={() => setEditing(true)}>{line}<span className="sr-only">. Enter steps</span></button>
    {editing && <StepsDialog date={date} day={day} onClose={() => setEditing(false)} onSaved={(record) => { saved(record); setEditing(false); }} />}
  </>;
}

function StepsDialog({ date, day, onClose, onSaved }: { date: string; day: DailyNumbersDay; onClose: () => void; onSaved: (record: StepsRecord) => void }) {
  const [value, setValue] = useState(day.steps === null ? "" : String(day.steps));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const input = useRef<HTMLInputElement>(null);
  async function save(event: FormEvent) {
    event.preventDefault();
    const parsed = parseStepsInput(value);
    if ("error" in parsed) { setMessage(parsed.error); return; }
    setBusy(true); setMessage("");
    try { onSaved(await request<StepsRecord>("/api/daily/steps", { date, steps: parsed.steps })); }
    catch (reason) { setMessage(`Not saved. ${(reason as Error).message}`); setBusy(false); }
  }
  // Only spans and divs inside: Today's title area styles every paragraph as a heading line.
  return <Modal title="Steps" onClose={onClose} busy={busy} initialFocus={input}>
    <form onSubmit={save} noValidate>
      <label className={styles.field}><span>Steps on {dateLabel(date, "short")}</span><input ref={input} name="steps" inputMode="numeric" autoComplete="off" value={value} onChange={(event) => setValue(event.target.value)} disabled={busy} aria-invalid={Boolean(message) || undefined} aria-describedby={message ? "steps-message" : undefined} /></label>
      {message && <div id="steps-message" className={styles.message} role="alert">{message}</div>}
      <div className="dialog-actions"><button type="submit" className="button primary full" disabled={busy}>{busy ? "Saving…" : "Save"}</button></div>
    </form>
  </Modal>;
}

/** The weekly Review's compact table. Shown only when the range has a target or a value; a failed request shows nothing. */
export function DailyNumbersTable({ from, to }: { from: string; to: string }) {
  const { data, error } = useResource<DailyNumbersResponse>(dailyNumbersResourceUrl(from, to));
  const table = !error && data && data.from === from && data.to === to ? dailyTable(data) : null;
  if (!table) return null;
  return <section className={styles.review} aria-labelledby="daily-numbers-title">
    <h2 id="daily-numbers-title" className={styles.reviewTitle}>Daily numbers</h2>
    <table className={styles.table}>
      <caption className={styles.caption}>Protein, carbs and fat in grams. A dash means nothing was recorded.</caption>
      <thead><tr><th scope="col">Day</th><th scope="col">Steps</th><th scope="col">kcal</th><th scope="col">Protein</th><th scope="col">Carbs</th><th scope="col">Fat</th></tr></thead>
      <tbody>{table.rows.map((row) => <tr key={row.date}><th scope="row">{shortDayLabel(row.date)}</th><td>{row.steps}</td><td>{row.calories}</td><td>{row.protein}</td><td>{row.carbs}</td><td>{row.fat}</td></tr>)}</tbody>
      <tfoot><tr><th scope="row">Target</th><td>{table.targets.steps}</td><td>{table.targets.calories}</td><td>{table.targets.protein}</td><td>{table.targets.carbs}</td><td>{table.targets.fat}</td></tr></tfoot>
    </table>
  </section>;
}
