import { compareBehavior, distinguish } from "../engine/intent.js";
import { strengthen } from "../engine/challenger.js";
import { simulate, standard } from "../engine/worlds.js";
import { createHash } from "node:crypto";
import { lstat, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { createRequire, stripTypeScriptTypes } from "node:module";
import { join, relative } from "node:path";
import { z } from "zod";
import type { NotificationWorker } from "../engine/notification-worker.js";
import type { NotificationRehearsalResult } from "../engine/rehearsal.js";
import { repairProposalSchema } from "./proposal.js";

const fixture = "src/engine/notification-worker.ts";
const oldLine = "  service.deliver(job, { timeoutAfterAccept });";
const newLine = "  service.deliver(job, { idempotencyKey: createNotificationKey(job), timeoutAfterAccept });";
const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const receipt = z.object({ proposal: repairProposalSchema, repairPerformed: z.literal(false), execution: z.object({
  sessionId: z.string().regex(/^sess_[a-f0-9]{4,64}$/), exitCode: z.literal(0), exitClassification: z.literal("success"),
}) });
const manifestSchema = z.strictObject({
  candidateId: z.uuid(), originalProposalId: z.uuid(), tirionSessionId: z.string(),
  originalSourceSha256: digest, candidateSourceSha256: digest,
  appliedOperation: repairProposalSchema.shape.proposedBoundedChange,
  changedLines: z.array(z.strictObject({ originalLine: z.int().positive(), candidateLine: z.int().positive(), before: z.string(), after: z.string() })).length(1),
  createdAt: z.iso.datetime(), applicationStatus: z.literal("applied"), verificationStatus: z.literal("pending"),
  candidateApplied: z.literal(true), repairVerified: z.literal(false), repairPerformed: z.literal(false),
});

async function checked(root: string, parts: string[], file: boolean) {
  let path = root;
  for (const [i, part] of parts.entries()) {
    const next = join(path, part);
    const info = await lstat(next);
    const valid = file && i === parts.length - 1 ? info.isFile() && info.nlink === 1 : info.isDirectory();
    if (!valid || info.isSymbolicLink() || relative(next, await realpath(next)) !== "") throw new Error("Unsafe verification path");
    path = next;
  }
  return path;
}

function reconstruct(original: Buffer) {
  const source = original.toString("utf8");
  const eol = source.includes("\r\n") ? "\r\n" : "\n";
  const lines = source.split(eol);
  const index = lines.indexOf(oldLine);
  const declaration = ["export const defectiveNotificationWorker: NotificationWorker = (", "  service,", "  job,",
    "  timeoutAfterAccept", ") => {", oldLine, "};"].join(eol);
  if (!Buffer.from(source).equals(original) || !source.endsWith(eol) || !source.includes(declaration) ||
      source.match(/\bdefectiveNotificationWorker\b/g)?.length !== 1 || index < 5 || lines.lastIndexOf(oldLine) !== index ||
      !source.startsWith(["import {", "  createNotificationKey,", "  type NotificationJob,", '} from "../contracts/notification.js";'].join(eol))) {
    throw new Error("Unexpected original source layout");
  }
  const trailing = lines.slice(index + 1, Math.min(index + 4, lines.length - 1));
  const hunk = [...lines.slice(index - 3, index).map((line) => ` ${line}`), `-${oldLine}`, `+${newLine}`, ...trailing.map((line) => ` ${line}`)];
  const range = `${index - 2},${4 + trailing.length}`;
  const diff = Buffer.from(`--- a/${fixture}\n+++ b/${fixture}\n@@ -${range} +${range} @@\n${hunk.join(eol)}${eol}`);
  lines[index] = newLine;
  return { expected: Buffer.from(lines.join(eol)), diff, change: { originalLine: index + 1, candidateLine: index + 1, before: oldLine, after: newLine } };
}

type Regression = { name: string; passed: boolean };
export function verificationViolations(baseline: NotificationRehearsalResult[], candidate: NotificationRehearsalResult[], regressions: Regression[]) {
  const issues: string[] = [];
  for (const [index, scenario] of (["S01", "S02"] as const).entries()) {
    for (const [kind, results, result, accepted] of [["baseline", baseline, "FAIL", 2], ["candidate", candidate, "PASS", 1]] as const) {
      const entry = results[index];
      const expectedViolations = kind === "baseline" ? ["Expected 1 accepted notification, got 2"] : [];
      if (entry?.scenarioId !== scenario || entry.result !== result || entry.totalAttemptedDeliveries !== 2 ||
          entry.expectedAcceptedNotificationCount !== 1 || entry.actualAcceptedNotificationCount !== accepted || entry.observedTimeoutCount !== index ||
          JSON.stringify(entry.invariantViolations) !== JSON.stringify(expectedViolations)) issues.push(`${kind} ${scenario} invariants failed`);
    }
  }
  return [...issues, ...regressions.filter((check) => !check.passed).map((check) => check.name)];
}

const load = createRequire(import.meta.url);
async function rehearse(runtime: string, original: Buffer, candidate: Buffer, root: string, extra?: unknown) {
  const temp = await mkdtemp(join(runtime, "repair-verification-"));
  try {
    await mkdir(join(temp, "engine"));
    await mkdir(join(temp, "contracts"));
    await writeFile(join(temp, "package.json"), '{"type":"module"}', { flag: "wx" });
    for (const [name, content] of [
      ["engine/baseline", original], ["engine/candidate", candidate],
      ...["contracts/notification", "engine/notification-service", "engine/rehearsal"].map((name) => [name, undefined] as const),
    ] as const) {
      const source = content ?? await readFile(await checked(root, ["src", ...`${name}.ts`.split("/")], true));
      await writeFile(join(temp, `${name}.js`), stripTypeScriptTypes(source.toString("utf8")), { flag: "wx" });
    }
    const baselineWorker: NotificationWorker = load(join(temp, "engine/baseline.js")).defectiveNotificationWorker;
    const worker: NotificationWorker = load(join(temp, "engine/candidate.js")).defectiveNotificationWorker;
    const { runNotificationRehearsal } = load(join(temp, "engine/rehearsal.js")) as typeof import("../engine/rehearsal.js");
    const { NotificationService, TimeoutAfterAcceptError } = load(join(temp, "engine/notification-service.js")) as typeof import("../engine/notification-service.js");
    const { NotificationJobSchema } = load(join(temp, "contracts/notification.js")) as typeof import("../contracts/notification.js");
    const scenarios = ["S01", "S02"] as const;
    const baselineResults = scenarios.map((id) => runNotificationRehearsal(id, baselineWorker));
    const candidateResults = scenarios.map((id) => runNotificationRehearsal(id, worker));
    const job = { jobId: "job-1", notificationId: "notification-1", orderId: "order-1" };
    const retry = { ...job, jobId: "job-2" };
    const checks: Regression[] = [];
    const check = (name: string, body: (service: InstanceType<typeof NotificationService>) => boolean) => {
      try { checks.push({ name, passed: body(new NotificationService()) }); }
      catch { checks.push({ name, passed: false }); }
    };
    check("different notifications", (service) => {
      worker(service, job, false);
      worker(service, { ...retry, notificationId: "notification-2" }, false);
      return service.getAttemptCount() === 2 && service.getAcceptedCount() === 2;
    });
    check("repeated delivery", (service) => {
      worker(service, job, false);
      worker(service, retry, false);
      return service.getAttemptCount() === 2 && service.getAcceptedCount() === 1;
    });
    check("conflicting idempotency key", (service) => {
      worker(service, job, false);
      try { worker(service, { ...retry, orderId: "other-order" }, false); }
      catch (error) { return error instanceof Error && error.message === "Idempotency key conflict" && service.getAttemptCount() === 2 && service.getAcceptedCount() === 1; }
      return false;
    });
    check("timeout behavior", (service) => {
      try { worker(service, job, true); }
      catch (error) {
        if (!(error instanceof TimeoutAfterAcceptError) || service.getAcceptedCount() !== 1) return false;
        worker(service, retry, false);
        return service.getAttemptCount() === 2 && service.getAcceptedCount() === 1;
      }
      return false;
    });
    check("invalid jobs rejected at schema boundary", (service) => {
      const invalid = [ { ...job, jobId: " " }, { ...job, orderId: null }, { ...job, notificationId: undefined } ];
      return invalid.every((input) => {
        const parsed = NotificationJobSchema.safeParse(input);
        if (!parsed.success) return true;
        worker(service, parsed.data, false);
        return false;
      }) && service.getAttemptCount() === 0;
    });
    const challenges = [1, 42, 65535].map(seed => exploreNotificationWorld(seed, worker));
    const experiments = simulate(standard, () => worker);
    const controls = simulate(standard, () => baselineWorker);
    return { baselineResults, candidateResults, regressionResults: checks, challenges, experiments, controls, strengthening: strengthen(worker),
      comparisons: compareBehavior(controls, experiments), hypotheses: distinguish(controls, experiments),
      requested: extra === undefined ? [] : simulate(extra, () => worker) };
  } finally { await rm(temp, { recursive: true, force: true }); }
}

export async function validateCandidateArtifacts(workspace: string, id: string) {
  if (!z.uuid().safeParse(id).success || id !== id.toLowerCase()) throw new Error("Invalid candidate ID");
  const root = await realpath(workspace);
  const read = async (...parts: string[]) => readFile(await checked(root, parts, true));
  const directory = ["runtime", "repair-candidates", id];
  const proposal = receipt.parse(JSON.parse((await read("runtime", "repair-proposals", `${id}.json`)).toString("utf8")));
  const manifest = manifestSchema.parse(JSON.parse((await read(...directory, "manifest.json")).toString("utf8")));
  if (proposal.proposal.proposalId !== id || manifest.candidateId !== id || manifest.originalProposalId !== id ||
      manifest.tirionSessionId !== proposal.execution.sessionId) throw new Error("Candidate proposal identity mismatch");
  const original = await read(...fixture.split("/"));
  const originalSourceSha256 = hash(original);
  if (originalSourceSha256 !== manifest.originalSourceSha256 || originalSourceSha256 !== proposal.proposal.sourceContentSha256) throw new Error("Stale original source");
  const candidate = await read(...directory, "notification-worker.ts");
  const candidateSourceSha256 = hash(candidate);
  if (candidateSourceSha256 !== manifest.candidateSourceSha256) throw new Error("Candidate source hash mismatch");
  const { expected, diff, change } = reconstruct(original);
  const recorded = manifest.changedLines[0]!;
  if (!candidate.equals(expected) || recorded.before !== change.before || recorded.after !== change.after ||
      recorded.originalLine !== change.originalLine || recorded.candidateLine !== change.candidateLine) throw new Error("Unexpected candidate transformation");
  if (!diff.equals(await read(...directory, "candidate.diff"))) throw new Error("Candidate diff mismatch");
  return { root, original, candidate, originalSourceSha256, candidateSourceSha256, sourceDiff: diff.toString("utf8"), manifest };
}

export async function verifyCandidate(workspace: string, id: string, extra?: unknown) {
  const startedAt = new Date().toISOString();
  const start = performance.now();
  const { root, original, candidate, originalSourceSha256, candidateSourceSha256 } = await validateCandidateArtifacts(workspace, id);
  const results = await rehearse(await checked(root, ["runtime"], false), original, candidate, root, extra);
  const invariantViolations = verificationViolations(results.baselineResults, results.candidateResults, results.regressionResults);
  if (results.comparisons.some(row => !row.passed)) invariantViolations.push("Behavior diverged from approved requirements");
  if (!results.strengthening.passed) invariantViolations.push("Independent boundary or mutation check failed");
  for (const world of results.challenges) {
    invariantViolations.push(...world.violations.map(reason => `Seed ${world.seed}: ${reason}`));
  }
  for (const row of [...results.experiments, ...results.requested]) if (!row.passed) invariantViolations.push("Failure model " + row.model);
  const passed = invariantViolations.length === 0;
  const report = { candidateId: id, originalSourceSha256, candidateSourceSha256, ...results, invariantViolations,
    startedAt, completedAt: new Date().toISOString(), durationMs: Math.round(performance.now() - start),
    verdict: passed ? "PASS" as const : "FAIL" as const,
    repairPerformed: passed, repairVerified: passed, scope: "synthetic fixture candidate" as const };
  return report;
}
import { exploreNotificationWorld } from "../engine/explore.js";
