/**
 * A one-time handoff of a response the client already holds to the screen it
 * is about to open, so that screen can render at once instead of reading the
 * same thing again. Finishing a workout returns that day's Today, which Today
 * then shows without a second /api/today request.
 *
 * An entry is short-lived: if the next screen never opens, the data expires
 * rather than appearing later as if it were fresh.
 */
export const PRIMED_RESOURCE_TTL_MS = 10_000;

interface PrimedEntry {
  readonly value: unknown;
  readonly primedAt: number;
}

export interface PrimedResources {
  prime: (url: string, value: unknown) => void;
  /** The primed value for this URL, without using it up. */
  peek: <T>(url: string) => T | undefined;
  consume: (url: string) => void;
}

export function createPrimedResources(now: () => number = Date.now): PrimedResources {
  const entries = new Map<string, PrimedEntry>();
  return {
    prime: (url, value) => { entries.set(url, { value, primedAt: now() }); },
    peek: <T>(url: string): T | undefined => {
      const entry = entries.get(url);
      if (!entry) return undefined;
      if (now() - entry.primedAt > PRIMED_RESOURCE_TTL_MS) {
        entries.delete(url);
        return undefined;
      }
      return entry.value as T;
    },
    consume: (url) => { entries.delete(url); },
  };
}

export const primedResources = createPrimedResources();
