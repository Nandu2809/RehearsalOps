import { TirionAdapterError } from "../integrations/tirion/process.js";
import { runProposalProvider } from "./proposal.js";

// Each second call succeeds, so an unsafe replay becomes a visible test failure.
const faults = [
  ["spawn", 2, "recovered"], ["spawn", 1, "provider-unavailable"],
  ["timeout", 2, "uncertain-external-effect"], ["cancelled", 2, "uncertain-external-effect"],
  ["io", 2, "uncertain-external-effect"], ["security", 2, "human-approval-required"],
  ["configuration", 2, "configuration-required"], ["invalid-structured-result", 2, "provider-result-rejected"],
] as const;

export async function rehearseProvider() {
  const results = [];
  for (const [fault, budget, expected] of faults) {
    let attempts = 0;
    let outcome: string;
    try {
      outcome = await runProposalProvider(async () => {
        if (++attempts === 1) throw new TirionAdapterError(fault);
        return "recovered";
      }, undefined, budget);
    } catch (error) {
      outcome = error instanceof Error ? /^Proposal provider: ([a-z-]+) /.exec(error.message)?.[1] ?? "unknown" : "unknown";
    }
    results.push({ fault, budget, attempts, outcome, passed: outcome === expected && attempts === (expected === "recovered" ? 2 : 1) });
  }
  return results;
}
