import { NextRequest, NextResponse } from "next/server";

import type { BlockMutationInput } from "@/lib/contracts";
import { apiError } from "@/lib/server/api";
import { requireUser } from "@/lib/server/current-user";
import { getBlock, mutateBlock } from "@/lib/server/runtime-training-data";
import { blockMutationSchema } from "@/lib/server/validation";

export const runtime = "nodejs";

export async function GET(_request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const userId = (await requireUser()).id;
    const { id } = await context.params;
    return NextResponse.json(await getBlock(userId, id));
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const userId = (await requireUser()).id;
    const { id } = await context.params;
    const input = blockMutationSchema.parse(await request.json()) as BlockMutationInput;
    return NextResponse.json(await mutateBlock(userId, id, input));
  } catch (error) {
    return apiError(error);
  }
}
