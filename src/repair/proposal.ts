import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { z } from "zod";
import { defectiveNotificationWorker } from "../engine/notification-worker.js";
import { runNotificationRehearsal } from "../engine/rehearsal.js";
import type { TirionExecution } from "../integrations/tirion/index.js";

const fixturePath = "src/engine/notification-worker.ts";
const fixtureName = "defectiveNotificationWorker";
const fixtureUrl = new URL(`../../${fixturePath}`, import.meta.url);
const scenarios = ["S01", "S02"] as const;
const regressionChecks = [
  "S01: two attempts, one acceptance, zero timeouts",
  "S02: two attempts, one acceptance, one timeout",
] as const;

// Every model-controlled field is closed vocabulary or a host-bound identifier.
// In particular, explanatory fields are readable choices, not free-form code or commands.
export const repairProposalSchema = z.strictObject({
  proposalId: z.string().refine((value) => z.uuid().safeParse(value).success),
  targetFixture: z.strictObject({ path: z.enum([fixturePath]), symbol: z.enum([fixtureName]) }),
  scenarioIds: z.array(z.enum(scenarios)).refine((ids) => ids.length === 2 && new Set(ids).size === 2),
  sourceContentSha256: z.string().refine((value) => /^[0-9a-f]{64}$/.test(value)),
  observedDefect: z.enum([
    "S01 and S02 both accept two notifications instead of one",
    "Duplicate acceptance occurs both with and without an acknowledgment timeout",
  ]),
  rootCauseExplanation: z.enum([
    "The worker omits the idempotency key, so the service treats each retry as a new acceptance",
    "The worker passes no stable key for the same notification across different job IDs",
  ]),
  proposedBoundedChange: z.strictObject({
    operation: z.enum(["supply-delivery-idempotency-key"]),
    keyStrategy: z.enum(["existing-notification-key-helper"]),
    timeoutBehavior: z.enum(["preserve"]),
  }),
  expectedReliabilityImprovement: z.enum([
    "Expect one acceptance over two attempts in both scenarios without changing timeout counts",
    "Expect duplicate acceptance to be suppressed while preserving the timeout-after-accept signal",
  ]),
  suggestedRegressionChecks: z.array(z.enum(regressionChecks))
    .refine((checks) => checks.length === 2 && new Set(checks).size === 2),
});

export type RepairProposal = z.infer<typeof repairProposalSchema>;

// The installed Tirion accepts enum, properties, items and additionalProperties, but not
// pattern/tuple keywords. Zod refinements enforce identifier formats and set membership locally.
export const repairProposalOutputSchema = z.toJSONSchema(repairProposalSchema);

export class RepairProposalError extends Error {
  readonly code: "fixture" | "invalid-proposal" | "stale-source" | "proposal-id";

  constructor(code: RepairProposalError["code"]) {
    super(`Repair proposal rejected: ${code}`);
    this.code = code;
    this.name = "RepairProposalError";
  }
}

// Match only the known synthetic declaration and its exact executable shape, allowing
// formatting differences. Never transmit the neighboring corrected fixture or arbitrary edits.
const defectiveDeclaration = /^export const defectiveNotificationWorker:\s*NotificationWorker\s*=\s*\(\s*service,\s*job,\s*timeoutAfterAccept,?\s*\)\s*=>\s*\{\s*service\.deliver\(job,\s*\{\s*timeoutAfterAccept\s*\}\);\s*\};$/m;
const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

type ProposalRunner = (prompt: string, options: { signal?: AbortSignal }) => Promise<TirionExecution>;

export async function generateRepairProposal(run: ProposalRunner, signal?: AbortSignal) {
  const bytes = await readFile(fixtureUrl);
  const source = defectiveDeclaration.exec(bytes.toString("utf8"))?.[0];
  if (!source) throw new RepairProposalError("fixture");
  const sourceContentSha256 = sha256(bytes);
  const proposalId = randomUUID();
  const baselineEvidence = scenarios.map((id) => runNotificationRehearsal(id, defectiveNotificationWorker));
  const prompt = [
    "Propose a review-only idempotency change to the synthetic defective notification worker. Do not apply it.",
    "Return only a JSON object matching the supplied output schema. Use both scenarios and both regression checks.",
    `Copy proposalId ${proposalId} and sourceContentSha256 ${sourceContentSha256} exactly. The hash covers the target file on disk.`,
    `Target fixture: ${fixturePath}, symbol ${fixtureName}.`,
    "Contract: deliver(job, { idempotencyKey?, timeoutAfterAccept? }) counts every attempt. A reused key for the same notification and order suppresses duplicate acceptance. A key conflict across logical identities is an error. Acceptance and key recording happen before a simulated acknowledgment timeout. The existing createNotificationKey(job) derives a key from notificationId, which is stable across retry job IDs.",
    "Actual defective worker declaration:",
    source,
    "Baseline evidence computed by executing the defective worker in isolated synthetic rehearsals:",
    JSON.stringify(baselineEvidence),
    "State improvements as expectations, not as verified outcomes. Do not include code, commands, extra fields, or other files.",
  ].join("\n\n");

  const execution = await run(prompt, { signal });
  const validated = repairProposalSchema.safeParse(execution.structuredOutput);
  if (!validated.success) throw new RepairProposalError("invalid-proposal");
  const proposal = validated.data;
  if (proposal.proposalId !== proposalId) throw new RepairProposalError("proposal-id");
  if (proposal.sourceContentSha256 !== sourceContentSha256 || sha256(await readFile(fixtureUrl)) !== sourceContentSha256) {
    throw new RepairProposalError("stale-source");
  }
  return { proposal, baselineEvidence, execution: execution.evidence, repairPerformed: false as const };
}
