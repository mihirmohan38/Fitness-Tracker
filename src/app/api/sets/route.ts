import { NextRequest, NextResponse } from "next/server";

import type { SetWriteInput } from "@/lib/contracts";
import { apiError } from "@/lib/server/api";
import { requireUser } from "@/lib/server/current-user";
import { writeSet } from "@/lib/server/runtime-training-data";
import { setWriteSchema } from "@/lib/server/validation";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  try {
    const userId = (await requireUser()).id;
    const input = setWriteSchema.parse(await request.json()) as SetWriteInput;
    return NextResponse.json(await writeSet(userId, input));
  } catch (error) {
    return apiError(error);
  }
}
