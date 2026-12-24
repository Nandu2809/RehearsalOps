import { createHash } from "node:crypto";
import { z } from "zod";
import { certifyCandidate } from "../contracts/certificate.js";
import { evidenceStatus } from "../contracts/status.js";

const suites = ["build","regression","sonar","human-review","frontend","security-review","consistency"] as const;
const suite = z.enum(suites);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const evidence = z.strictObject({ suite, candidate: digest, revision: z.string().regex(/^[a-f0-9]{40}$/),
  result: z.enum(["PASS","FAIL","INCONCLUSIVE"]), reference: z.string().regex(/^[A-Za-z0-9._-]{1,128}$/) });
const categories = ["docs","frontend","logic","worker","database","authentication","unknown"] as const;
const policy = z.partialRecord(z.enum(categories), z.array(suite).max(suites.length));
export function requiredChecks(paths: string[], additions: unknown = {}) {
  const extra = policy.parse(additions);
  const required = new Set<z.infer<typeof suite>>(["build","regression","sonar","human-review"]);
  const risks = new Set<typeof categories[number]>();
  for (const path of paths.length ? paths : [""]) {
    const names: typeof categories[number][] = [];
    if (/^docs\/[^\\]+\.md$|^README\.md$/.test(path)) names.push("docs");
    if (/^frontend\//.test(path)) names.push("frontend");
    if (/auth|security|permission|session/i.test(path)) names.push("authentication");
    if (/database|sqlite|migration|transaction|storage/i.test(path)) names.push("database");
    if (/worker|queue|retry|scheduler/i.test(path)) names.push("worker");
    if (!names.length) names.push(/\.[cm]?[jt]sx?$/.test(path) ? "logic" : "unknown");
    for (const name of names) {
      risks.add(name);
      if (name === "frontend" || name === "unknown") required.add("frontend");
      if (name === "authentication" || name === "unknown") required.add("security-review");
      if (name === "database" || name === "unknown") required.add("consistency");
      for (const check of extra[name] ?? []) required.add(check);
    }
  }
  return { risks: [...risks].sort(), required: [...required].sort() };
}

// Only a trusted host may supply external checks. No fields from a submitted
// proposal or saved receipt are used as independent quality or review evidence.
export async function releaseGate(root: string, id: string, input: unknown, saved: unknown,
  verifiedChecks: unknown = [], additions: unknown = {}) {
  const current = await certifyCandidate(root, id, input);
  const status = evidenceStatus(saved, current);
  const plan = requiredChecks(["src/engine/notification-worker.ts"], additions);
  const { candidateSourceSha256, passed, strengthening } = current.evaluation;
  const binding = createHash("sha256").update(JSON.stringify(current)).digest("hex");
  const records = z.array(evidence.extend({ receipt: digest })).max(32).parse(verifiedChecks);
  const missing: string[] = [], failed: string[] = [], uncertain: string[] = [];
  if (!passed || !strengthening.passed) failed.push("candidate verification");
  if (status.state !== "CURRENT") missing.push("current receipt");
  for (const check of plan.required) {
    const matches = records.filter(r => r.suite === check && r.revision === current.revision &&
      r.candidate === candidateSourceSha256 && r.receipt === binding);
    if (!matches.length) missing.push(check);
    else if (matches.some(r => r.result === "FAIL")) failed.push(check);
    else if (matches.length !== 1 || matches[0].result !== "PASS") uncertain.push(check);
  }
  const verdict = failed.length ? "FAIL" : missing.length ? "BLOCKED" : uncertain.length ? "INCONCLUSIVE" : "PASS";
  return { verdict, status, ...plan, missing, failed, uncertain, binding, revision:current.revision, candidateSourceSha256 };
}
