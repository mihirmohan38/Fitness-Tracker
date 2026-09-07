import { NextRequest, NextResponse } from "next/server";

import type { ActivityWriteInput } from "@/lib/contracts";
import { apiError } from "@/lib/server/api";
import { writeActivity } from "@/lib/server/runtime-training-data";
import { activityWriteSchema } from "@/lib/server/validation";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  try {
    const input = activityWriteSchema.parse(await request.json()) as ActivityWriteInput;
    return NextResponse.json(await writeActivity(input));
  } catch (error) {
    return apiError(error);
  }
}
