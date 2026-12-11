import { NextRequest, NextResponse } from "next/server";

import type { ActivityWriteInput } from "@/lib/contracts";
import { apiError } from "@/lib/server/api";
import { requireUser } from "@/lib/server/current-user";
import { writeActivity } from "@/lib/server/runtime-training-data";
import { activityWriteSchema } from "@/lib/server/validation";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  try {
    const userId = (await requireUser()).id;
    const input = activityWriteSchema.parse(await request.json()) as ActivityWriteInput;
    return NextResponse.json(await writeActivity(userId, input));
  } catch (error) {
    return apiError(error);
  }
}
