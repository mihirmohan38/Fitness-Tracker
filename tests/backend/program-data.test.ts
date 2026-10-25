import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { readFileSync } from "node:fs";
import path from "node:path";

import {
  blockOnePlan,
  genericWarmupActivity,
  lowerABlock,
  lowerBBlock,
  type PlanBlock,
} from "@/data/block-1";
import { exerciseGuidance } from "@/data/exercise-guidance";

const blocks = [
  ...Object.values(blockOnePlan.schedule).flat(),
  ...(blockOnePlan.lowerVariants ?? []),
];

function activity(block: PlanBlock, key: string) {
  return block.activities.find((candidate) => candidate.key === key);
}

describe("versioned Block 1 program content", () => {
  test("uses a distinct immutable identity for the lower-body revision", () => {
    assert.equal(blockOnePlan.id, "block-1-2026-10-25-v7");
    assert.equal(blockOnePlan.version, "2026-10-25.v7");
    assert.equal(blockOnePlan.startsOn, "2026-09-06");
    assert.equal(blockOnePlan.totalWeeks, 12);
  });

  test("puts the exact existing open-timer warm-up first in every strength block", () => {
    assert.deepEqual(genericWarmupActivity, {
      key: "warmup",
      name: "Generic warm-up",
      type: "warmup",
      optional: false,
      details: { openTimer: true },
    });

    const strengthBlocks = blocks.filter((block) => block.kind === "strength");
    assert.deepEqual(
      [...new Set(strengthBlocks.map((block) => block.key))].sort(),
      ["lower_a", "lower_b", "upper_a", "upper_b"],
    );

    for (const block of strengthBlocks) {
      assert.deepEqual(block.activities[0], genericWarmupActivity, block.key);
      assert.equal(block.activities.filter((candidate) => candidate.key === "warmup").length, 1, block.key);
    }

    assert.equal(lowerABlock.activities[1].key, "pogos");
    assert.equal(lowerBBlock.activities[1].key, "broad_jump");
    assert.equal(lowerABlock.estimatedMinutes, 80);
    assert.equal(lowerBBlock.estimatedMinutes, 85);
  });

  test("embeds both lower variants in the versioned plan document", () => {
    assert.deepEqual(blockOnePlan.lowerVariants?.map((block) => block.key), ["lower_a", "lower_b"]);

    const serialized = JSON.parse(JSON.stringify(blockOnePlan)) as typeof blockOnePlan;
    assert.deepEqual(serialized.lowerVariants?.map((block) => block.key), ["lower_a", "lower_b"]);
    assert.equal(serialized.lowerVariants?.[0].activities[0].details?.openTimer, true);
    assert.equal(serialized.lowerVariants?.[1].activities[0].details?.openTimer, true);
  });

  test("pins today's approved test session to Lower B", () => {
    assert.equal(blockOnePlan.pinnedLowerVariants?.["2026-10-25"], "lower_b");
  });

  test("keeps the automatic production publication migration in sync", () => {
    const sql = readFileSync(path.join(process.cwd(), "supabase/migrations/20261025190000_publish_block_1_v7.sql"), "utf8");
    const embedded = /\$plan\$([\s\S]+)\$plan\$::jsonb/.exec(sql)?.[1];
    assert.ok(embedded, "missing embedded program JSON");
    assert.deepEqual(JSON.parse(embedded), blockOnePlan);
  });

  test("assembles guidance from one shared map and locks every lower-body choice", () => {
    const activities = blocks.flatMap((block) => block.activities);
    const exerciseKeys = new Set(activities.map((candidate) => candidate.key));

    for (const [key, guidance] of Object.entries(exerciseGuidance)) {
      assert.equal(exerciseKeys.has(key), true, `${key} is not present in the program`);
      const matches = activities.filter((candidate) => candidate.key === key);
      assert.ok(matches.length > 0, key);
      for (const match of matches) assert.deepEqual(match.guidance, guidance, key);
    }

    assert.ok(activity(lowerABlock, "box_jump"));
    assert.ok(activity(lowerABlock, "hack_squat"));
    assert.ok(activity(lowerBBlock, "hanging_leg_raise"));
    assert.ok(activity(lowerBBlock, "bulgarian_to_elevated_cossack"));
    assert.ok(activity(lowerBBlock, "suitcase_carry"));
    assert.equal(activity(lowerABlock, "pallof_press"), undefined);
    for (const block of [lowerABlock, lowerBBlock]) {
      for (const lowerActivity of block.activities) assert.doesNotMatch(lowerActivity.name.toLowerCase(), /\bor\b/);
    }
  });

  test("keeps cues concise and video records limited to deliberate HTTPS YouTube links", () => {
    for (const [key, guidance] of Object.entries(exerciseGuidance)) {
      assert.ok(guidance.cues.length > 0 && guidance.cues.length <= 3, key);
      for (const cue of guidance.cues) {
        assert.equal(cue, cue.trim(), `${key}: ${cue}`);
        assert.ok(cue.length <= 90, `${key}: ${cue}`);
      }

      if (!guidance.video) continue;
      const url = new URL(guidance.video.url);
      assert.equal(url.protocol, "https:", key);
      assert.ok(url.hostname === "www.youtube.com" || url.hostname === "youtu.be", key);
      assert.equal(url.searchParams.has("autoplay"), false, key);
      assert.equal(url.pathname.includes("/embed/"), false, key);
      assert.ok(guidance.video.title.trim().length > 0, key);
      assert.ok(guidance.video.source.trim().length > 0, key);
    }
  });
});
