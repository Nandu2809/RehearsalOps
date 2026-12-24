import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { mkdir, mkdtemp, readFile, rm, writeFile, copyFile } from "node:fs/promises";
import { join, dirname } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { applySavedRepairProposal } from "../../src/repair/candidate.js";
import { verificationViolations, verifyCandidate } from "../../src/repair/verify.js";

const workspace = fileURLToPath(new URL("../../", import.meta.url));
const id = "d81bcd4b-19c7-4012-9c2d-5cf2a58d8b4d";
const fixture = "src/engine/notification-worker.ts";
const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
let root: string;
let directory: string;
let manifest: Awaited<ReturnType<typeof applySavedRepairProposal>>;

beforeEach(async () => {
  await mkdir(join(workspace, "runtime"), { recursive: true });
  root = await mkdtemp(join(workspace, "runtime", "verify-test-"));
  directory = join(root, "runtime", "repair-candidates", id);
  for (const path of [fixture, "src/contracts/notification.ts", "src/engine/notification-service.ts", "src/engine/rehearsal.ts"]) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await copyFile(join(workspace, path), join(root, path));
  }
  await mkdir(join(root, "runtime", "repair-proposals"), { recursive: true });
  await writeFile(join(root, "runtime", "repair-proposals", `${id}.json`), JSON.stringify({
    repairPerformed: false, execution: { sessionId: "sess_0123456789abcdef", exitCode: 0, exitClassification: "success" },
    proposal: {
      proposalId: id, targetFixture: { path: fixture, symbol: "defectiveNotificationWorker" }, scenarioIds: ["S01", "S02"],
      sourceContentSha256: hash(await readFile(join(root, fixture))),
      observedDefect: "S01 and S02 both accept two notifications instead of one",
      rootCauseExplanation: "The worker omits the idempotency key, so the service treats each retry as a new acceptance",
      proposedBoundedChange: { operation: "supply-delivery-idempotency-key", keyStrategy: "existing-notification-key-helper", timeoutBehavior: "preserve" },
      expectedReliabilityImprovement: "Expect one acceptance over two attempts in both scenarios without changing timeout counts",
      suggestedRegressionChecks: ["S01: two attempts, one acceptance, zero timeouts", "S02: two attempts, one acceptance, one timeout"],
    },
  }));
  manifest = await applySavedRepairProposal(root, id);
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

async function changeManifest(fields: Record<string, unknown>) {
  await writeFile(join(directory, "manifest.json"), JSON.stringify({ ...manifest, ...fields }));
}

describe("independent candidate verification (synthetic fixtures, no models)", () => {
  test("executes both modified and original defective symbols and reports real results", async () => {
    const original = await readFile(join(root, fixture));
    const report = await verifyCandidate(root, id);
    expect(report).toMatchObject({ verdict: "PASS", repairPerformed: true, repairVerified: true, invariantViolations: [] });
    expect(report.durationMs).toBeGreaterThanOrEqual(0);
    expect(Date.parse(report.completedAt)).toBeGreaterThanOrEqual(Date.parse(report.startedAt));
    expect(report.baselineResults.map((r) => [r.result, r.actualAcceptedNotificationCount, r.observedTimeoutCount])).toEqual([["FAIL", 2, 0], ["FAIL", 2, 1]]);
    expect(report.candidateResults.map((r) => [r.result, r.actualAcceptedNotificationCount, r.observedTimeoutCount])).toEqual([["PASS", 1, 0], ["PASS", 1, 1]]);
    expect(report.regressionResults).toHaveLength(5);
    expect(report.regressionResults.every(({ passed }) => passed)).toBe(true);
    expect(await readFile(join(root, fixture))).toEqual(original);
    expect(JSON.parse(await readFile(join(directory, "manifest.json"), "utf8"))).toEqual(manifest);
    report.candidateResults[1]!.observedTimeoutCount = 0;
    report.regressionResults[0]!.passed = false;
    expect(verificationViolations(report.baselineResults, report.candidateResults, report.regressionResults))
      .toEqual(["candidate S02 invariants failed", "different notifications"]);
  });

  test.each([false, true])("rejects candidate tampering (manifest hash rewritten: %s)", async (rewrite) => {
    const path = join(directory, "notification-worker.ts");
    const tampered = Buffer.concat([await readFile(path), Buffer.from('\nthrow new Error("must never execute");\n')]);
    await writeFile(path, tampered);
    if (rewrite) await changeManifest({ candidateSourceSha256: hash(tampered) });
    await expect(verifyCandidate(root, id)).rejects.toThrow(rewrite ? "Unexpected candidate transformation" : "Candidate source hash mismatch");
  });

  test.each(["candidate.diff", "manifest.json", "notification-worker.ts"])("rejects missing %s", async (name) => {
    await rm(join(directory, name));
    await expect(verifyCandidate(root, id)).rejects.toMatchObject({ code: "ENOENT" });
  });

  test("rejects stale original and invalid candidate IDs", async () => {
    await expect(verifyCandidate(root, "../outside")).rejects.toThrow("Invalid candidate ID");
    await writeFile(join(root, fixture), "stale");
    await expect(verifyCandidate(root, id)).rejects.toThrow("Stale original source");
  });

  test("rejects forged identity and unsupported manifest operations", async () => {
    await changeManifest({ tirionSessionId: "sess_deadbeef" });
    await expect(verifyCandidate(root, id)).rejects.toThrow("Candidate proposal identity mismatch");
    await changeManifest({ appliedOperation: { ...manifest.appliedOperation, timeoutBehavior: "remove" } });
    await expect(verifyCandidate(root, id)).rejects.toBeInstanceOf(Error);
  });

  test("rejects a forged diff even when the candidate bytes are correct", async () => {
    await writeFile(join(directory, "candidate.diff"), "forged");
    await expect(verifyCandidate(root, id)).rejects.toThrow("Candidate diff mismatch");
  });
});

import { certifyCandidate } from "../../src/contracts/certificate.js";
import { verifyReceipt } from "../../src/contracts/replay.js";

test("candidate certificate replays and rejects modified evidence or developer intent", async () => {
  const contract = JSON.parse(await readFile(join(workspace, "reliability-contracts/notification-v1.json"), "utf8"));
  const receipt = await certifyCandidate(root, id, contract);
  expect(receipt.evaluation.passed).toBe(true);
  expect(receipt.evaluation.checks).toHaveLength(6);
  expect(receipt.evaluation.health).toHaveLength(8);
  expect(receipt.evaluation.challenges.map(r => r.seed)).toEqual([1, 42, 65535]);
  const replay = await certifyCandidate(root, id, contract);
  verifyReceipt(JSON.parse(JSON.stringify(receipt)), replay);
  const changed = await certifyCandidate(root, id, { ...contract, scenarios: ["S01"] });
  expect(() => verifyReceipt(receipt, changed)).toThrow("differs");
  receipt.evaluation.challenges[0]!.trace[0]!.outcome = "forged";
  expect(() => verifyReceipt(receipt, replay)).toThrow("differs");
});

import { evidenceStatus } from "../../src/contracts/status.js";
test("freshness separates unavailable, incompatible, invalid and stale from current", async () => {
  const input = JSON.parse(await readFile(join(workspace, "reliability-contracts/notification-v2.json"), "utf8"));
  const fresh = await certifyCandidate(root, id, input);
  const copy = JSON.parse(JSON.stringify(fresh));
  expect(evidenceStatus(copy, fresh)).toMatchObject({ state: "CURRENT", passed: true });
  expect(evidenceStatus(undefined, fresh).state).toBe("UNAVAILABLE");
  expect(evidenceStatus({ receiptVersion: 3 }, fresh).state).toBe("INCOMPATIBLE");
  expect(evidenceStatus({ ...copy, nodeVersion: "different" }, fresh)).toEqual({ state: "STALE", reasons: ["nodeVersion"] });
  copy.evaluation.passed = false;
  expect(evidenceStatus(copy, fresh).state).toBe("INVALID");
});

import { releaseGate, requiredChecks } from "../../src/engine/release.js";
test("release requires independently supplied checks bound to this exact receipt", async () => {
  const input = JSON.parse(await readFile(join(workspace,"reliability-contracts/notification-v2.json"),"utf8"));
  const receipt = await certifyCandidate(root,id,input);
  const gate = await releaseGate(root,id,input,receipt);
  expect(gate.verdict).toBe("BLOCKED");
  expect(gate.missing).toContain("sonar");
  const checks = gate.required.map(suite => ({suite, candidate:gate.candidateSourceSha256, revision:gate.revision,
    result:"PASS", reference:"mock-host", receipt:gate.binding}));
  expect((await releaseGate(root,id,input,receipt,checks)).verdict).toBe("PASS");
  checks[0].result = "INCONCLUSIVE";
  expect((await releaseGate(root,id,input,receipt,checks)).verdict).toBe("INCONCLUSIVE");
  checks[0].result = "FAIL";
  expect((await releaseGate(root,id,input,receipt,checks)).verdict).toBe("FAIL");
  checks[0].receipt = "0".repeat(64);
  expect((await releaseGate(root,id,input,receipt,checks)).verdict).toBe("BLOCKED");
});
test("risk policy is additive and conservative on unknown paths", () => {
  expect(requiredChecks(["frontend/auth.ts"]).required).toEqual(expect.arrayContaining(["security-review","frontend","sonar"]));
  expect(requiredChecks([]).required).toContain("consistency");
  expect(requiredChecks(["worker.ts"],{worker:["frontend"]}).required).toEqual(expect.arrayContaining(["frontend","human-review"]));
  expect(() => requiredChecks(["worker.ts"],{worker:["skip"]})).toThrow();
});
