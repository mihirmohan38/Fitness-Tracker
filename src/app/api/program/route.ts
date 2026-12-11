import { NextRequest, NextResponse } from "next/server";

import { apiError, PayloadTooLargeError } from "@/lib/server/api";
import { requireUser } from "@/lib/server/current-user";
import { getProgram, publishProgram } from "@/lib/server/runtime-training-data";

export const runtime = "nodejs";

/** Far above the plan's own 200 KB limit; stops an oversized body before it is buffered and parsed. */
const MAX_REQUEST_BYTES = 1_048_576;

export async function GET() {
  try {
    const userId = (await requireUser()).id;
    return NextResponse.json(await getProgram(userId));
  } catch (error) {
    return apiError(error);
  }
}

/** Saves a plan for the signed-in profile and makes it active. The body is the plan JSON. */
export async function POST(request: NextRequest) {
  try {
    const userId = (await requireUser()).id;
    if (Number(request.headers.get("content-length") ?? 0) > MAX_REQUEST_BYTES) throw new PayloadTooLargeError(MAX_REQUEST_BYTES);
    return NextResponse.json(await publishProgram(userId, await request.json()));
  } catch (error) {
    return apiError(error);
  }
}
