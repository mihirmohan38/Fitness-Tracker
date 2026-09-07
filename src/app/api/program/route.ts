import { NextResponse } from "next/server";

import { apiError } from "@/lib/server/api";
import { getProgram } from "@/lib/server/runtime-training-data";

export const runtime = "nodejs";

export async function GET() {
  try {
    return NextResponse.json(await getProgram());
  } catch (error) {
    return apiError(error);
  }
}
