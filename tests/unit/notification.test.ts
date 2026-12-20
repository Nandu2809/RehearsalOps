
import { describe, expect, test } from "vitest";

import {
  NotificationJobSchema,
  createNotificationKey,
  type NotificationJob,
} from "../../src/contracts/notification.js";

const validJob: NotificationJob = {
  jobId: "job-001",
  orderId: "order-101",
  notificationId: "notify-101",
};

const identifierFields = [
  "jobId",
  "orderId",
  "notificationId",
] as const;

describe("Notification job contract", () => {
  test("accepts a valid notification job", () => {
    expect(
      NotificationJobSchema.parse(validJob)
    ).toEqual(validJob);
  });

  test.each(identifierFields)(
    "rejects missing %s",
    (field) => {
      const invalidJob: Partial<NotificationJob> = {
        ...validJob,
      };

      delete invalidJob[field];

      expect(
        NotificationJobSchema.safeParse(invalidJob).success
      ).toBe(false);
    }
  );

  test.each(identifierFields)(
    "rejects empty or whitespace-only %s",
    (field) => {
      for (const value of ["", "   ", "\t"]) {
        const invalidJob = {
          ...validJob,
          [field]: value,
        };

        expect(
          NotificationJobSchema.safeParse(invalidJob).success
        ).toBe(false);
      }
    }
  );

  test("normalizes surrounding whitespace", () => {
    const parsed = NotificationJobSchema.parse({
      ...validJob,
      notificationId: " notify-101 ",
    });

    expect(parsed.notificationId).toBe("notify-101");
  });

  test("produces the same key for repeated deliveries", () => {
    const retryJob: NotificationJob = {
      ...validJob,
      jobId: "job-002",
    };

    expect(createNotificationKey(validJob)).toBe(
      "notification:notify-101"
    );

    expect(createNotificationKey(validJob)).toBe(
      createNotificationKey(retryJob)
    );
  });

  test("produces different keys for different notifications", () => {
    const anotherJob: NotificationJob = {
      ...validJob,
      notificationId: "notify-102",
    };

    expect(createNotificationKey(validJob)).not.toBe(
      createNotificationKey(anotherJob)
    );
  });
});
