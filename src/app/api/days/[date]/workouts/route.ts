import { NextRequest, NextResponse } from "next/server";

import type { DayWorkoutMutationInput } from "@/lib/contracts";
import { apiError } from "@/lib/server/api";
import { requireUser } from "@/lib/server/current-user";
import { mutateDayWorkouts } from "@/lib/server/runtime-training-data";
import { dayWorkoutMutationSchema } from "@/lib/server/validation";

export const runtime = "nodejs";

export async function PATCH(request: NextRequest, context: { params: Promise<{ date: string }> }) {
  try {
    const userId = (await requireUser()).id;
    const { date } = await context.params;
    const input = dayWorkoutMutationSchema.parse(await request.json()) as DayWorkoutMutationInput;
    return NextResponse.json(await mutateDayWorkouts(userId, date, input));
  } catch (error) {
    return apiError(error);
  }
}
