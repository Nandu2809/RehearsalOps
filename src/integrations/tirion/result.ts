import { z } from "zod";
import { TirionAdapterError } from "./process.js";

const count = z.number().int().nonnegative();
const availableCount = count.nullish();
const identity = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,199}$/);
const usageCounts = z.object({
  input_tokens: availableCount,
  output_tokens: availableCount,
  reasoning_output_tokens: availableCount,
  cached_input_tokens: availableCount,
  cache_write_input_tokens: availableCount,
  cache_write_1h_input_tokens: availableCount,
  separate_cache_create_tokens: availableCount,
  estimated_usd_micros: availableCount,
  subscription_covered_usd_micros: availableCount,
  provider_request_attempts: availableCount,
});

// Validate the version-1 success receipt, not optional details from failed sessions.
const receiptSchema = z.object({
  schema_version: z.literal(1),
  session_id: z.string().regex(/^sess_[a-f0-9]{4,64}$/),
  outcome: z.object({ status: z.string() }),
  exit_code: count,
  exit_classification: z.string(),
  final_text: z.string().trim().nullish(),
  structured_output: z.unknown().optional(),
  structured_output_error: z.unknown().optional(),
  tools: z.strictObject({ calls: count, successes: count, errors: count, denials: count }),
  permissions: z.strictObject({ mode: z.string(), auto_approved: count, denied: count }),
  provider: identity,
  effective_model: identity,
  model_steps: count,
  sandbox_degraded: z.boolean(),
  approval_bypass: z.boolean(),
  effective_restrictions: z.object({
    deny_patterns: z.array(z.string()),
    no_subagents: z.boolean(),
    no_memory_auto_save: z.boolean(),
    max_model_requests: count,
    max_output_tokens: count,
  }),
  usage: z.object({ turn: usageCounts.nullish(), session: usageCounts.nullish() }).optional(),
});

export function validateResult(stdout: string, exitCode: number, requireStructuredOutput: boolean) {
  let parsed: unknown;
  try { parsed = JSON.parse(stdout); } catch { throw new TirionAdapterError("invalid-json"); }
  const result = receiptSchema.safeParse(parsed);
  if (!result.success) {
    const field = result.error.issues[0]?.path[0];
    // Expose only a known top-level field name, never received values or unknown keys.
    throw new TirionAdapterError("invalid-result", typeof field === "string" && Object.hasOwn(receiptSchema.shape, field)
      ? field : undefined);
  }
  const r = result.data;
  if (exitCode !== 0 || r.exit_code !== exitCode || r.outcome.status !== "completed" ||
      r.exit_classification !== "success") throw new TirionAdapterError("exit");
  const limits = r.effective_restrictions;
  if (r.sandbox_degraded || r.approval_bypass || Object.values(r.tools).some((n) => n !== 0) ||
      r.permissions.mode !== "fail-on-ask" || r.permissions.auto_approved !== 0 || r.permissions.denied !== 0 ||
      !limits.deny_patterns.includes("*") || !limits.no_subagents || !limits.no_memory_auto_save ||
      limits.max_model_requests < 1 || limits.max_model_requests > 2 || r.model_steps < 1 ||
      r.model_steps > limits.max_model_requests || limits.max_output_tokens < 1 || limits.max_output_tokens > 512) {
    throw new TirionAdapterError("security");
  }
  // A fresh adapter session runs one prompt. Prefer its turn usage; never add turn and session totals together.
  const { estimated_usd_micros, subscription_covered_usd_micros, provider_request_attempts, ...tokens } =
    r.usage?.turn ?? r.usage?.session ?? {};
  const structured = requireStructuredOutput ? z.record(z.string(), z.unknown()).safeParse(r.structured_output) : undefined;
  if (requireStructuredOutput && (!structured?.success || r.structured_output_error != null)) {
    throw new TirionAdapterError("invalid-structured-result");
  }
  if (!requireStructuredOutput && !r.final_text) throw new TirionAdapterError("invalid-result");
  return {
    answer: r.final_text ?? "",
    structuredOutput: structured?.data,
    evidence: {
      schemaVersion: r.schema_version,
      sessionId: r.session_id,
      exitCode,
      exitClassification: "success" as const,
      provider: r.provider,
      effectiveModel: r.effective_model,
      modelSteps: r.model_steps,
      providerRequestAttempts: provider_request_attempts ?? null,
      tokens,
      cost: {
        estimatedUsdMicros: estimated_usd_micros ?? null,
        subscriptionCoveredUsdMicros: subscription_covered_usd_micros ?? null,
      },
      security: {
        sandboxDegraded: r.sandbox_degraded,
        approvalBypass: r.approval_bypass,
        tools: r.tools,
        permissions: r.permissions,
        denyAllTools: true,
        noSubagents: limits.no_subagents,
        noMemoryAutoSave: limits.no_memory_auto_save,
        maxModelRequests: limits.max_model_requests,
        maxOutputTokens: limits.max_output_tokens,
      },
    },
  };
}
