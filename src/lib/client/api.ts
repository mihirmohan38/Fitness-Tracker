"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ApiError } from "@/lib/contracts";
import { primedResources } from "@/lib/client/primed-resources";

export class RequestError extends Error {
  constructor(message: string, public status: number, public code?: string) {
    super(message);
    this.name = "RequestError";
  }
}

function apiErrorDetails(value: unknown): ApiError["error"] | null {
  if (!value || typeof value !== "object" || !("error" in value)) return null;
  const error = (value as { error?: unknown }).error;
  if (!error || typeof error !== "object") return null;
  const message = (error as { message?: unknown }).message;
  const code = (error as { code?: unknown }).code;
  if (typeof message !== "string") return null;
  return { message, code: typeof code === "string" ? code : "REQUEST_FAILED" };
}

function fallbackRequestMessage(status: number) {
  if (status === 408 || status === 504) return "The server timed out. Try again.";
  if (status === 502 || status === 503) return "The service is temporarily unavailable. Try again.";
  if (status >= 500) return "The server could not complete the request. Try again.";
  if (status === 404) return "The requested resource was not found.";
  return "Could not complete this request. Check the details and try again.";
}

async function responseBody(response: Response): Promise<{ value: unknown; empty: boolean; validJson: boolean }> {
  const text = await response.text();
  if (!text.trim()) return { value: undefined, empty: true, validJson: false };
  try {
    return { value: JSON.parse(text) as unknown, empty: false, validJson: true };
  } catch {
    return { value: undefined, empty: false, validJson: false };
  }
}

export async function request<T>(url: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, { method: body === undefined ? "GET" : "POST", headers: body === undefined ? undefined : { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body), cache: "no-store", signal });
  const decoded = await responseBody(response);
  if (!response.ok) {
    const details = decoded.validJson ? apiErrorDetails(decoded.value) : null;
    if (response.status === 401 && details?.code === "UNAUTHENTICATED" && typeof window !== "undefined") {
      // The session ended. Return to sign-in and come back to this screen afterwards.
      const next = `${window.location.pathname}${window.location.search}`;
      window.location.assign(next === "/" ? "/login" : `/login?next=${encodeURIComponent(next)}`);
    }
    throw new RequestError(details?.message ?? fallbackRequestMessage(response.status), response.status, details?.code);
  }
  if (response.status === 204) return undefined as T;
  if (!decoded.validJson) {
    throw new RequestError(
      decoded.empty ? "The server returned an empty response. Try again." : "The server returned an invalid response. Try again.",
      502,
      "INVALID_RESPONSE",
    );
  }
  return decoded.value as T;
}

export interface LatestRequestTicket {
  isCurrent: () => boolean;
  cancel: () => void;
}

export function createLatestRequestCoordinator() {
  let generation = 0;

  return {
    begin(): LatestRequestTicket {
      const requestGeneration = ++generation;

      return {
        isCurrent: () => generation === requestGeneration,
        cancel: () => {
          if (generation === requestGeneration) {
            generation += 1;
          }
        },
      };
    },
  };
}

export async function settleLatestRequest<T>(
  pending: Promise<T>,
  ticket: LatestRequestTicket,
  onData: (data: T) => void,
  onError: (message: string, code?: string) => void,
) {
  try {
    const result = await pending;
    if (ticket.isCurrent()) onData(result);
  } catch (reason) {
    if (!ticket.isCurrent() || (reason instanceof Error && reason.name === "AbortError")) return;
    onError(reason instanceof Error ? reason.message : "Could not complete this request. Try again.", reason instanceof RequestError ? reason.code : undefined);
  }
}

/** The Today read for one day. A mutation that returns that day primes it under this URL. */
export function todayResourceUrl(date: string): string {
  return `/api/today?date=${date}`;
}

export function dailyNumbersResourceUrl(from: string, to: string = from): string {
  return `/api/daily?from=${from}&to=${to}`;
}

/**
 * Reads `url` when it changes or on reload(). A response primed for `url` just
 * before this screen opened (see primed-resources) is shown instead of the
 * first read; reload() always reads.
 */
export function useResource<T>(url: string) {
  const [data, setData] = useState<T | null>(() => primedResources.peek<T>(url) ?? null);
  const [error, setError] = useState("");
  const [errorCode, setErrorCode] = useState<string | undefined>(undefined);
  const [revision, setRevision] = useState(0);
  const coordinator = useRef(createLatestRequestCoordinator());
  const primedUrl = useRef<string | null>(data === null ? null : url);
  const reload = useCallback(() => {
    setError("");
    setErrorCode(undefined);
    setRevision((n) => n + 1);
  }, []);
  useEffect(() => {
    // The primed value stands in for the first read of its own URL only. The
    // ref is kept while that holds, so a development double effect skips too.
    if (primedUrl.current !== url || revision > 0) primedUrl.current = null;
    if (primedUrl.current === url) {
      primedResources.consume(url);
      return;
    }
    const ticket = coordinator.current.begin();
    void settleLatestRequest(
      request<T>(url),
      ticket,
      (result) => { setData(result); setError(""); setErrorCode(undefined); },
      (message, code) => { setError(message); setErrorCode(code); },
    );
    return ticket.cancel;
  }, [url, revision]);
  return { data, setData, error, errorCode, reload };
}

export function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const tick = window.setInterval(() => setNow(Date.now()), 250); return () => window.clearInterval(tick); }, []);
  return now;
}

export async function downloadJson(url: string, filename: string) {
  const data = await request<unknown>(url);
  const objectUrl = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = objectUrl; link.download = filename;
  document.body.appendChild(link); link.click(); link.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}
