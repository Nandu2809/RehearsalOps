import { z } from "zod";
import type { simulate } from "./worlds.js";
import { createHash } from "node:crypto";

export const intentSchema = z.strictObject({
  version: z.literal(1), objective: z.literal("prevent-duplicates"),
  source: z.literal("src/engine/notification-worker.ts"),
  operation: z.literal("supply-delivery-idempotency-key"),
  compatibility: z.literal("unchanged-public-api"),
  preserve: z.array(z.enum(["timeout","distinct","retry-count","normal-delivery","job-identity"])).min(1).max(5)
    .refine(items => new Set(items).size === items.length),
  forbidden: z.tuple([z.literal("modify-tests"),z.literal("disable-retry"),z.literal("drop-notification")]),
});
export function compileIntent(value: unknown) {
  const intent = intentSchema.parse(value);
  const digest = createHash("sha256").update(JSON.stringify(intent)).digest("hex");
  return { intent, digest };
}

type Worlds = ReturnType<typeof simulate>;
export function compareBehavior(original: Worlds, candidate: Worlds) {
  return original.map(control => {
    const row = candidate.find(r => r.model === control.model);
    if (!row || row.trace.length !== control.trace.length) throw new Error("Missing comparable trace");
    const changes = row.trace.flatMap((step,i) => {
      const before = control.trace[i];
      if (step.identity !== before.identity || step.tick !== before.tick || step.attempt !== before.attempt)
        throw new Error("Incompatible schedules");
      const regressions: string[] = [];
      if (step.calls !== 1) regressions.push("retry-count");
      if (!step.identityPreserved) regressions.push("job-identity");
      if (step.expected !== step.outcome) regressions.push("timeout");
      if (step.accepted !== step.expectedAccepted) regressions.push("distinct");
      return before.accepted === step.accepted && before.outcome === step.outcome && !regressions.length ? [] :
        [{ step:i, before:before.accepted, after:step.accepted, outcome:step.outcome, regressions,
          classification:regressions.length ? "regression" : "expected-change" }];
    });
    return { model:row.model, changes, passed:row.passed && !changes.some(c => c.regressions.length) };
  });
}

export function distinguish(original: Worlds, candidate: Worlds) {
  const duplicate = original.find(w => w.model === "duplicate-delivery");
  const repaired = candidate.find(w => w.model === "duplicate-delivery");
  const timeout = original.find(w => w.model === "acknowledgement-timeout");
  const repeated = duplicate?.counts.some(n => n > 1);
  return [
    { claim:"Lost acknowledgements are necessary for duplicates", alternative:"Missing stable key",
      assumption:"Each retry targets the same notification", experiment:"Repeat without acknowledgement loss",
      references:["controls/duplicate-delivery"], verdict: repeated ? "REFUTED" :
        duplicate && timeout?.counts.some(n => n > 1) ? "SUPPORTED" : "INCONCLUSIVE" },
    { claim:"The bounded key change prevents duplicate acceptance", alternative:"Acceptance state is lost on retry",
      assumption:"One in-memory service persists across attempts", experiment:"Compare identical retry schedules",
      references:["controls/duplicate-delivery","experiments/duplicate-delivery"],
      verdict: !repeated || !repaired ? "INCONCLUSIVE" : repaired.passed ? "SUPPORTED" : "REFUTED" },
  ];
}

export function notificationIntent() {
  return compileIntent({
    version:1, objective:"prevent-duplicates", source:"src/engine/notification-worker.ts",
    operation:"supply-delivery-idempotency-key", compatibility:"unchanged-public-api",
    preserve:["timeout","distinct","retry-count","normal-delivery","job-identity"],
    forbidden:["modify-tests","disable-retry","drop-notification"],
  });
}
