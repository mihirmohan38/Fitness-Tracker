export type TimerState = { index: number; phase: "hold" | "prep" | "done"; running: boolean; endsAt: number; remainingMs: number; updatedAt: number; elapsedMs: number; completed: number[]; skipped: number[] };
export const HOLD_MS = 30_000;
export const PREP_MS = 15_000;
export const TOTAL_HOLDS = 16;

export function newTimer(now: number): TimerState { return { index: 0, phase: "hold", running: true, endsAt: now + HOLD_MS, remainingMs: HOLD_MS, updatedAt: now, elapsedMs: 0, completed: [], skipped: [] }; }
// A stored deadline is not evidence that the user kept stretching while away.
export function restoreTimer(state: TimerState, now: number): TimerState {
  return { ...state, running: false, remainingMs: state.phase === "done" ? 0 : state.remainingMs, endsAt: now + state.remainingMs, updatedAt: now };
}
export function snapshotTimer(state: TimerState, now: number): TimerState {
  const current = advanceTimer(state, now);
  if (!current.running) return current;
  return { ...current, remainingMs: Math.max(0, current.endsAt - now), elapsedMs: current.elapsedMs + Math.max(0, now - current.updatedAt), updatedAt: now };
}
export function advanceTimer(state: TimerState, now: number): TimerState {
  if (!state.running || state.phase === "done" || now < state.endsAt) return state;
  const next = { ...state, completed: [...state.completed], skipped: [...state.skipped] };
  while (next.running && now >= next.endsAt) {
    if (next.phase === "hold") {
      if (!next.completed.includes(next.index)) next.completed.push(next.index);
      next.skipped = next.skipped.filter((i) => i !== next.index);
      if (next.index === TOTAL_HOLDS - 1) { next.phase = "done"; next.running = false; next.remainingMs = 0; break; }
      next.phase = "prep"; next.endsAt += PREP_MS;
    } else { next.index += 1; next.phase = "hold"; next.endsAt += HOLD_MS; }
  }
  const observedAt = next.phase === "done" ? next.endsAt : now;
  next.elapsedMs += Math.max(0, observedAt - state.updatedAt); next.updatedAt = observedAt;
  next.remainingMs = Math.max(0, next.endsAt - now);
  return next;
}
export function pauseTimer(state: TimerState, now: number): TimerState { const next = advanceTimer(state, now); if (!next.running) return next; return { ...next, elapsedMs: next.elapsedMs + Math.max(0, now - next.updatedAt), updatedAt: now, remainingMs: Math.max(0, next.endsAt - now), running: false }; }
export function resumeTimer(state: TimerState, now: number): TimerState { if (state.phase === "done") return state; return { ...state, running: true, updatedAt: now, endsAt: now + state.remainingMs }; }
export function skipTimer(state: TimerState, now: number): TimerState {
  const next = pauseTimer(state, now);
  if (next.phase === "done") return next;
  if (next.phase === "hold" && !next.completed.includes(next.index) && !next.skipped.includes(next.index)) next.skipped = [...next.skipped, next.index];
  if (next.index === TOTAL_HOLDS - 1) return { ...next, phase: "done", remainingMs: 0 };
  const reset = next.phase === "hold" ? { ...next, phase: "prep" as const, remainingMs: PREP_MS } : { ...next, index: next.index + 1, phase: "hold" as const, remainingMs: HOLD_MS };
  return state.running ? resumeTimer(reset, now) : reset;
}
export function previousTimer(state: TimerState, now: number): TimerState {
  const next = pauseTimer(state, now);
  const index = next.phase === "prep" ? next.index : Math.max(0, next.index - 1);
  const reset = { ...next, index, phase: "hold" as const, remainingMs: HOLD_MS, completed: next.completed.filter((i) => i !== index), skipped: next.skipped.filter((i) => i !== index) };
  return state.running ? resumeTimer(reset, now) : reset;
}
