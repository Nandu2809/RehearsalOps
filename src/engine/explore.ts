import type { NotificationWorker } from "./notification-worker.js";
import { NotificationService, TimeoutAfterAcceptError } from "./notification-service.js";

/** Reorder retries for three independent notifications. Each identity appears
 * twice. The timeout flag models acknowledgement loss after first acceptance. */
export function exploreNotificationWorld(seed: number, worker: NotificationWorker) {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new Error("Expected a uint32 seed");
  let state = seed;
  function draw() {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state;
  }
  const schedule = [0, 1, 2, 0, 1, 2];
  for (let i = schedule.length - 1; i > 0; i--) {
    const j = draw() % (i + 1);
    [schedule[i], schedule[j]] = [schedule[j]!, schedule[i]!];
  }
  const service = new NotificationService();
  const seen = new Set<number>();
  const violations: string[] = [];
  const trace = schedule.map((identity, step) => {
    const lostAck = (draw() >>> 31) === 1;
    const job = { jobId: String(step), orderId: "order-" + identity, notificationId: "notice-" + identity };
    let outcome = "ack";
    try { worker({ deliver: service.deliver.bind(service) }, job, lostAck); }
    catch (error) { outcome = error instanceof TimeoutAfterAcceptError ? "timeout" : "exception"; }
    const expected = lostAck && !seen.has(identity) ? "timeout" : "ack";
    if (outcome !== expected) violations.push("acknowledgement semantics at step " + step);
    seen.add(identity);
    return { step, job, lostAck, outcome };
  });
  const accepted = service.getAcceptedNotifications();
  for (const id of seen) {
    if (accepted.filter(job => job.notificationId === "notice-" + id && job.orderId === "order-" + id).length !== 1)
      violations.push("expected one acceptance for identity " + id);
  }
  if (accepted.length !== seen.size) violations.push("unexpected acceptance count");
  if (service.getAttemptCount() !== schedule.length) violations.push("unexpected delivery attempt count");
  return { worldVersion: 1, seed, trace, accepted, violations, passed: violations.length === 0 };
}
