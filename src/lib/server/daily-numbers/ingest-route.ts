/**
 * POST /api/ingest/steps, for the iPhone Shortcuts automation. Authorized by
 * an ingest token (`Authorization: Bearer tl_ingest_…`), not a session
 * cookie. The token grants exactly one operation: recording that profile's
 * steps for a day, with source "automation". The route file only delegates
 * here, so the gates below are tested without Next.js.
 */
import { NextResponse } from "next/server";

import type { StepsRecord } from "@/lib/daily-numbers";

import { apiError } from "../api";
import { modeGate, plain } from "../mcp/gate";
import { resolveIngestToken, setSteps } from "../runtime-training-data";
import { runtimeMode, type RuntimeMode } from "../runtime-mode";
import { stepsBodySchema, type StepsInput } from "./validation";

/** `{"date":"2026-12-13","steps":12345}` is about 40 bytes; anything near this is not a steps report. */
export const MAX_INGEST_BODY_BYTES = 4096;

export interface StepsIngestDependencies {
  mode: () => RuntimeMode;
  resolveToken: (token: string) => Promise<string | null>;
  setSteps: (userId: string, input: StepsInput) => Promise<StepsRecord>;
}

const defaults: StepsIngestDependencies = {
  mode: runtimeMode,
  resolveToken: resolveIngestToken,
  setSteps: (userId, input) => setSteps(userId, input),
};

/** No detail: the caller learns only that it is not authorized. */
const unauthorized = (): Response => new Response("Unauthorized.", { status: 401, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "www-authenticate": "Bearer" } });
const tooLarge = (): Response => plain(413, "The request body is too large.");

function bearerToken(request: Request): string | null {
  const match = /^Bearer\s+(\S+)\s*$/i.exec(request.headers.get("authorization") ?? "");
  return match ? match[1] : null;
}

/** Reads at most `limit` bytes; null when the body is larger, whatever its declared length. */
async function boundedText(request: Request, limit: number): Promise<string | null> {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export async function handleStepsIngest(request: Request, dependencies: StepsIngestDependencies = defaults): Promise<Response> {
  const refused = modeGate(dependencies.mode());
  if (refused) return refused;
  // A caller without a token learns nothing else, not even the size limit.
  const token = bearerToken(request);
  if (!token) return unauthorized();
  if (Number(request.headers.get("content-length") ?? 0) > MAX_INGEST_BODY_BYTES) return tooLarge();
  try {
    const profileId = await dependencies.resolveToken(token);
    if (!profileId) return unauthorized();
    const text = await boundedText(request, MAX_INGEST_BODY_BYTES);
    if (text === null) return tooLarge();
    const body = stepsBodySchema.parse(JSON.parse(text));
    const saved = await dependencies.setSteps(profileId, { ...body, source: "automation" });
    return NextResponse.json({ saved: true, date: saved.date, steps: saved.steps }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return apiError(error);
  }
}
