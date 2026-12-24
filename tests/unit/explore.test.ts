import { expect, test } from "vitest";
import { exploreNotificationWorld } from "../../src/engine/explore.js";
import { runNotificationRehearsal } from "../../src/engine/rehearsal.js";
import { correctedNotificationWorker, type NotificationWorker } from "../../src/engine/notification-worker.js";

test("a constant-key repair passes the original scenarios and fails the independent challenge", () => {
  const mutant: NotificationWorker = (service, job, timeoutAfterAccept) =>
    service.deliver(job, { idempotencyKey: "constant", timeoutAfterAccept });
  for (const id of ["S01", "S02"] as const) expect(runNotificationRehearsal(id, mutant).result).toBe("PASS");
  const counterexample = exploreNotificationWorld(42, mutant);
  expect(counterexample.passed).toBe(false);
  expect(exploreNotificationWorld(42, mutant)).toEqual(counterexample);
});
test("correct worker preserves distinct jobs, attempts and acknowledgement semantics", () => {
  for (let i = 0; i < 32; i++) expect(exploreNotificationWorld(i, correctedNotificationWorker).violations).toEqual([]);
  expect(() => exploreNotificationWorld(-1, correctedNotificationWorker)).toThrow("uint32");
});
