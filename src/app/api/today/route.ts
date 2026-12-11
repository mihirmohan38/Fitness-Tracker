import { NextRequest, NextResponse } from "next/server";

import { apiError } from "@/lib/server/api";
import { requireUser } from "@/lib/server/current-user";
import { getToday } from "@/lib/server/runtime-training-data";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  try {
    const userId = (await requireUser()).id;
    const date = request.nextUrl.searchParams.get("date");
    if (!date) throw new Error("A date query parameter is required.");
    return NextResponse.json(await getToday(userId, date));
  } catch (error) {
    return apiError(error);
  }
}
