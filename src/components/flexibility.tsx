"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import type { JsonValue, TrainingBlock } from "@/lib/contracts";
import { request, useNow, useResource } from "@/lib/client/api";
import { clock } from "@/lib/client/format";
import { advanceTimer, newTimer, pauseTimer, previousTimer, resumeTimer, skipTimer, type TimerState } from "@/lib/client/flex-timer";
import { ErrorNotice, Icon, Loading, Modal } from "@/components/ui";

type Hold = { key: string; name: string; side: string | null };
export function Flexibility({ id, autoResume = false }: { id: string; autoResume?: boolean }) { const { data, error, reload } = useResource<{ block: TrainingBlock; date: string }>(`/api/blocks/${encodeURIComponent(id)}`); if (error) return <main className="app-shell"><Link className="text-button" href="/">Back to Today</Link><ErrorNotice message={error} retry={reload} /></main>; if (!data) return <main className="app-shell"><Loading label="Opening flexibility…" /></main>; return <FlexibilityPlayer key={id} block={data.block} date={data.date} autoResume={autoResume} />; }

function FlexibilityPlayer({ block, date, autoResume }: { block: TrainingBlock; date: string; autoResume: boolean }) {
  const activity = block.prescription.activities[0];
  const actual = block.actual.activities.find((entry) => entry.activityKey === activity.key);
  const holds = activity.details?.holds as unknown as Hold[];
  const [timer, setTimer] = useState<TimerState>(() => { const saved = actual?.details.timer as unknown as TimerState | undefined; if (saved && typeof saved.endsAt === "number") { const restored = advanceTimer(saved, Date.now()); return autoResume && !restored.running && restored.phase !== "done" ? resumeTimer(restored, Date.now()) : restored; } return newTimer(Date.now()); });
  const [error, setError] = useState("");
  const [endReview, setEndReview] = useState(false);
  const [note, setNote] = useState(String(actual?.details.note ?? ""));
  const [busy, setBusy] = useState(false);
  const [savedFinished, setSavedFinished] = useState(["complete", "partial"].includes(block.status));
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const lastSaved = useRef<TimerState | null>(null);
  const finishing = useRef(false);
  const latest = useRef(timer);
  const now = useNow();
  const router = useRouter();
  useEffect(() => { if (autoResume) window.history.replaceState(window.history.state, "", window.location.pathname); }, [autoResume]);
  const current = holds[timer.index % holds.length];
  const next = timer.index < 15 ? holds[(timer.index + 1) % holds.length] : null;
  const remaining = timer.running ? Math.max(0, timer.endsAt - now) : timer.remainingMs;
  const persist = useCallback((state: TimerState, finish = false) => {
    const finalStatus = state.completed.length === 16 && state.skipped.length === 0 ? "complete" : "partial";
    const elapsed = state.elapsedMs + (state.running ? Math.max(0, Date.now() - state.updatedAt) : 0);
    const work = async () => {
      await request("/api/activities", { blockId: block.id, activityKey: activity.key, status: finish ? finalStatus : "in_progress", durationSeconds: Math.round(elapsed / 1000), completed: finish, details: { timer: state as unknown as JsonValue, completedHolds: state.completed.length, skippedHolds: state.skipped.length, totalHolds: 16, note } });
      if (finish) { await request(`/api/blocks/${encodeURIComponent(block.id)}`, { action: finalStatus, note }); setSavedFinished(true); }
      setError("");
    };
    const pending = queue.current.catch(() => undefined).then(work);
    queue.current = pending;
    pending.catch((reason: Error) => { setError(`Progress not saved. ${reason.message}`); if (finish) { finishing.current = false; setBusy(false); } });
    return pending;
  }, [activity.key, block.id, note]);
  useEffect(() => {
    latest.current = timer;
    if (savedFinished || lastSaved.current === timer) return;
    lastSaved.current = timer;
    if (timer.phase === "done") { if (finishing.current) return; finishing.current = true; persist(timer, true); }
    else persist(timer);
  }, [timer, persist, savedFinished]);
  useEffect(() => { if (!timer.running) return; const tick = window.setInterval(() => { const nextState = advanceTimer(latest.current, Date.now()); if (nextState !== latest.current) { latest.current = nextState; setTimer(nextState); } }, 100); return () => window.clearInterval(tick); }, [timer.running]);
  function change(action: (state: TimerState, time: number) => TimerState) { setTimer((state) => action(state, Date.now())); }
  function requestEnd() { change(pauseTimer); setEndReview(true); }
  async function leavePaused() { const paused = pauseTimer(timer, Date.now()); setTimer(paused); setBusy(true); try { await persist(paused); router.push(`/?date=${date}`); } catch { setBusy(false); } }
  async function finishEarly() { if (finishing.current) return; finishing.current = true; setBusy(true); const stopped = pauseTimer(timer, Date.now()); setTimer(stopped); try { await persist(stopped, true); router.push(`/?date=${date}`); } catch { /* Error is shown beside retry. */ } }
  if (!holds?.length) return <main className="app-shell"><ErrorNotice message="The flexibility sequence is missing from this program." /></main>;
  return <main className={`timer-screen${timer.phase === "prep" ? " prep" : ""}`}>
    <header className="workout-header"><button className="back-link" onClick={leavePaused} aria-label="Pause and return to Today"><Icon name="back" /></button><div className="workout-title"><h1>Flexibility</h1><p>{timer.phase === "done" || savedFinished ? `${timer.completed.length} of 16 holds recorded` : `Hold ${timer.index + 1} of 16 · Round ${Math.floor(timer.index / 8) + 1} of 2`}</p></div><span className="data small">{clock((timer.elapsedMs + (timer.running ? now - timer.updatedAt : 0)) / 1000)}</span></header>
    <div className="hold-progress" aria-label={`${timer.completed.length} of 16 holds complete`}>{Array.from({ length: 16 }, (_, index) => <span key={index} className={timer.completed.includes(index) ? "done" : timer.skipped.includes(index) ? "skipped" : timer.index === index ? "current" : ""} />)}</div>
    <div className="timer-context"><span>{timer.completed.length} complete{timer.skipped.length ? ` · ${timer.skipped.length} skipped` : ""}</span><span>30 sec hold / 15 sec prep</span></div>
    {error && <ErrorNotice message={error} retry={() => persist(timer, timer.phase === "done").then(() => undefined)} />}
    {timer.phase === "done" || savedFinished ? <><section className="hold-stage"><p className="phase-label" role="status">{timer.completed.length === 16 && !timer.skipped.length ? "Routine complete" : "Partial routine"}</p><h2 className="hold-name">{timer.completed.length} of 16 holds</h2><p className="muted" style={{ marginTop: 16 }}>{timer.skipped.length ? `${timer.skipped.length} skipped. ` : ""}{savedFinished ? "Your routine is recorded." : "Saving your routine…"}</p></section><Link href={`/?date=${date}`} className="button primary full">Back to Today</Link></> : <>
      <section className="hold-stage" aria-label="Current hold"><p className="phase-label" role="status">{!timer.running ? `Paused · ${timer.phase === "prep" ? "Rest and prepare" : "Hold"}` : timer.phase === "prep" ? "Rest and prepare" : "Hold"}</p><h2 className="hold-name">{timer.phase === "prep" && next ? next.name : current.name}</h2>{(timer.phase === "prep" ? next?.side : current.side) && <p className="hold-side">{(timer.phase === "prep" ? next?.side : current.side) === "left" ? "Left side" : "Right side"}</p>}<div className="hold-clock" role="timer" aria-label={`${Math.ceil(remaining / 1000)} seconds remaining`}>{clock(remaining / 1000)}</div><p className="hold-next">{timer.phase === "prep" ? "The next hold starts automatically." : next ? `Next: ${next.name}${next.side ? ` · ${next.side}` : ""}` : "Final hold of round 2"}</p></section>
      <div className="timer-controls"><button className="button secondary" onClick={() => change(previousTimer)} disabled={timer.index === 0 && timer.phase === "hold"}>Previous</button><button className="button primary" onClick={() => change(timer.running ? pauseTimer : resumeTimer)}>{timer.running ? "Pause" : "Resume"}</button><button className="button secondary" onClick={() => change(skipTimer)}>Skip</button></div>
      <div className="timer-bottom"><button className="text-button" onClick={requestEnd}>End early</button><span className="small muted">About 12 min total</span></div>
    </>}
    <details className="notes"><summary>Discomfort or note (optional)</summary><label><span>Routine note</span><textarea value={note} onChange={(event) => setNote(event.target.value)} onBlur={() => persist(timer, savedFinished || timer.phase === "done")} /></label></details>
    {endReview && <Modal title="End flexibility early?" onClose={() => setEndReview(false)}><p>{timer.completed.length} of 16 holds complete. Ending now records a partial routine.</p><label style={{ marginTop: 16 }}><span>Discomfort or note (optional)</span><textarea value={note} onChange={(event) => setNote(event.target.value)} /></label>{error && <ErrorNotice message={error} />}<div className="dialog-actions"><button className="button primary" disabled={busy} onClick={() => { setEndReview(false); change(resumeTimer); }}>Resume routine</button><button className="button secondary" disabled={busy} onClick={finishEarly}>{busy ? "Saving…" : "Finish as partial"}</button></div></Modal>}
  </main>;
}
