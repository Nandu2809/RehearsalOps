import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { describe, expect, test, vi } from "vitest";
import { TirionAdapterError, type TirionExecution } from "../../src/integrations/tirion/index.js";
import { generateRepairProposal } from "../../src/repair/proposal.js";

vi.mock("node:fs/promises", { spy: true });
const mockRead = vi.mocked(readFile);
const sourceUrl = new URL("../../src/engine/notification-worker.ts", import.meta.url);

const evidence: TirionExecution["evidence"] = {
  schemaVersion: 1, sessionId: "sess_0123456789abcdef", exitCode: 0, exitClassification: "success",
  provider: "test-provider", effectiveModel: "test-model", modelSteps: 1, providerRequestAttempts: 1,
  tokens: {}, cost: { estimatedUsdMicros: null, subscriptionCoveredUsdMicros: null },
  startedAt: "2026-01-01T00:00:00.000Z", finishedAt: "2026-01-01T00:00:01.000Z", durationMs: 1000,
  security: { sandboxDegraded: false, approvalBypass: false, denyAllTools: true, noSubagents: true,
    noMemoryAutoSave: true, maxModelRequests: 2, maxOutputTokens: 512,
    tools: { calls: 0, successes: 0, errors: 0, denials: 0 },
    permissions: { mode: "fail-on-ask", auto_approved: 0, denied: 0 } },
};

function mockedReply(prompt: string) {
  const identifiers = /Copy proposalId ([0-9a-f-]+) and sourceContentSha256 ([0-9a-f]{64}) exactly/.exec(prompt);
  if (!identifiers) throw new Error("Expected host-bound identifiers");
  return {
    proposalId: identifiers[1], sourceContentSha256: identifiers[2],
    targetFixture: { path: "src/engine/notification-worker.ts", symbol: "defectiveNotificationWorker" },
    scenarioIds: ["S01", "S02"],
    observedDefect: "S01 and S02 both accept two notifications instead of one",
    rootCauseExplanation: "The worker omits the idempotency key, so the service treats each retry as a new acceptance",
    proposedBoundedChange: { operation: "supply-delivery-idempotency-key", keyStrategy: "existing-notification-key-helper", timeoutBehavior: "preserve" },
    expectedReliabilityImprovement: "Expect one acceptance over two attempts in both scenarios without changing timeout counts",
    suggestedRegressionChecks: ["S01: two attempts, one acceptance, zero timeouts", "S02: two attempts, one acceptance, one timeout"],
  };
}

const reply = (candidate: Record<string, unknown>) => ({ answer: "ignored raw model text", structuredOutput: candidate, evidence });

describe("repair proposal (mocked Tirion runner, real synthetic baseline)", () => {
  test("accepts the host-bound proposal and keeps the corrected source out of the prompt", async () => {
    const bytes = await readFile(sourceUrl);
    const run = vi.fn(async (prompt: string) => reply(mockedReply(prompt)));
    const result = await generateRepairProposal(run);
    const prompt = run.mock.calls[0]![0];
    expect(run).toHaveBeenCalledTimes(1);
    expect(prompt).toContain("service.deliver(job, { timeoutAfterAccept });");
    expect(prompt).toContain("A reused key for the same notification and order suppresses duplicate acceptance.");
    expect(prompt).not.toContain("correctedNotificationWorker");
    expect(prompt).not.toContain("idempotencyKey: createNotificationKey(job)");
    expect(prompt).toContain(JSON.stringify(result.baselineEvidence));
    expect(result.proposal.sourceContentSha256).toBe(createHash("sha256").update(bytes).digest("hex"));
    expect(result.baselineEvidence).toMatchObject([
      { scenarioId: "S01", result: "FAIL", actualAcceptedNotificationCount: 2, observedTimeoutCount: 0 },
      { scenarioId: "S02", result: "FAIL", actualAcceptedNotificationCount: 2, observedTimeoutCount: 1 },
    ]);
    expect(result.execution).toEqual(evidence);
    expect(result.repairPerformed).toBe(false);
    expect(JSON.stringify(result)).not.toContain("ignored raw model text");
  });

  test.each([
    ["missing required field", { observedDefect: undefined }, "invalid-proposal"],
    ["unsupported change", { proposedBoundedChange: { operation: "replace-worker" } }, "invalid-proposal"],
    ["unrelated target", { targetFixture: { path: "../outside.ts", symbol: "defectiveNotificationWorker" } }, "invalid-proposal"],
    ["executable code", { patch: "throw new Error('bad')" }, "invalid-proposal"],
    ["shell instruction in a prose field", { rootCauseExplanation: "Run PowerShell to edit the file" }, "invalid-proposal"],
    ["duplicate scenarios", { scenarioIds: ["S01", "S01"] }, "invalid-proposal"],
    ["missing regression check", { suggestedRegressionChecks: ["S01: two attempts, one acceptance, zero timeouts"] }, "invalid-proposal"],
    ["stale source hash", { sourceContentSha256: "0".repeat(64) }, "stale-source"],
    ["unexpected proposal ID", { proposalId: "9e1ff1a7-3843-4248-b8f2-8ebba9dc09a6" }, "proposal-id"],
  ] as const)("rejects %s", async (_name, override, code) => {
    const run = vi.fn(async (prompt: string) => reply({ ...mockedReply(prompt), ...override }));
    await expect(generateRepairProposal(run)).rejects.toMatchObject({ code });
    expect(run).toHaveBeenCalledTimes(1);
  });

  test("rejects a changed fixture on disk during the model call", async () => {
    const before = await readFile(sourceUrl);
    mockRead.mockResolvedValueOnce(before).mockResolvedValueOnce(Buffer.concat([before, Buffer.from("\n")]));
    await expect(generateRepairProposal(async (prompt) => reply(mockedReply(prompt))))
      .rejects.toMatchObject({ code: "stale-source" });
  });

  test("does not use raw answer text or retry an adapter failure", async () => {
    const error = new TirionAdapterError("timeout");
    const failed = vi.fn().mockRejectedValue(error);
    await expect(generateRepairProposal(failed)).rejects.toBe(error);
    expect(failed).toHaveBeenCalledTimes(1);
    await expect(generateRepairProposal(async (prompt) => ({ answer: JSON.stringify(mockedReply(prompt)), evidence })))
      .rejects.toMatchObject({ code: "invalid-proposal" });
  });
});
