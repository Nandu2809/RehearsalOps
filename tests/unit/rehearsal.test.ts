import { describe, expect, test } from "vitest";

import {
  correctedNotificationWorker,
  defectiveNotificationWorker,
} from "../../src/engine/notification-worker.js";
import { runNotificationRehearsal } from "../../src/engine/rehearsal.js";

const identity = {
  notificationId: "rehearsal-notification-001",
  orderId: "rehearsal-order-001",
};
const firstJob = { ...identity, jobId: "rehearsal-job-1" };
const secondJob = { ...identity, jobId: "rehearsal-job-2" };

describe("Notification rehearsal", () => {
  test.each([
    ["S01", 0],
    ["S02", 1],
  ] as const)("%s fails with the defective worker", (scenarioId, timeouts) => {
    expect(runNotificationRehearsal(scenarioId, defectiveNotificationWorker)).toEqual({
      scenarioId,
      totalAttemptedDeliveries: 2,
      expectedAcceptedNotificationCount: 1,
      actualAcceptedNotificationCount: 2,
      observedTimeoutCount: timeouts,
      acceptedNotifications: [firstJob, secondJob],
      invariantViolations: ["Expected 1 accepted notification, got 2"],
      result: "FAIL",
    });
  });

  test.each([
    ["S01", 0],
    ["S02", 1],
  ] as const)("%s passes with the corrected worker", (scenarioId, timeouts) => {
    expect(runNotificationRehearsal(scenarioId, correctedNotificationWorker)).toEqual({
      scenarioId,
      totalAttemptedDeliveries: 2,
      expectedAcceptedNotificationCount: 1,
      actualAcceptedNotificationCount: 1,
      observedTimeoutCount: timeouts,
      acceptedNotifications: [firstJob],
      invariantViolations: [],
      result: "PASS",
    });
  });

  test("repeated runs are deterministic and isolated", () => {
    const expected = runNotificationRehearsal("S02", correctedNotificationWorker);
    runNotificationRehearsal("S01", defectiveNotificationWorker);
    const repeated = runNotificationRehearsal("S02", correctedNotificationWorker);
    expect(repeated).toEqual(expected);
    repeated.acceptedNotifications[0]!.notificationId = "modified";
    expect(runNotificationRehearsal("S02", correctedNotificationWorker)).toEqual(expected);
  });

  test("a no-op worker fails even in the duplicate scenario with no expected timeout", () => {
    expect(runNotificationRehearsal("S01", () => {})).toMatchObject({
      result: "FAIL",
      totalAttemptedDeliveries: 0,
      actualAcceptedNotificationCount: 0,
      acceptedNotifications: [],
      invariantViolations: [
        "Expected 2 delivery attempts, got 0",
        "Expected 1 accepted notification, got 0",
      ],
    });
  });

  test.each([
    [new Error("worker crashed"), "worker crashed"],
    ["worker crashed", "non-Error value thrown"],
  ] as const)("fails on an unexpected throw even when delivery counts match", (error, message) => {
    const result = runNotificationRehearsal("S02", (service, job, timeout) => {
      correctedNotificationWorker(service, job, timeout);
      throw error;
    });

    expect(result).toMatchObject({
      result: "FAIL",
      totalAttemptedDeliveries: 2,
      actualAcceptedNotificationCount: 1,
      observedTimeoutCount: 1,
      invariantViolations: [`Unexpected exception on invocation 2: ${message}`],
    });
  });

  test.each(["orderId", "notificationId"] as const)("rejects an incorrect %s", (field) => {
    const result = runNotificationRehearsal("S01", (service, job, timeout) => {
      correctedNotificationWorker(service, { ...job, [field]: "incorrect" }, timeout);
    });
    expect(result.result).toBe("FAIL");
    expect(result.invariantViolations).toEqual([
      "Accepted notification has an unexpected logical identity",
    ]);
  });

  test("reports an unexpected timeout", () => {
    const result = runNotificationRehearsal("S01", (service, job) => {
      correctedNotificationWorker(service, job, true);
    });
    expect(result.result).toBe("FAIL");
    expect(result.invariantViolations).toEqual([
      "Unexpected timeout on invocation 1",
      "Expected 0 timeouts, got 1",
    ]);
  });
});
