import { NextRequest, NextResponse } from "next/server";

import { apiError } from "@/lib/server/api";
import { getHistory } from "@/lib/server/runtime-training-data";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  try {
    const params = request.nextUrl.searchParams;
    const limit = params.get("limit");
    const offset = params.get("offset");
    return NextResponse.json(await getHistory({
      ...(params.get("date") ? { date: params.get("date")! } : {}),
      ...(limit ? { limit: Number(limit) } : {}),
      ...(offset ? { offset: Number(offset) } : {}),
    }));
  } catch (error) {
    return apiError(error);
  }
}
