import { NextResponse } from "next/server";

import { apiError } from "@/lib/server/api";
import { requireUser } from "@/lib/server/current-user";
import { getExport } from "@/lib/server/runtime-training-data";

export const runtime = "nodejs";

export async function GET() {
  try {
    const userId = (await requireUser()).id;
    return NextResponse.json(await getExport(userId), { headers: { "Content-Disposition": "attachment; filename=training-log-export.json" } });
  } catch (error) {
    return apiError(error);
  }
}
