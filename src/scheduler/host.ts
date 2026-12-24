import { createOllamaChatProvider, type ModelProvider } from "@future-agi/omega-core";
import { z } from "zod";
import { defectiveNotificationWorker } from "../engine/notification-worker.js";
import { runNotificationRehearsal } from "../engine/rehearsal.js";
import { createTirionAdapter } from "../integrations/tirion/index.js";
import { inspectRepairWorkflow, resumeRepairWorkflow, startRepairWorkflow, type RepairHost } from "../orchestrator/repair-workflow.js";
import { repairProposalOutputSchema } from "../repair/proposal.js";
import { verifyCandidate } from "../repair/verify.js";
import { systemClock, type SchedulerDependencies } from "./scheduler.js";
import { outcomeSchema, verificationSchema } from "./state.js";

const evidenceSchema = z.object({
  verification: z.object({ candidateId: z.uuid(), verdict: z.enum(["PASS", "FAIL"]),
    humanReviewStatus: z.enum(["awaiting-human-review", "not-eligible"]) }),
  tirionExecution: z.object({ providerRequestAttempts: z.int().min(0).max(2).nullable(), cost: z.object({
    estimatedUsdMicros: z.int().nonnegative().nullable(), subscriptionCoveredUsdMicros: z.int().nonnegative().nullable(),
  }) }),
});

function project(report: { advisory?: unknown; omegaRunId: string; omegaTraceId: string; evidence: unknown }) {
  const { verification, tirionExecution } = evidenceSchema.parse(report.evidence);
  return outcomeSchema.parse({ omegaRunId: report.omegaRunId, omegaTraceId: report.omegaTraceId,
    verification, omegaModelRequests: report.advisory === "rules" ? 0 : 2, tirionModelRequests: tirionExecution.providerRequestAttempts, ...tirionExecution.cost });
}

function localProvider(): ModelProvider {
  const ollama = createOllamaChatProvider({ model: "qwen3:1.7b", numCtx: 4096, think: false,
    totalTimeoutMs: 120_000, options: { num_predict: 384 }, keepAlive: 0 });
  const called = new Set<string>();
  return { id: ollama.id, supports: ollama.supports, generate(request) {
    const agent = request.agent.id;
    if (called.has(agent) || called.size >= 2) throw new Error("Omega model request budget exhausted");
    called.add(agent);
    return ollama.generate(request);
  } };
}

export function schedulerHost(workspace: string, executablePath?: string,
  trustedTestHost?: Pick<RepairHost, "provider" | "propose">): SchedulerDependencies {
  const adapter = executablePath === undefined ? undefined : createTirionAdapter({ executablePath,
    workingDirectory: workspace, outputSchema: repairProposalOutputSchema });
  function baseline(scenario: "S01" | "S02") {
    const { scenarioId, result, totalAttemptedDeliveries, actualAcceptedNotificationCount, observedTimeoutCount, invariantViolations } =
      runNotificationRehearsal(scenario, defectiveNotificationWorker);
    return { scenarioId, result, totalAttemptedDeliveries, actualAcceptedNotificationCount, observedTimeoutCount,
      invariantViolations: invariantViolations.map((issue) => issue.replace(/^(Unexpected exception on invocation \d+):.*$/s, "$1")) };
  }
  const propose = trustedTestHost?.propose ?? adapter?.run;
  return {
    clock: systemClock,
    baseline: () => [baseline("S01"), baseline("S02")],
    async verify(id) {
      const { candidateId, verdict, repairVerified } = await verifyCandidate(workspace, id);
      return verificationSchema.parse({ candidateId, verdict, humanReviewStatus: repairVerified ? "awaiting-human-review" : "not-eligible" });
    },
    async inspectRepair(id) {
      const entry = await inspectRepairWorkflow(workspace, id);
      if (entry.status === "succeeded") return { status: "completed", outcome: project(entry) };
      if (entry.interrupted) return { status: "running", checkpoint: { omegaRunId: entry.omegaRunId, omegaTraceId: entry.omegaTraceId } };
      return { status: "failed", omegaRunId: entry.omegaRunId, omegaTraceId: entry.omegaTraceId };
    },
    async repair(id, { resume, remainingMs, signal }) {
      if (!propose) throw new Error("No live repair adapter configured");
      const bounded = AbortSignal.any([signal, AbortSignal.timeout(remainingMs)]);
      bounded.throwIfAborted();
      const host = { workspace, live: !trustedTestHost, provider: trustedTestHost?.provider ?? localProvider(), propose, signal: bounded };
      return project(await (resume ? resumeRepairWorkflow : startRepairWorkflow)(host, id));
    },
  };
}
