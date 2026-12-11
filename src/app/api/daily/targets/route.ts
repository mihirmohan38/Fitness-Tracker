import { NextRequest, NextResponse } from "next/server";

import { apiError } from "@/lib/server/api";
import { requireUser } from "@/lib/server/current-user";
import { targetsInputSchema } from "@/lib/server/daily-numbers/validation";
import { setTargets } from "@/lib/server/runtime-training-data";

export const runtime = "nodejs";

/** Partial update: omitted targets are unchanged, a target set to null is cleared. */
export async function POST(request: NextRequest) {
  try {
    const userId = (await requireUser()).id;
    const input = targetsInputSchema.parse(await request.json());
    return NextResponse.json(await setTargets(userId, input));
  } catch (error) {
    return apiError(error);
  }
}
