import { NextRequest, NextResponse } from "next/server";

import { apiError } from "@/lib/server/api";
import { requireUser } from "@/lib/server/current-user";
import { getProgram, publishProgram } from "@/lib/server/runtime-training-data";

export const runtime = "nodejs";

export async function GET() {
  try {
    const userId = (await requireUser()).id;
    return NextResponse.json(await getProgram(userId));
  } catch (error) {
    return apiError(error);
  }
}

/** Saves a plan for the signed-in profile and makes it active. The body is the plan JSON. */
export async function POST(request: NextRequest) {
  try {
    const userId = (await requireUser()).id;
    return NextResponse.json(await publishProgram(userId, await request.json()));
  } catch (error) {
    return apiError(error);
  }
}
