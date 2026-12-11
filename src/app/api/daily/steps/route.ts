import { NextRequest, NextResponse } from "next/server";

import { apiError } from "@/lib/server/api";
import { requireUser } from "@/lib/server/current-user";
import { stepsBodySchema } from "@/lib/server/daily-numbers/validation";
import { setSteps } from "@/lib/server/runtime-training-data";

export const runtime = "nodejs";

/** Steps entered by hand in the app. Replaces that day's value. */
export async function POST(request: NextRequest) {
  try {
    const userId = (await requireUser()).id;
    const input = stepsBodySchema.parse(await request.json());
    return NextResponse.json(await setSteps(userId, { ...input, source: "manual" }));
  } catch (error) {
    return apiError(error);
  }
}
