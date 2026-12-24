import { rehearseAdvisory } from "../agent-health/advisory.js";
import { createHash } from "node:crypto";
import { validateCandidateArtifacts } from "../repair/verify.js";
import { experimentSchema } from "../engine/worlds.js";
import { rehearseProvider } from "../agent-health/rehearse.js";
import { verifyCandidate } from "../repair/verify.js";
import { compileReliabilityContract } from "./reliability.js";
import { createReceipt } from "./replay.js";

export async function certifyCandidate(root: string, candidateId: string, input: unknown) {
  const extra = (input as { version?: unknown } | null)?.version === 2 ? experimentSchema.parse(input) : undefined;
  const contract = extra ? undefined : compileReliabilityContract(input);
  const health = await rehearseProvider();
  const advisoryChecks = await rehearseAdvisory();
  const report = await verifyCandidate(root, candidateId, extra);
  const artifacts = await validateCandidateArtifacts(root, candidateId);
  if (artifacts.candidateSourceSha256 !== report.candidateSourceSha256) throw new Error("Candidate changed during rehearsal");
  const checks = contract ? contract.scenarios.flatMap(scenario => {
    const result = report.candidateResults.find(r => r.scenarioId === scenario);
    if (!result) throw new Error("Missing candidate scenario");
    return contract.evaluate(result);
  }) : report.requested.flatMap(row => row.checks.map(check => ({ ...check, model: row.model })));
  const { originalSourceSha256, candidateSourceSha256, baselineResults, candidateResults,
    regressionResults, challenges, invariantViolations } = report;
  const passed = report.repairVerified && advisoryChecks.every(r => r.passed) && health.every(r => r.passed) && checks.every(r => r.passed)
    && challenges.length === 3 && challenges.every(r => r.passed);
  return createReceipt({ fixture: "candidate", candidateId, contractDigest: contract?.digest ?? createHash("sha256").update(JSON.stringify(extra)).digest("hex"),
    contract: extra ?? input, diff: artifacts.sourceDiff, manifest: artifacts.manifest, requested: report.requested,
    originalSourceSha256, candidateSourceSha256, baselineResults, candidateResults, regressionResults,
    limitations:["Synthetic notification delivery", "Virtual scheduling", "Unsigned local replay", "No independent quality gate attached"],
    comparisons: report.comparisons, hypotheses: report.hypotheses,
    advisoryChecks, strengthening: report.strengthening, health, checks, challenges, invariantViolations, passed, experiments: report.experiments, controls: report.controls });
}

