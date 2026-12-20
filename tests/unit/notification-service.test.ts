
import { describe, expect, test } from "vitest";

import {
  NotificationService,
  TimeoutAfterAcceptError,
} from "../../src/engine/notification-service.js";

import {
  createNotificationKey,
  type NotificationJob,
} from "../../src/contracts/notification.js";

const job: NotificationJob = {
  jobId: "job-001",
  orderId: "order-101",
  notificationId: "notify-101",
};

const retryJob: NotificationJob = {
  ...job,
  jobId: "job-002",
};

describe("Notification service", () => {
  test("starts with no deliveries", () => {
    const service = new NotificationService();

    expect(service.getAttemptCount()).toBe(0);
    expect(service.getAcceptedCount()).toBe(0);
  });

  test("accepts duplicate deliveries without a key", () => {
    const service = new NotificationService();

    service.deliver(job);
    service.deliver(retryJob);

    expect(service.getAttemptCount()).toBe(2);
    expect(service.getAcceptedCount()).toBe(2);
  });

  test("prevents duplicates with a stable key", () => {
    const service = new NotificationService();
    const idempotencyKey = createNotificationKey(job);

    service.deliver(job, { idempotencyKey });
    service.deliver(retryJob, { idempotencyKey });

    expect(service.getAttemptCount()).toBe(2);
    expect(service.getAcceptedCount()).toBe(1);
  });

  test("accepts different notifications", () => {
    const service = new NotificationService();

    const anotherJob = {
      ...job,
      notificationId: "notify-102",
    };

    service.deliver(job, {
      idempotencyKey: createNotificationKey(job),
    });

    service.deliver(anotherJob, {
      idempotencyKey: createNotificationKey(anotherJob),
    });

    expect(service.getAcceptedCount()).toBe(2);
  });

  test("records acceptance before throwing a timeout", () => {
    const service = new NotificationService();

    expect(() =>
      service.deliver(job, {
        timeoutAfterAccept: true,
      })
    ).toThrow(TimeoutAfterAcceptError);

    expect(service.getAttemptCount()).toBe(1);
    expect(service.getAcceptedCount()).toBe(1);
  });

  test("safely retries after an acknowledgment timeout", () => {
    const service = new NotificationService();
    const idempotencyKey = createNotificationKey(job);

    expect(() =>
      service.deliver(job, {
        idempotencyKey,
        timeoutAfterAccept: true,
      })
    ).toThrow(TimeoutAfterAcceptError);

    service.deliver(retryJob, { idempotencyKey });

    expect(service.getAttemptCount()).toBe(2);
    expect(service.getAcceptedCount()).toBe(1);
  });

  test("rejects conflicting idempotency keys", () => {
    const service = new NotificationService();
    const idempotencyKey = "shared-key";

    service.deliver(job, { idempotencyKey });

    expect(() =>
      service.deliver(
        {
          ...job,
          notificationId: "notify-102",
        },
        { idempotencyKey }
      )
    ).toThrow("Idempotency key conflict");

    expect(service.getAcceptedCount()).toBe(1);
  });

  test("protects internal delivery records", () => {
    const service = new NotificationService();

    service.deliver(job);

    const records = service.getAcceptedNotifications();
    records[0]!.notificationId = "modified";
    records.pop();

    expect(service.getAcceptedCount()).toBe(1);

    expect(
      service.getAcceptedNotifications()[0]?.notificationId
    ).toBe("notify-101");
  });
});
