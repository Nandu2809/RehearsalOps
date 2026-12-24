import { fork } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { copyFile, mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { inspectRepairWorkflow, resumeRepairWorkflow, startRepairWorkflow, type RepairHost } from "../../src/orchestrator/repair-workflow.js";
import { applySavedRepairProposal } from "../../src/repair/candidate.js";
import { verifyCandidate } from "../../src/repair/verify.js";
import { mockProposal, mockProvider } from "../fixtures/mock-repair.js";

const workspace = fileURLToPath(new URL("../../", import.meta.url));
let root: string;
let id: string;
let host: RepairHost;
beforeEach(async () => {
  await mkdir(join(workspace, "runtime"), { recursive: true });
  root = await mkdtemp(join(workspace, "runtime", "omega-repair-test-"));
  id = randomUUID();
  host = { workspace: root, provider: mockProvider, propose: vi.fn(mockProposal) };
  for (const path of ["src/engine/notification-worker.ts", "src/engine/notification-service.ts", "src/engine/rehearsal.ts", "src/contracts/notification.ts"]) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await copyFile(join(workspace, path), join(root, path));
  }
});
afterEach(async () => rm(root, { recursive: true, force: true }));

function verifyEvidence(verdict: "PASS" | "FAIL") {
  return { evidence: { verification: { verdict, repairPerformed: verdict === "PASS", repairVerified: verdict === "PASS",
    humanReviewStatus: verdict === "PASS" ? "awaiting-human-review" : "not-eligible" } } };
}

describe("native Omega repair integration (mock advisory provider and mocked Tirion, real candidate execution)", () => {
  test("runs all stages and stores a verified candidate for human review", async () => {
    const report = await startRepairWorkflow(host, id);
    expect(report).toMatchObject(verifyEvidence("PASS"));
    expect(report.checkpointHistory.at(-1)?.completedNodeIds).toEqual([
      "input", "validate", "baseline", "diagnosis", "propose", "validate-proposal", "apply", "verify", "review", "report",
    ]);
    expect(host.propose).toHaveBeenCalledTimes(1);
    const [candidateId] = await readdir(join(root, "runtime", "repair-candidates"));
    await expect(applySavedRepairProposal(root, candidateId!)).rejects.toMatchObject({ code: "candidate-exists" });
    await expect(resumeRepairWorkflow(host, id)).rejects.toThrow("already completed");
    expect(await inspectRepairWorkflow(root, id)).toMatchObject(verifyEvidence("PASS"));
  }, 30_000);

  test.each(["Tirion failure", "invalid proposal"])("stops on %s", async (mode) => {
    host.propose = vi.fn(async (prompt) => {
      if (mode === "Tirion failure") throw new Error("synthetic Tirion failure");
      return { ...await mockProposal(prompt), structuredOutput: { invalid: true } };
    });
    await expect(startRepairWorkflow(host, id)).rejects.toThrow("at propose");
    expect(host.propose).toHaveBeenCalledTimes(1);
    await expect(readdir(join(root, "runtime", "repair-candidates"))).rejects.toMatchObject({ code: "ENOENT" });
  });

  test("rejects a candidate whose source was tampered with before independent verification", async () => {
    host.onEvent = async (event) => {
      if (event.kind !== "workflow.step.started" || event.nodeId !== "verify") return;
      const parent = join(root, "runtime", "repair-candidates");
      const [candidateId] = await readdir(parent);
      await writeFile(join(parent, candidateId!, "notification-worker.ts"), "invalid candidate");
    };
    await expect(startRepairWorkflow(host, id)).rejects.toThrow("at verify");
  });

  test("deterministic failure defeats a false AI success claim", async () => {
    host.verify = async (...args) => {
      const evidence = await verifyCandidate(...args);
      evidence.candidateResults[1]!.observedTimeoutCount = 0;
      return evidence;
    };
    const report = await startRepairWorkflow(host, id);
    expect(report).toMatchObject({ ...verifyEvidence("FAIL"), evidence: {
      ...verifyEvidence("FAIL").evidence, advisoryReview: "I claim this repaired everything successfully.",
    } });
  });

  test.each(["recover", "uncertain"])("handles forced child termination: %s", async (mode) => {
    const child = fork(fileURLToPath(new URL("../fixtures/repair-crash-child.ts", import.meta.url)), [root, id, mode],
      { execArgv: [], silent: true });
    child.stdout!.resume();
    child.stderr!.resume();
    const exit = once(child, "exit");
    const bounded = AbortSignal.timeout(60_000);
    let before;
    try {
      const [message] = await once(child, "message", { signal: bounded });
      expect(message).toBe("ready");
      before = await inspectRepairWorkflow(root, id);
      expect(before.checkpointHistory.at(-1)?.nextNodeIds).toEqual([mode === "recover" ? "apply" : "propose"]);
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
      await exit;
    }
    expect(child.signalCode).toBe("SIGKILL");
    if (mode === "uncertain") {
      await expect(resumeRepairWorkflow(host, id)).rejects.toThrow("Uncertain propose outcome");
    } else {
      await expect(resumeRepairWorkflow({ ...host, policy: { ...rulesPolicy, advisory: "local", maxRequests: 4 } }, id))
        .rejects.toThrow("Repair policy changed since checkpoint");
      const report = await resumeRepairWorkflow(host, id);
      expect(report).toMatchObject(verifyEvidence("PASS"));
      expect(report.omegaRunId).toBe(before.omegaRunId);
      expect(report.executionId).not.toBe(before.omegaRunId);
      expect(report.checkpointHistory.slice(0, before.checkpointHistory.length).map(({ id }) => id))
        .toEqual(before.checkpointHistory.map(({ id }) => id));
    }
    expect(host.propose).not.toHaveBeenCalled();
  }, 80_000);
});

