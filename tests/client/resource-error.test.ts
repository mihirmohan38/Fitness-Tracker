import assert from "node:assert/strict";
import test from "node:test";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { ResourceError } from "../../src/components/ui";

const render = (code?: string) => renderToStaticMarkup(createElement(ResourceError, { message: "Server message", code }));

test("expected empty states are calm and use the same treatment; other errors stay errors", () => {
  const noPlan = render("NO_PROGRAM");
  assert.match(noPlan, /class="empty-plan" role="status"/);
  assert.match(noPlan, /No plan yet/);

  const notStarted = render("BEFORE_PROGRAM_START");
  assert.match(notStarted, /class="empty-plan" role="status"/);
  assert.match(notStarted, /<p class="empty-plan-label">Plan not started<\/p>/);
  assert.match(notStarted, /Your plan starts on a later date\./);
  assert.doesNotMatch(notStarted, /Server message/);

  assert.match(render("INTERNAL_ERROR"), /Server message/);
  assert.doesNotMatch(render("INTERNAL_ERROR"), /empty-plan/);
});
