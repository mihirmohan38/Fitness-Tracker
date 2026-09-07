import assert from "node:assert/strict";
import test from "node:test";

import { createLatestRequestCoordinator, settleLatestRequest } from "../../src/lib/client/api";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}

test("only the newest request can publish data when an older request settles late", async () => {
  const coordinator = createLatestRequestCoordinator();
  const older = deferred<string>();
  const olderTicket = coordinator.begin();
  const events: string[] = [];
  const olderSettlement = settleLatestRequest(older.promise, olderTicket, (value) => events.push(`data:${value}`), (message) => events.push(`error:${message}`));

  const newer = deferred<string>();
  const newerTicket = coordinator.begin();
  const newerSettlement = settleLatestRequest(newer.promise, newerTicket, (value) => events.push(`data:${value}`), (message) => events.push(`error:${message}`));
  assert.equal(olderTicket.isCurrent(), false);

  newer.resolve("newer");
  await newerSettlement;
  older.resolve("older");
  await olderSettlement;

  assert.deepEqual(events, ["data:newer"]);
});

test("a stale rejection and an AbortError are control flow, not visible errors", async () => {
  const coordinator = createLatestRequestCoordinator();
  const stale = deferred<string>();
  const staleTicket = coordinator.begin();
  const events: string[] = [];
  const staleSettlement = settleLatestRequest(stale.promise, staleTicket, (value) => events.push(value), (message) => events.push(message));

  const active = deferred<string>();
  const activeTicket = coordinator.begin();
  const activeSettlement = settleLatestRequest(active.promise, activeTicket, (value) => events.push(value), (message) => events.push(message));
  stale.reject(new Error("old request failed"));
  await staleSettlement;

  const abort = new Error("signal is aborted without reason");
  abort.name = "AbortError";
  active.reject(abort);
  await activeSettlement;

  assert.deepEqual(events, []);
});

test("cancel invalidates a request even if its promise later fulfills", async () => {
  const coordinator = createLatestRequestCoordinator();
  const pending = deferred<string>();
  const ticket = coordinator.begin();
  const events: string[] = [];
  const settlement = settleLatestRequest(pending.promise, ticket, (value) => events.push(value), (message) => events.push(message));

  ticket.cancel();
  pending.resolve("too late");
  await settlement;

  assert.equal(ticket.isCurrent(), false);
  assert.deepEqual(events, []);
});

test("cancellation consumes a stale rejection with a non-Error reason", async () => {
  const coordinator = createLatestRequestCoordinator();
  const pending = deferred<string>();
  const ticket = coordinator.begin();
  const events: string[] = [];
  const settlement = settleLatestRequest(pending.promise, ticket, (value) => events.push(value), (message) => events.push(message));

  ticket.cancel();
  pending.reject({ cause: "request cancelled" });
  await settlement;

  assert.deepEqual(events, []);
});