import { TirionAdapterError } from "../../src/integrations/tirion/process.js";

test("reserved pre-launch retry preserves proposal identity and verifies the candidate", async () => {
  const propose = vi.fn(mockProposal).mockRejectedValueOnce(new TirionAdapterError("spawn"));
  const report = await startRepairWorkflow({ ...host, propose, reservedProposalAttempts: 2 }, id);
  expect(report).toMatchObject(verifyEvidence("PASS"));
  expect(propose).toHaveBeenCalledTimes(2);
  expect(propose.mock.calls[0]![0]).toBe(propose.mock.calls[1]![0]);
});

test("uncertain proposal cannot consume a retry or be replayed on resume", async () => {
  const propose = vi.fn(mockProposal).mockRejectedValueOnce(new TirionAdapterError("timeout"));
  const reserved = { ...host, propose, reservedProposalAttempts: 2 as const };
  await expect(startRepairWorkflow(reserved, id)).rejects.toThrow(/at propose/);
  await expect(resumeRepairWorkflow(reserved, id)).rejects.toThrow(/Uncertain propose|not resumable/);
  expect(propose).toHaveBeenCalledTimes(1);
});

test("proposal diagnostics separate validation from filesystem failure without leaking data", async () => {
  const propose = async (prompt: string) => ({ ...await mockProposal(prompt), structuredOutput: { secret: "sensitive" } });
  const failure = await startRepairWorkflow({ ...host, propose }, id).catch(error => error);
  expect(failure).toBeInstanceOf(Error);
  expect(failure.message).toMatch(/phase=validation\/invalid-proposal elapsedMs=\d+ deadline=false aborted=false/);
  expect(failure.message).not.toContain("sensitive");
});

test("proposal diagnostics identify a blocked evidence directory", async () => {
  await mkdir(join(root, "runtime"), { recursive: true });
  await writeFile(join(root, "runtime", "repair-proposals"), "blocked", { flag: "wx" });
  await expect(startRepairWorkflow(host, id)).rejects.toThrow(/phase=directory /);
});

const rulesPolicy = { version: 1, advisory: "rules", allowTirion: true, allowCandidateWrite: true, allowVerification: true, maxRequests: 2 };
test("rules route verifies the candidate without invoking a diagnosis model", async () => {
  const generate = vi.fn(mockProvider.generate);
  const report = await startRepairWorkflow({ ...host, policy: rulesPolicy, provider: { ...mockProvider, generate } }, id);
  expect(report.repairVerified).toBe(true);
  expect(report.advisory).toBe("rules");
  expect(generate).not.toHaveBeenCalled();
  expect((await inspectRepairWorkflow(root, id)).advisory).toBe("rules");
});
test.each([{ maxRequests: 1 }, { advisory: "local" }, { allowCandidateWrite: false }, { allowTirion: false },
  { allowVerification: false }, { extra: true }])("preflight blocks %j before proposal and writes", async change => {
  await expect(startRepairWorkflow({ ...host, policy: { ...rulesPolicy, ...change } }, id)).rejects.toThrow();
  expect(host.propose).not.toHaveBeenCalled();
  await expect(readdir(join(root, "runtime"))).rejects.toMatchObject({ code: "ENOENT" });
});
test("authorized advisory routing bounds local generation", async () => {
  const generate = vi.fn(mockProvider.generate);
  const report = await startRepairWorkflow({ ...host, policy: { ...rulesPolicy, advisory: "local", maxRequests: 4 },
    provider: { ...mockProvider, generate } }, id);
  expect(report.repairVerified).toBe(true);
  expect(generate).toHaveBeenCalledTimes(2);
});

test("live host cannot run without an explicit policy", async () => {
  vi.stubEnv("REHEARSALOPS_REPAIR_POLICY", undefined);
  try {
    await expect(startRepairWorkflow({ ...host, live: true }, id)).rejects.toThrow("REHEARSALOPS_REPAIR_POLICY");
    expect(host.propose).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllEnvs();
  }
});

test("rejects unauthorized change scope before any provider dispatch", async () => {
  const { notificationIntent } = await import("../../src/engine/intent.js");
  const approvedIntent = { ...notificationIntent().intent, source:"tests/unit/cli.test.ts" };
  await expect(startRepairWorkflow({ ...host, approvedIntent },id)).rejects.toThrow();
  expect(host.propose).not.toHaveBeenCalled();
});

test.each([
  [new Error("fetch failed"),"transport-unspecified inconclusive"],
  [Object.assign(new Error("private provider response"),{status:401}),"authentication human-approval-required"],
  [Object.assign(new Error("fetch failed"),{cause:{code:"ECONNREFUSED"}}),"provider-unavailable check-provider"],
])("diagnosis stops before proposal and reports only the classified failure %s",async (error,label) => {
  const generate = vi.fn(mockProvider.generate).mockRejectedValue(error);
  const failed = await startRepairWorkflow({ ...host, policy:{ ...rulesPolicy, advisory:"local", maxRequests:4 },
    provider:{ ...mockProvider, generate } },id).catch(e => e);
  expect(failed.message).toContain("at diagnosis");
  expect(failed.message).toContain(label);
  expect(failed.message).not.toContain("private provider response");
  expect(generate).toHaveBeenCalledTimes(1);
  expect(host.propose).not.toHaveBeenCalled();
});
