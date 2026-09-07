"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ApiError, JsonValue, TrainingBlock } from "@/lib/contracts";
import { request, useNow, useResource } from "@/lib/client/api";
import { clock } from "@/lib/client/format";
import { advanceTimer, newTimer, pauseTimer, previousTimer, restoreTimer, resumeTimer, skipTimer, snapshotTimer, type TimerState } from "@/lib/client/flex-timer";
import { ErrorNotice, Icon, Loading, Modal } from "@/components/ui";
import styles from "@/components/training-instrument.module.css";

type Hold = { key: string; name: string; side: string | null };
export function Flexibility({ id, startNew = false }: { id: string; startNew?: boolean }) { const { data, error, reload } = useResource<{ block: TrainingBlock; date: string }>(`/api/blocks/${encodeURIComponent(id)}`); if (error) return <main className="app-shell"><Link className="text-button" href="/">Back to Today</Link><ErrorNotice message={error} retry={reload} /></main>; if (!data) return <main className="app-shell"><Loading label="Opening flexibility…" /></main>; return <FlexibilityPlayer key={id} block={data.block} date={data.date} startNew={startNew} />; }

function FlexibilityPlayer({ block, date, startNew }: { block: TrainingBlock; date: string; startNew: boolean }) {
  const activity = block.prescription.activities[0];
  const actual = block.actual.activities.find((entry) => entry.activityKey === activity.key);
  const holds = activity.details?.holds as unknown as Hold[];
  const [timer, setTimer] = useState<TimerState>(() => {
    const time = Date.now();
    const saved = actual?.details.timer as unknown as TimerState | undefined;
    if (saved && typeof saved.endsAt === "number") return restoreTimer(saved, time);
    const fresh = newTimer(time);
    return !actual && (startNew || block.status === "not_started") ? fresh : restoreTimer(fresh, time);
  });
  const [error, setError] = useState("");
  const [endReview, setEndReview] = useState(false);
  const [note, setNote] = useState(String(actual?.details.note ?? ""));
  const [busy, setBusy] = useState(false);
  const [savedFinished, setSavedFinished] = useState(["complete", "partial"].includes(block.status));
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const lastSave = useRef<{ key: string; pending: Promise<unknown> } | null>(null);
  const finishing = useRef(false);
  const finished = useRef(savedFinished);
  const mounted = useRef(true);
  const latest = useRef(timer);
  const latestNote = useRef(note);
  const now = useNow();
  const router = useRouter();
  useEffect(() => { if (startNew) window.history.replaceState(window.history.state, "", window.location.pathname); }, [startNew]);
  const current = holds[timer.index % holds.length];
  const next = timer.index < 15 ? holds[(timer.index + 1) % holds.length] : null;
  const remaining = timer.running ? Math.max(0, timer.endsAt - now) : timer.remainingMs;
  const persist = useCallback((state: TimerState, finish = false) => {
    const snapshot = snapshotTimer(state, Date.now());
    const savedNote = latestNote.current;
    const key = JSON.stringify([snapshot, savedNote, finish]);
    if (lastSave.current?.key === key) return lastSave.current.pending;
    const finalStatus = state.completed.length === 16 && state.skipped.length === 0 ? "complete" : "partial";
    const work = async () => {
      const response = await fetch("/api/activities", { method: "POST", headers: { "Content-Type": "application/json" }, keepalive: true, body: JSON.stringify({ blockId: block.id, activityKey: activity.key, status: finish ? finalStatus : "in_progress", durationSeconds: Math.round(snapshot.elapsedMs / 1000), completed: finish, details: { timer: snapshot as unknown as JsonValue, completedHolds: snapshot.completed.length, skippedHolds: snapshot.skipped.length, totalHolds: 16, note: savedNote } }) });
      if (!response.ok) { const failure = await response.json() as ApiError; throw new Error(failure.error?.message || "Could not save flexibility."); }
      if (finish) { await request(`/api/blocks/${encodeURIComponent(block.id)}`, { action: finalStatus, note: savedNote }); finished.current = true; if (mounted.current) setSavedFinished(true); }
      if (mounted.current) setError("");
    };
    const pending = queue.current.catch(() => undefined).then(work);
    queue.current = pending;
    lastSave.current = { key, pending };
    pending.catch((reason: Error) => { if (lastSave.current?.pending === pending) lastSave.current = null; if (mounted.current) setError(`Progress not saved. ${reason.message}`); if (finish) { finishing.current = false; if (mounted.current) setBusy(false); } });
    return pending;
  }, [activity.key, block.id]);
  const pauseAndPersist = useCallback((render = true, time = Date.now()) => {
    if (finished.current || finishing.current) return queue.current;
    const paused = pauseTimer(latest.current, time);
    latest.current = paused;
    if (render && mounted.current) setTimer(paused);
    if (paused.phase === "done") { finishing.current = true; return persist(paused, true); }
    return persist(paused);
  }, [persist]);
  useEffect(() => {
    if (savedFinished || finishing.current) return;
    if (timer.phase === "done") { finishing.current = true; persist(timer, true); }
    else persist(timer);
  }, [timer, persist, savedFinished]);
  useEffect(() => {
    mounted.current = true;
    const pause = () => { void pauseAndPersist().catch(() => undefined); };
    const visibility = () => { if (document.visibilityState === "hidden") pause(); };
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("pagehide", pause);
    window.addEventListener("popstate", pause);
    visibility();
    const tick = window.setInterval(() => {
      if (document.visibilityState === "hidden") { if (latest.current.running) pause(); return; }
      const nextState = advanceTimer(latest.current, Date.now());
      if (nextState !== latest.current) { latest.current = nextState; setTimer(nextState); }
    }, 100);
    return () => {
      mounted.current = false;
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("pagehide", pause);
      window.removeEventListener("popstate", pause);
      window.clearInterval(tick);
      const leftAt = Date.now();
      // Ignore React's immediate development-only setup/cleanup rehearsal.
      queueMicrotask(() => { if (!mounted.current) void pauseAndPersist(false, leftAt).catch(() => undefined); });
    };
  }, [pauseAndPersist]);
  function change(action: (state: TimerState, time: number) => TimerState) { const state = action(latest.current, Date.now()); latest.current = state; setTimer(state); }
  function pause() { void pauseAndPersist().catch(() => undefined); }
  function requestEnd() { pause(); setEndReview(true); }
  function changeNote(value: string) { latestNote.current = value; setNote(value); }
  async function leavePaused() { if (busy) return; setBusy(true); try { await pauseAndPersist(); router.push(`/?date=${date}`); } catch { setBusy(false); } }
  async function finishEarly() { if (finishing.current) return; const stopped = pauseTimer(latest.current, Date.now()); latest.current = stopped; setTimer(stopped); finishing.current = true; setBusy(true); try { await persist(stopped, true); router.push(`/?date=${date}`); } catch { /* Error is shown beside retry. */ } }
  if (!holds?.length) return <main className="app-shell"><ErrorNotice message="The flexibility sequence is missing from this program." /></main>;
  return <main className={`${styles.timerScreen} timer-screen${timer.phase === "prep" ? " prep" : ""}`}>
    <header className="workout-header"><button className="back-link" onClick={leavePaused} disabled={busy} aria-label="Pause and return to Today"><Icon name="back" /></button><div className="workout-title"><h1>Flexibility</h1><p>{timer.phase === "done" || savedFinished ? `${timer.completed.length} of 16 holds recorded` : `Hold ${timer.index + 1} of 16 · Round ${Math.floor(timer.index / 8) + 1} of 2`}</p></div><span className="data small">{clock((timer.elapsedMs + (timer.running ? now - timer.updatedAt : 0)) / 1000)}</span></header>
    <div className="hold-progress" aria-label={`${timer.completed.length} of 16 holds complete`}>{Array.from({ length: 16 }, (_, index) => <span key={index} className={timer.completed.includes(index) ? "done" : timer.skipped.includes(index) ? "skipped" : timer.index === index ? "current" : ""} />)}</div>
    <div className="timer-context"><span>{timer.completed.length} complete{timer.skipped.length ? ` · ${timer.skipped.length} skipped` : ""}</span><span>30 sec hold / 15 sec prep</span></div>
    {error && <ErrorNotice message={error} retry={() => persist(timer, timer.phase === "done").then(() => undefined)} />}
    {timer.phase === "done" || savedFinished ? <><section className="hold-stage"><p className="phase-label" role="status">{timer.completed.length === 16 && !timer.skipped.length ? "Routine complete" : "Partial routine"}</p><h2 className="hold-name">{timer.completed.length} of 16 holds</h2><p className="muted" style={{ marginTop: 16 }}>{timer.skipped.length ? `${timer.skipped.length} skipped. ` : ""}{savedFinished ? "Your routine is recorded." : "Saving your routine…"}</p></section><Link href={`/?date=${date}`} className="button primary full">Back to Today</Link></> : <>
      <section className="hold-stage" aria-label="Current hold"><p className="phase-label" role="status">{!timer.running ? `Paused · ${timer.phase === "prep" ? "Rest and prepare" : "Hold"}` : timer.phase === "prep" ? "Rest and prepare" : "Hold"}</p><h2 className="hold-name">{timer.phase === "prep" && next ? next.name : current.name}</h2>{(timer.phase === "prep" ? next?.side : current.side) && <p className="hold-side">{(timer.phase === "prep" ? next?.side : current.side) === "left" ? "Left side" : "Right side"}</p>}<div className="hold-clock" role="timer" aria-label={`${Math.ceil(remaining / 1000)} seconds remaining`}>{clock(remaining / 1000)}</div><p className="hold-next">{timer.phase === "prep" ? "The next hold starts automatically." : next ? `Next: ${next.name}${next.side ? ` · ${next.side}` : ""}` : "Final hold of round 2"}</p></section>
      <div className="timer-controls"><button className="button secondary" onClick={() => change(previousTimer)} disabled={timer.index === 0 && timer.phase === "hold"}>Previous</button><button className="button primary" onClick={() => timer.running ? pause() : change(resumeTimer)}>{timer.running ? "Pause" : "Resume"}</button><button className="button secondary" onClick={() => change(skipTimer)}>Skip</button></div>
      <div className="timer-bottom"><button className="text-button" onClick={requestEnd}>End early</button><span className="small muted">About 12 min total</span></div>
    </>}
    <details className="notes"><summary>Discomfort or note (optional)</summary><label><span>Routine note</span><textarea value={note} maxLength={2000} onChange={(event) => changeNote(event.target.value)} onBlur={() => persist(latest.current, savedFinished || latest.current.phase === "done")} /></label></details>
    {endReview && <Modal title="End flexibility early?" onClose={() => setEndReview(false)}><p>{timer.completed.length} of 16 holds complete. Ending now records a partial routine.</p><label style={{ marginTop: 16 }}><span>Discomfort or note (optional)</span><textarea value={note} maxLength={2000} onChange={(event) => changeNote(event.target.value)} /></label>{error && <ErrorNotice message={error} />}<div className="dialog-actions"><button className="button primary" disabled={busy} onClick={() => { setEndReview(false); change(resumeTimer); }}>Resume routine</button><button className="button secondary" disabled={busy} onClick={finishEarly}>{busy ? "Saving…" : "Finish as partial"}</button></div></Modal>}
  </main>;
}
