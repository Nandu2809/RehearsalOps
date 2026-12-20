import type { RepairHost } from "../../src/orchestrator/repair-workflow.js";
import type { TirionExecution } from "../../src/integrations/tirion/index.js";

export const mockProvider: NonNullable<RepairHost["provider"]> = {
  id: "offline-repair-test", supports: ["text"],
  async generate() { return { content: "I claim this repaired everything successfully." }; },
};

export async function mockProposal(prompt: string): Promise<TirionExecution> {
  const match = /Copy proposalId ([0-9a-f-]+) and sourceContentSha256 ([0-9a-f]{64}) exactly/.exec(prompt)!;
  return { answer: "mock structured answer", structuredOutput: {
    proposalId: match[1], sourceContentSha256: match[2],
    targetFixture: { path: "src/engine/notification-worker.ts", symbol: "defectiveNotificationWorker" }, scenarioIds: ["S01", "S02"],
    observedDefect: "S01 and S02 both accept two notifications instead of one",
    rootCauseExplanation: "The worker omits the idempotency key, so the service treats each retry as a new acceptance",
    proposedBoundedChange: { operation: "supply-delivery-idempotency-key", keyStrategy: "existing-notification-key-helper", timeoutBehavior: "preserve" },
    expectedReliabilityImprovement: "Expect one acceptance over two attempts in both scenarios without changing timeout counts",
    suggestedRegressionChecks: ["S01: two attempts, one acceptance, zero timeouts", "S02: two attempts, one acceptance, one timeout"],
  }, evidence: {
    schemaVersion: 1, sessionId: "sess_1234567890abcdef", exitCode: 0, exitClassification: "success", provider: "mock-tirion", effectiveModel: "mock",
    modelSteps: 1, providerRequestAttempts: 1, tokens: { input_tokens: 100, output_tokens: 50 },
    cost: { estimatedUsdMicros: null, subscriptionCoveredUsdMicros: null },
    startedAt: "2026-01-01T00:00:00.000Z", finishedAt: "2026-01-01T00:00:01.000Z", durationMs: 1000,
    security: { sandboxDegraded: false, approvalBypass: false, denyAllTools: true, noSubagents: true, noMemoryAutoSave: true,
      maxModelRequests: 2, maxOutputTokens: 512, tools: { calls: 0, successes: 0, errors: 0, denials: 0 },
      permissions: { mode: "fail-on-ask", auto_approved: 0, denied: 0 } },
  } };
}
