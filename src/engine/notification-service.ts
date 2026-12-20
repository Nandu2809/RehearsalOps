
import type { NotificationJob } from "../contracts/notification.js";

export interface DeliveryOptions {
  idempotencyKey?: string;
  timeoutAfterAccept?: boolean;
}

export class TimeoutAfterAcceptError extends Error {
  constructor() {
    super("Notification accepted, but acknowledgment timed out");
    this.name = "TimeoutAfterAcceptError";
  }
}

export class NotificationService {
  private attemptCount = 0;

  private readonly acceptedNotifications: NotificationJob[] = [];

  private readonly acceptedKeys = new Map<string, NotificationJob>();

  public deliver(
    job: NotificationJob,
    options: DeliveryOptions = {}
  ): void {
    this.attemptCount++;

    const key = options.idempotencyKey;

    if (key !== undefined) {
      const previous = this.acceptedKeys.get(key);

      if (previous !== undefined) {
        if (
          previous.notificationId !== job.notificationId ||
          previous.orderId !== job.orderId
        ) {
          throw new Error("Idempotency key conflict");
        }

        return;
      }
    }

    const acceptedJob = { ...job };

    this.acceptedNotifications.push(acceptedJob);

    if (key !== undefined) {
      this.acceptedKeys.set(key, acceptedJob);
    }

    if (options.timeoutAfterAccept) {
      throw new TimeoutAfterAcceptError();
    }
  }

  public getAttemptCount(): number {
    return this.attemptCount;
  }

  public getAcceptedCount(): number {
    return this.acceptedNotifications.length;
  }

  public getAcceptedNotifications(): NotificationJob[] {
    return this.acceptedNotifications.map(
      (job) => ({ ...job })
    );
  }
}
