import { NextResponse } from "next/server";

import { apiError } from "@/lib/server/api";
import { getExport } from "@/lib/server/training-data";

export const runtime = "nodejs";

export async function GET() {
  try {
    return NextResponse.json(getExport(), { headers: { "Content-Disposition": "attachment; filename=training-log-export.json" } });
  } catch (error) {
    return apiError(error);
  }
}
