import { expect, test } from "vitest";
import { challenge, strengthen } from "../../src/engine/challenger.js";
import { correctedNotificationWorker, type NotificationWorker } from "../../src/engine/notification-worker.js";
import { simulate, standard } from "../../src/engine/worlds.js";

test("a repair passing ordinary worlds still loses case-sensitive notifications", () => {
  const mutant: NotificationWorker = (s,j,t) => s.deliver(j, {idempotencyKey:j.notificationId.toLowerCase(),timeoutAfterAccept:t});
  expect(simulate(standard, () => mutant).every(row => row.passed)).toBe(true);
  const failure = challenge(mutant, 42);
  expect(failure.passed).toBe(false);
  expect(failure.counterexample?.job.notificationId.toLowerCase()).toBe("a");
  expect(challenge(mutant, failure.seed)).toEqual(failure);
});
test("stable notification key survives all schedules and all six mutations are detected", () => {
  const report = strengthen(correctedNotificationWorker);
  expect(report.passed).toBe(true);
  expect(report.trials).toHaveLength(8);
  expect(report.controls.filter(c => c.detected)).toHaveLength(6);
  expect(() => challenge(correctedNotificationWorker, -1)).toThrow();
});
