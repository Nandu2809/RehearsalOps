import type { NotificationJob } from "../contracts/notification.js";
import {
  NotificationService,
  TimeoutAfterAcceptError,
} from "./notification-service.js";
import type { NotificationWorker } from "./notification-worker.js";

export type NotificationScenarioId = "S01" | "S02";

export interface NotificationRehearsalResult {
  scenarioId: NotificationScenarioId;
  totalAttemptedDeliveries: number;
  expectedAcceptedNotificationCount: number;
  actualAcceptedNotificationCount: number;
  observedTimeoutCount: number;
  acceptedNotifications: NotificationJob[];
  invariantViolations: string[];
  result: "PASS" | "FAIL";
}

const expectedIdentity = {
  notificationId: "rehearsal-notification-001",
  orderId: "rehearsal-order-001",
};

export function runNotificationRehearsal(
  scenarioId: NotificationScenarioId,
  worker: NotificationWorker
): NotificationRehearsalResult {
  const service = new NotificationService();
  const delivery = { deliver: service.deliver.bind(service) };
  const expectedAcceptedNotificationCount = 1;
  const expectedTimeoutCount = scenarioId === "S02" ? 1 : 0;
  const invariantViolations: string[] = [];
  let observedTimeoutCount = 0;

  // Run both scripted invocations even if the first fails, to collect evidence.
  for (const attempt of [1, 2]) {
    const timeoutAfterAccept = scenarioId === "S02" && attempt === 1;
    try {
      worker(
        delivery,
        { ...expectedIdentity, jobId: `rehearsal-job-${attempt}` },
        timeoutAfterAccept
      );
    } catch (error) {
      if (error instanceof TimeoutAfterAcceptError) {
        observedTimeoutCount++;
        if (!timeoutAfterAccept) {
          invariantViolations.push(`Unexpected timeout on invocation ${attempt}`);
        }
      } else {
        const message = error instanceof Error ? error.message : "non-Error value thrown";
        invariantViolations.push(`Unexpected exception on invocation ${attempt}: ${message}`);
      }
    }
  }

  const totalAttemptedDeliveries = service.getAttemptCount();
  const acceptedNotifications = service.getAcceptedNotifications();
  const actualAcceptedNotificationCount = acceptedNotifications.length;

  if (totalAttemptedDeliveries !== 2) {
    invariantViolations.push(`Expected 2 delivery attempts, got ${totalAttemptedDeliveries}`);
  }
  if (actualAcceptedNotificationCount !== expectedAcceptedNotificationCount) {
    invariantViolations.push(`Expected 1 accepted notification, got ${actualAcceptedNotificationCount}`);
  }
  if (acceptedNotifications.some(({ notificationId, orderId }) =>
    notificationId !== expectedIdentity.notificationId || orderId !== expectedIdentity.orderId
  )) {
    invariantViolations.push("Accepted notification has an unexpected logical identity");
  }
  if (observedTimeoutCount !== expectedTimeoutCount) {
    invariantViolations.push(`Expected ${expectedTimeoutCount} timeouts, got ${observedTimeoutCount}`);
  }

  return {
    scenarioId,
    totalAttemptedDeliveries,
    expectedAcceptedNotificationCount,
    actualAcceptedNotificationCount,
    observedTimeoutCount,
    acceptedNotifications,
    invariantViolations,
    result: invariantViolations.length === 0 ? "PASS" : "FAIL",
  };
}
