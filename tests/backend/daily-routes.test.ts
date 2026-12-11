import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { NextRequest } from "next/server";

/** The daily-numbers session routes over local SQLite (one implicit profile, no sign-in). */
test("GET /api/daily, POST /api/daily/steps and POST /api/daily/targets", async () => {
  const directory = mkdtempSync(join(tmpdir(), "training-log-daily-routes-"));
  process.env.TRAINING_LOG_DB_PATH = join(directory, "test.db");
  process.env.TRAINING_LOG_TEST_TODAY = "2026-12-13";
  delete process.env.DATABASE_URL;
  delete process.env.VERCEL;
  try {
    const { initializeDatabase } = await import("@/db/init");
    initializeDatabase();
    const { GET } = await import("@/app/api/daily/route");
    const { POST: postSteps } = await import("@/app/api/daily/steps/route");
    const { POST: postTargets } = await import("@/app/api/daily/targets/route");
    const post = (handler: (request: NextRequest) => Promise<Response>, url: string, body: unknown) => handler(new NextRequest(`http://localhost${url}`, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } }));

    const empty = await GET(new NextRequest("http://localhost/api/daily?from=2026-12-13&to=2026-12-13"));
    assert.equal(empty.status, 200);
    assert.deepEqual(await empty.json(), {
      from: "2026-12-13", to: "2026-12-13",
      targets: { steps: null, calories: null, proteinG: null, carbsG: null, fatG: null },
      days: [{ date: "2026-12-13", steps: null, stepsSource: null, nutrition: null }],
    });

    const steps = await post(postSteps, "/api/daily/steps", { date: "2026-12-13", steps: 7200 });
    assert.equal(steps.status, 200);
    assert.deepEqual(await steps.json(), { date: "2026-12-13", steps: 7200, source: "manual" });
    const sourceRefused = await post(postSteps, "/api/daily/steps", { date: "2026-12-13", steps: 7200, source: "automation" });
    assert.equal(sourceRefused.status, 400, "the source of a manual entry is not the caller's to choose");
    const future = await post(postSteps, "/api/daily/steps", { date: "2026-12-15", steps: 1 });
    assert.equal(future.status, 400);
    assert.equal((await future.json()).error.code, "DATE_OUT_OF_RANGE");

    const targets = await post(postTargets, "/api/daily/targets", { steps: 10_000, calories: 2200 });
    assert.equal(targets.status, 200);
    assert.deepEqual(await targets.json(), { steps: 10_000, calories: 2200, proteinG: null, carbsG: null, fatG: null });
    const badTargets = await post(postTargets, "/api/daily/targets", { steps: -5 });
    assert.equal(badTargets.status, 400);
    assert.equal((await badTargets.json()).error.code, "INVALID_INPUT");

    const week = await GET(new NextRequest("http://localhost/api/daily?from=2026-12-13&to=2026-12-19"));
    const body = await week.json();
    assert.equal(body.days.length, 7);
    assert.equal(body.days[0].steps, 7200);
    assert.equal(body.targets.steps, 10_000);

    for (const query of ["", "?from=2026-12-13", "?from=2026-12-13&to=2026-12-27", "?from=2026-12-14&to=2026-12-13", "?from=x&to=y"]) {
      const response = await GET(new NextRequest(`http://localhost/api/daily${query}`));
      assert.equal(response.status, 400, query);
      assert.equal((await response.json()).error.code, "INVALID_INPUT", query);
    }
  } finally {
    delete process.env.TRAINING_LOG_TEST_TODAY;
  }
});
