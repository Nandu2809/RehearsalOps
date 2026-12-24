import { createHash } from "node:crypto";
import { z } from "zod";
import type { NotificationRehearsalResult } from "../engine/rehearsal.js";

const assertions = {
  "no-duplicate-acceptance": (r: NotificationRehearsalResult) => r.actualAcceptedNotificationCount === 1,
  "bounded-retries": (r: NotificationRehearsalResult) => r.totalAttemptedDeliveries === 2,
  "preserve-timeout-semantics": (r: NotificationRehearsalResult) => r.observedTimeoutCount === (r.scenarioId === "S02" ? 1 : 0),
};
const schema = z.strictObject({
  version: z.literal(1), job: z.literal("notification-delivery"),
  invariants: z.array(z.enum(["no-duplicate-acceptance", "bounded-retries", "preserve-timeout-semantics"])).min(1).max(3)
    .refine(values => new Set(values).size === values.length, "Duplicate invariant"),
  scenarios: z.array(z.enum(["S01", "S02"])).min(1).max(2)
    .refine(values => new Set(values).size === values.length, "Duplicate scenario"),
});

export function compileReliabilityContract(input: unknown) {
  const contract = schema.parse(input);
  const digest = createHash("sha256").update(JSON.stringify(contract)).digest("hex");
  return {
    digest, scenarios: [...contract.scenarios],
    evaluate(result: NotificationRehearsalResult) {
      if (!contract.scenarios.includes(result.scenarioId)) throw new Error("Scenario outside contract");
      return contract.invariants.map(requirement => ({
        requirement, scenario: result.scenarioId, passed: assertions[requirement](result),
      }));
    },
  };
}
