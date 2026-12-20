
import { z } from "zod";

const identifierSchema = z.string().trim().min(1);

export const NotificationJobSchema = z.object({
  jobId: identifierSchema,
  orderId: identifierSchema,
  notificationId: identifierSchema,
});

export type NotificationJob = z.infer<
  typeof NotificationJobSchema
>;

export function createNotificationKey(
  job: NotificationJob
): string {
  return `notification:${job.notificationId}`;
}
