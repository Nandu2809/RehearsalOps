import { z } from "zod";
import { NotificationService, TimeoutAfterAcceptError } from "./notification-service.js";
import type { NotificationWorker } from "./notification-worker.js";

export const models = ["normal", "duplicate-delivery", "acknowledgement-timeout", "worker-restart",
  "concurrent-retry", "storage-interruption"] as const;
export const allModels = [...models, "timeout-before-acceptance", "delayed-acknowledgement",
  "reordered-events", "dependency-unavailable", "timeout-restart-reorder"] as const;
const rules = ["at-most-one-acceptance-per-notification", "accepted-before-retry-budget-exhausted",
  "distinct-notifications-remain-independent"] as const;
export const experimentSchema = z.strictObject({
  version: z.literal(2), job: z.literal("notification-delivery"),
  invariants: z.array(z.strictObject({ id: z.string().regex(/^[a-z][a-z0-9-]{0,63}$/), rule: z.enum(rules) }))
    .min(1).max(3).refine(rows => new Set(rows.map(r => r.id)).size === rows.length && new Set(rows.map(r => r.rule)).size === rows.length),
  failure_models: z.array(z.enum(allModels)).min(1).max(allModels.length).refine(rows => new Set(rows).size === rows.length),
  budget: z.strictObject({ max_model_requests: z.int().min(0).max(10), max_rehearsal_seconds: z.int().min(1).max(300) }),
  seed: z.uint32(),
});
export const standard = experimentSchema.parse({ version: 2, job: "notification-delivery", seed: 42,
  failure_models: allModels, budget: { max_model_requests: 0, max_rehearsal_seconds: 30 },
  invariants: rules.map((rule, i) => ({ id: ["no-duplicates", "eventual-delivery", "preserve-distinct"][i], rule })) });

for (const entry of standard.invariants) Object.freeze(entry);
Object.freeze(standard.invariants);
Object.freeze(standard.budget);
Object.freeze(standard.failure_models);
Object.freeze(standard);

export function simulate(input: unknown, factory: () => NotificationWorker) {
  const contract = experimentSchema.parse(input);
  const deadline = performance.now() + contract.budget.max_rehearsal_seconds * 1000;
  return contract.failure_models.map(model => {
    const service = new NotificationService();
    let worker = factory();
    const order = contract.seed % 2 ? [1, 0] : [0, 1];
    const combined = model === "timeout-restart-reorder";
    const reorder = combined || model === "reordered-events";
    const delayed = model === "delayed-acknowledgement";
    const events = order.flatMap((identity, rank) => Array.from({ length: model === "normal" ? 1 : 2 }, (_, attempt) => ({
      identity, attempt, tick: model === "concurrent-retry" ? 0 :
        attempt * 10 + (attempt && reorder ? 1 - rank : rank),
    })));
    events.sort((a,b) => a.tick - b.tick || a.attempt - b.attempt);
    const trace = events.map(({ identity, attempt, tick }, i) => {
      if ((combined || model === "worker-restart") && i === 2) worker = factory();
      const job = { notificationId: "notice-" + identity, orderId: "order-" + identity, jobId: "job-" + i };
      const timeout = (combined || model === "acknowledgement-timeout") && attempt === 0;
      const preFailure = attempt !== 0 ? null : model === "storage-interruption" ? "storage" :
        model === "timeout-before-acceptance" ? "pre-timeout" :
        model === "dependency-unavailable" ? "unavailable" : null;
      const interrupted = new Error("injected boundary failure");
      let outcome = "ack", calls = 0, identityPreserved = true;
      const expected = preFailure ?? (timeout || (delayed && !attempt) ? "timeout" : "ack");
      try {
        worker({ deliver(j, opts) {
          calls++;
          identityPreserved &&= j.jobId === job.jobId && j.orderId === job.orderId && j.notificationId === job.notificationId;
          if (preFailure) throw interrupted;
          service.deliver(j, opts);
          if (delayed && !attempt) throw new TimeoutAfterAcceptError();
        } }, { ...job }, timeout);
      } catch (error) {
        outcome = error === interrupted ? preFailure! : error instanceof TimeoutAfterAcceptError ? "timeout" : "error";
      }
      const accepted = service.getAcceptedCount();
      const expectedAccepted = preFailure ? 0 : attempt && ["dependency-unavailable","storage-interruption","timeout-before-acceptance"].includes(model)
        ? i - 1 : Math.min(i + 1, 2);
      return { identity, attempt, tick, outcome, expected, calls, accepted, expectedAccepted, identityPreserved,
        acknowledgementTick: delayed && !attempt ? tick + 20 : outcome === "ack" ? tick : null };
    });
    if (performance.now() > deadline) throw new Error("Experiment deadline exceeded");
    const accepted = service.getAcceptedNotifications();
    const counts = order.map(id => accepted.filter(j => j.notificationId === "notice-" + id && j.orderId === "order-" + id).length);
    const checks = contract.invariants.map(({id, rule}) => ({id, rule, passed:
      rule === rules[0] ? counts.every(n => n <= 1) :
      rule === rules[1] ? counts.every(n => n >= 1) :
      counts.every(n => n === 1) && accepted.length === 2 }));
    const semantics = trace.every(t => t.calls === 1 && t.expected === t.outcome && t.identityPreserved && t.accepted === t.expectedAccepted);
    return { model, trace, counts, checks, semantics, passed: semantics && checks.every(c => c.passed) };
  });
}
