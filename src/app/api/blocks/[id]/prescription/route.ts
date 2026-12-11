import { NextRequest, NextResponse } from "next/server";
import { apiError } from "@/lib/server/api";
import { requireUser } from "@/lib/server/current-user";
import { modifyPrescription } from "@/lib/server/runtime-training-data";
import { sessionPrescriptionSchema } from "@/lib/server/validation";

export const runtime = "nodejs";

export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const userId = (await requireUser()).id;
    const { id } = await context.params;
    return NextResponse.json(await modifyPrescription(userId, id, sessionPrescriptionSchema.parse(await request.json())));
  } catch (error) { return apiError(error); }
}
