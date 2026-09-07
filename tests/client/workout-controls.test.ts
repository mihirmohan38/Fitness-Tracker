import assert from "node:assert/strict";
import test from "node:test";
import { carryDraft, convertLoad, draftFor, editDraft } from "../../src/lib/client/workout-state";
import { adjacentTrainingWeek, trainingFocus, trainingWeek } from "../../src/lib/client/training-week";

test("load conversion uses one decimal, keeps blanks, and drops trailing zero", () => {
  assert.equal(convertLoad("135", "lb", "kg"), "61.2");
  assert.equal(convertLoad("20", "kg", "lb"), "44.1");
  assert.equal(convertLoad("2.2046226218", "lb", "kg"), "1");
  assert.equal(convertLoad("", "lb", "kg"), "");
  assert.equal(convertLoad("0", "kg", "lb"), "0");
});

test("repeated unit toggles preserve the original draft amount and reset after a manual edit", () => {
  let draft = { ...draftFor({ key: "squat", name: "Squat", type: "exercise", optional: false }), load: "135", source: "Plan start" };
  for (let i = 0; i < 10; i++) {
    draft = editDraft(draft, { unit: "kg" });
    assert.equal(draft.load, "61.2");
    draft = editDraft(draft, { unit: "lb" });
    assert.equal(draft.load, "135");
  }
  assert.equal(draft.source, "Plan start");
  draft = editDraft(editDraft(draft, { unit: "kg" }), { load: "60" });
  assert.equal(editDraft(draft, { unit: "lb" }).load, "132.3");
  assert.equal(editDraft(editDraft(draft, { load: "" }), { unit: "lb" }).load, "");
});

test("comments remain on the edited draft and are never carried to another set", () => {
  const draft = editDraft(draftFor({ key: "row", name: "Row", type: "exercise", optional: false }), { note: "Smooth reps" });
  assert.equal(editDraft(draft, { unit: "kg" }).note, "Smooth reps");
  assert.equal(carryDraft(draft, 1).note, "");
});

test("training weeks are Sunday through Saturday and movement stays in the six-week program", () => {
  const start = "2026-09-06";
  assert.deepEqual(trainingWeek("2026-09-07", start, 6).dates, ["2026-09-06", "2026-09-07", "2026-09-08", "2026-09-09", "2026-09-10", "2026-09-11", "2026-09-12"]);
  assert.equal(adjacentTrainingWeek("2026-09-07", start, 6, 1), "2026-09-14");
  assert.equal(adjacentTrainingWeek(start, start, 6, -1), start);
  assert.equal(adjacentTrainingWeek("2026-10-17", start, 6, 1), "2026-10-17");
  assert.equal(trainingWeek("2026-10-17", start, 6).index, 5);
  assert.equal(trainingWeek("2026-08-30", start, 6).index, 0);
  assert.equal(trainingFocus("Recovery", true), "Rest");
  assert.equal(trainingFocus("Easy run", true), "Run");
  assert.equal(trainingFocus("Boxing", true), "Box");
});
