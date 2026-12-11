import { NextRequest, NextResponse } from "next/server";

import { apiError } from "@/lib/server/api";
import { requireUser } from "@/lib/server/current-user";
import { dailyRangeSchema } from "@/lib/server/daily-numbers/validation";
import { getDailyNumbers } from "@/lib/server/runtime-training-data";

export const runtime = "nodejs";

/** Steps, summed food and targets for 1 to 14 days (`from` and `to` inclusive). Read-only. */
export async function GET(request: NextRequest) {
  try {
    const userId = (await requireUser()).id;
    const params = request.nextUrl.searchParams;
    const range = dailyRangeSchema.parse({ from: params.get("from"), to: params.get("to") });
    return NextResponse.json(await getDailyNumbers(userId, range));
  } catch (error) {
    return apiError(error);
  }
}
