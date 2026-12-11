import { NextRequest, NextResponse } from "next/server";

import { apiError } from "@/lib/server/api";
import { requireUser } from "@/lib/server/current-user";
import { getWeeklyReport } from "@/lib/server/runtime-training-data";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  try {
    const userId = (await requireUser()).id;
    const from = request.nextUrl.searchParams.get("from");
    const to = request.nextUrl.searchParams.get("to");
    if (!from || !to) throw new Error("Both from and to query parameters are required.");
    return NextResponse.json(await getWeeklyReport(userId, from, to));
  } catch (error) {
    return apiError(error);
  }
}
