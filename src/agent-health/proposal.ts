import { TirionAdapterError } from "../integrations/tirion/process.js";

export function assessProviderFailure(error: unknown) {
  if (!(error instanceof TirionAdapterError)) return "inconclusive";
  switch (error.code) {
    case "spawn": return "provider-unavailable";
    case "timeout":
    case "io":
    case "cancelled": return "uncertain-external-effect";
    case "security": return "human-approval-required";
    case "configuration":
    case "invalid-prompt": return "configuration-required";
    default: return "provider-result-rejected";
  }
}

/** A spawn failure can be retried only when the host has independently
 * reserved a second attempt. Every other outcome stops immediately. */
export async function runProposalProvider<T>(
  attempt: () => Promise<T>, signal?: AbortSignal, reservedAttempts: 1 | 2 = 1,
): Promise<T> {
  if (reservedAttempts !== 1 && reservedAttempts !== 2) throw new Error("Invalid provider attempt budget");
  for (let index = 1; ; index++) {
    signal?.throwIfAborted();
    try {
      return await attempt();
    } catch (error) {
      const outcome = assessProviderFailure(error);
      if (outcome === "provider-unavailable" && index < reservedAttempts) continue;
      throw new Error(`Proposal provider: ${outcome} (attempt ${index})`);
    }
  }
}
