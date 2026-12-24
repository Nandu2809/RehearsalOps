import { expect, test, vi } from "vitest";
import { runProposalProvider } from "../../src/agent-health/proposal.js";
import { TirionAdapterError } from "../../src/integrations/tirion/process.js";

test("a reserved retry can recover a pre-launch failure", async () => {
  const attempt = vi.fn().mockRejectedValueOnce(new TirionAdapterError("spawn")).mockResolvedValue("receipt");
  await expect(runProposalProvider(attempt, undefined, 2)).resolves.toBe("receipt");
  expect(attempt).toHaveBeenCalledTimes(2);
});

test.each([
  ["timeout", "uncertain-external-effect"], ["security", "human-approval-required"],
  ["invalid-structured-result", "provider-result-rejected"], ["configuration", "configuration-required"],
] as const)("stops after %s", async (code, outcome) => {
  const attempt = vi.fn().mockRejectedValue(new TirionAdapterError(code));
  await expect(runProposalProvider(attempt, undefined, 2)).rejects.toThrow(outcome);
  expect(attempt).toHaveBeenCalledTimes(1);
});

test("the default budget permits one launch only", async () => {
  const attempt = vi.fn().mockRejectedValue(new TirionAdapterError("spawn"));
  await expect(runProposalProvider(attempt)).rejects.toThrow("provider-unavailable (attempt 1)");
  expect(attempt).toHaveBeenCalledTimes(1);
});

test("offline provider rehearsal detects recovery and stops unsafe replays", async () => {
  const { rehearseProvider } = await import("../../src/agent-health/rehearse.js");
  const rows = await rehearseProvider();
  expect(rows).toHaveLength(8);
  expect(rows.filter(row => !row.passed)).toEqual([]);
  expect(rows.filter(row => row.attempts > 1)).toEqual([expect.objectContaining({ fault: "spawn", budget: 2 })]);
});
