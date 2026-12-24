import { classifyAdvisoryFailure } from "./advisory.js";
import { z } from "zod";
import type { ModelProvider } from "@future-agi/omega-core";
import { simulate, standard } from "../engine/worlds.js";
import { defectiveNotificationWorker } from "../engine/notification-worker.js";

export const repairPolicy = z.strictObject({
  version: z.literal(1), advisory: z.enum(["rules", "local"]),
  allowTirion: z.boolean(), allowCandidateWrite: z.boolean(), allowVerification: z.boolean(),
  maxRequests: z.int().min(0).max(6),
});

export function authorizeRepair(value: unknown, attempts: number) {
  const parsed = repairPolicy.safeParse(value);
  if (!parsed.success) throw new Error("Missing or invalid REHEARSALOPS_REPAIR_POLICY");
  const policy = parsed.data;
  if (!policy.allowTirion || !policy.allowCandidateWrite || !policy.allowVerification)
    throw new Error("Repair policy denied a required capability");
  if (![1,2].includes(attempts) || policy.maxRequests < attempts * 2 + (policy.advisory === "local" ? 2 : 0))
    throw new Error("Repair request budget insufficient");
  return Object.freeze(policy);
}

export function routedAdvisory(mode: "rules" | "local", local: () => ModelProvider): ModelProvider {
  const provider = mode === "local" ? local() : undefined;
  const used = new Set<string>();
  return {
    id: provider?.id ?? "rehearsal-rules-v1", supports: ["text"],
    async generate(request) {
      const id = request.agent.id;
      if (!["notification-repair-diagnosis", "notification-repair-review"].includes(id) || used.has(id))
        throw new Error("Unreserved advisory request");
      used.add(id);
      if (provider) {
        try { return await provider.generate(request); }
        catch (error) {
          const { reason, decision } = classifyAdvisoryFailure(error);
          throw new Error("Advisory failure " + reason + " " + decision);
        }
      }
      if (id === "notification-repair-review") return { content: "No model review requested. Use the independent verifier verdict and inspect the candidate diff." };
      const rows = simulate(standard, () => defectiveNotificationWorker);
      const failures = rows.filter(r => !r.passed).map(r => r.model);
      return { content: "Offline baseline failures: " + failures.join(", ") };
    },
  };
}
