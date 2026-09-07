import { NextRequest, NextResponse } from "next/server";

import type { WeekAdjustmentInput } from "@/lib/contracts";
import { apiError } from "@/lib/server/api";
import { adjustWeek, getWeekSchedule } from "@/lib/server/runtime-training-data";
import { weekAdjustmentSchema } from "@/lib/server/validation";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  try {
    const weekStart = request.nextUrl.searchParams.get("weekStart");
    if (!weekStart) throw new Error("A weekStart query parameter is required.");
    return NextResponse.json(await getWeekSchedule(weekStart));
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const input = weekAdjustmentSchema.parse(await request.json()) as WeekAdjustmentInput;
    return NextResponse.json(await adjustWeek(input));
  } catch (error) {
    return apiError(error);
  }
}
