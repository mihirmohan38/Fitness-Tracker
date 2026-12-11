import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { NextRequest } from "next/server";

import { customPlanInput } from "../fixtures/custom-plan";

test("POST /api/program refuses a body declared larger than 1 MB before reading it", async () => {
  const directory = mkdtempSync(join(tmpdir(), "training-log-program-route-"));
  process.env.TRAINING_LOG_DB_PATH = join(directory, "test.db");
  process.env.TRAINING_LOG_TEST_TODAY = "2026-12-13";
  try {
    const { initializeDatabase } = await import("@/db/init");
    initializeDatabase();
    const { POST } = await import("@/app/api/program/route");

    // The body is not JSON, so a 413 proves it was refused before parsing.
    const oversized = await POST(new NextRequest("http://localhost/api/program", { method: "POST", body: "not json", headers: { "content-type": "application/json", "content-length": String(1_048_577) } }));
    assert.equal(oversized.status, 413);
    assert.equal((await oversized.json()).error.code, "PAYLOAD_TOO_LARGE");

    const body = JSON.stringify(customPlanInput);
    const saved = await POST(new NextRequest("http://localhost/api/program", { method: "POST", body, headers: { "content-type": "application/json", "content-length": String(Buffer.byteLength(body)) } }));
    assert.equal(saved.status, 200);
    assert.equal((await saved.json()).program.id, customPlanInput.id);
  } finally {
    delete process.env.TRAINING_LOG_TEST_TODAY;
  }
});
