import { z } from "zod";
import { createHash } from "node:crypto";
import { simulate, standard, allModels } from "./worlds.js";
import { defectiveNotificationWorker, correctedNotificationWorker } from "./notification-worker.js";
import { createReceipt, verifyReceipt } from "../contracts/replay.js";

const incident = z.strictObject({ pattern: z.enum(["missing-key","constant-key","suppressed-timeout"]).optional(), model: z.enum(allModels), seed: z.uint32(),
  symptom: z.enum(["duplicate", "lost-delivery", "unexpected-outcome"]) });
export function regression(input: unknown) {
  const event = incident.parse(input);
  const contract = { ...standard, failure_models: [event.model], seed: event.seed };
  const [original] = simulate(contract, () => event.pattern === "constant-key"
    ? (service,job,timeoutAfterAccept) => service.deliver(job,{idempotencyKey:"constant",timeoutAfterAccept})
    : event.pattern === "suppressed-timeout"
      ? (service,job) => correctedNotificationWorker(service,job,false) : defectiveNotificationWorker);
  const [corrected] = simulate(contract, () => correctedNotificationWorker);
  const reproduced = event.symptom === "duplicate" ? original.counts.some(n => n > 1)
    : event.symptom === "lost-delivery" ? original.counts.includes(0) : original.trace.some(t => t.expected !== t.outcome);
  if (!reproduced) throw new Error("Incident not reproduced");
  const fingerprint = createHash("sha256").update(JSON.stringify(event)).digest("hex");
  return createReceipt({ event, fingerprint, original, corrected, passed: corrected.passed,
    proposedContract: contract, review: "pending", violations: original.checks.filter(c => !c.passed).map(c => c.id),
    outcomeDifferences: original.trace.filter(t => t.expected !== t.outcome).map(t => ({ tick:t.tick, expected:t.expected, actual:t.outcome })) });
}
export function reproduce(input: unknown) {
  const { evaluation } = z.object({ evaluation: z.object({ event: incident }) }).parse(input);
  const replay = regression(evaluation.event);
  verifyReceipt(input, replay);
  return replay.evaluation;
}

// Approval comes from the trusted host after human review, never from the incident.
export function reviewedRegression(input: unknown, approval: unknown) {
  const current = reproduce(input);
  const decision = z.strictObject({ fingerprint:z.literal(current.fingerprint), decision:z.enum(["accept","reject"]),
    reviewerReference:z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/) }).parse(approval);
  return { ...decision, contract:decision.decision === "accept" ? current.proposedContract : null };
}
