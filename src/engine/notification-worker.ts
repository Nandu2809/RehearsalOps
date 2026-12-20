import {
  createNotificationKey,
  type NotificationJob,
} from "../contracts/notification.js";
import type { NotificationService } from "./notification-service.js";

export type NotificationWorker = (
  service: Pick<NotificationService, "deliver">,
  job: NotificationJob,
  timeoutAfterAccept: boolean
) => void;

// Intentionally defective fixture for rehearsals; not for production use.
export const defectiveNotificationWorker: NotificationWorker = (
  service,
  job,
  timeoutAfterAccept
) => {
  service.deliver(job, { timeoutAfterAccept });
};

export const correctedNotificationWorker: NotificationWorker = (
  service,
  job,
  timeoutAfterAccept
) => {
  service.deliver(job, {
    idempotencyKey: createNotificationKey(job),
    timeoutAfterAccept,
  });
};
