import { createHash, randomUUID } from "node:crypto";
import { copyFile, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { schedulerHost } from "../../src/scheduler/host.js";
import { inspectShift, runShift, type SchedulerDependencies } from "../../src/scheduler/scheduler.js";
import { configSchema, shiftDatabase, shiftRoot, type Shift } from "../../src/scheduler/state.js";
import { mockProposal, mockProvider } from "../fixtures/mock-repair.js";

const config = { durationMs: 300, intervalMs: 100 };
const candidateId = randomUUID();
const verification = { candidateId, verdict: "PASS", humanReviewStatus: "awaiting-human-review" } as const;
const outcome = { omegaRunId: "omega-run", omegaTraceId: "omega-trace", verification, omegaModelRequests: 2,
  tirionModelRequests: 1, estimatedUsdMicros: 12, subscriptionCoveredUsdMicros: null } as const;
const workspace = fileURLToPath(new URL("../../", import.meta.url));
const roots: string[] = [];
let root: string;
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), "nightshift-test-")); roots.push(root); });
afterEach(async () => {
  for (const directory of roots.splice(0)) await rm(directory, { recursive: true, force: true });
});

function harness() {
  let now = 10_000;
  const deps = {
    clock: { now: () => now, wait: vi.fn(async (ms: number, signal: AbortSignal) => { signal.throwIfAborted(); now += ms; }) },
    baseline: vi.fn(schedulerHost(workspace).baseline),
    repair: vi.fn<SchedulerDependencies["repair"]>().mockResolvedValue(outcome),
    inspectRepair: vi.fn<SchedulerDependencies["inspectRepair"]>().mockResolvedValue({ status: "running" }),
    verify: vi.fn<SchedulerDependencies["verify"]>().mockResolvedValue(verification),
  } satisfies SchedulerDependencies;
  return { deps, advance(ms: number) { now += ms; } };
}

async function reserve(deps: SchedulerDependencies, recoveryAttempted = false) {
  const id = randomUUID();
  const now = deps.clock.now();
  const baseline = deps.baseline();
  const repair = { id: randomUUID(), fingerprint: createHash("sha256").update(JSON.stringify(baseline)).digest("hex"),
    status: "reserved", recoveryAttempted } as const;
  const state: Shift = { version: 1, id, mode: "live", config: configSchema.parse(config), startedAt: now,
    deadline: now + config.durationMs, completedAt: null, status: "running", cycles: [{ id: randomUUID(), slot: 0,
      scheduledAt: now, startedAt: now, completedAt: null, baseline, verification: null, decision: "repair", repair }] };
  const db = await shiftDatabase(await shiftRoot(root, true), id, true);
  try { db.save(state); } finally { db.close(); }
  return { id, repair };
}

test("defaults to a full six-hour window and a conservative repair budget", () => {
  expect(configSchema.parse({})).toEqual({ durationMs: 21_600_000, intervalMs: 900_000, maxRepairAttempts: 1, maxModelRequests: 4 });
});

test.each([{ durationMs: 0 }, { intervalMs: 0 }, { durationMs: 1000 }, { intervalMs: 100 },
  { maxRepairAttempts: -1 }, { maxModelRequests: 41 }, { maxModelRequests: 1.5 }, { unknown: 1 }])("rejects invalid configuration %j", (input) => {
  expect(configSchema.safeParse(input).success).toBe(false);
});

test("repairs only once, re-verifies the candidate each cycle and persists a full timeline", async () => {
  const { deps } = harness();
  const state = await runShift(root, deps, { start: config, mode: "live" });
  expect(state.status).toBe("completed");
  expect(state.completedAt).toBe(state.deadline);
  expect(state.cycles.map((c) => [c.scheduledAt, c.decision])).toEqual([[10_000, "repair"], [10_100, "duplicate"], [10_200, "duplicate"]]);
  expect(deps.baseline).toHaveBeenCalledTimes(3);
  expect(deps.repair).toHaveBeenCalledExactlyOnceWith(state.cycles[0]!.repair!.id, expect.objectContaining({ resume: false, remainingMs: 300 }));
  expect(deps.verify.mock.calls).toEqual([[candidateId], [candidateId]]);
  expect(state.cycles[0]?.repair?.outcome).toEqual(outcome);
  expect(state.cycles.slice(1).map((c) => c.verification)).toEqual([verification, verification]);
  expect(await inspectShift(root, state.id)).toEqual(state);
  expect(await runShift(root, deps, { resume: state.id, mode: "live" })).toEqual(state);
});

test.each([{ maxRepairAttempts: 0 }, { maxModelRequests: 3 }])("does not dispatch without the full budget %j", async (limits) => {
  const { deps } = harness();
  const state = await runShift(root, deps, { start: { ...config, ...limits }, mode: "live" });
  expect(state.cycles.map((c) => c.decision)).toEqual(["budget", "budget", "budget"]);
  expect(deps.repair).not.toHaveBeenCalled();
});

test("does not repair healthy or out-of-scope evidence", async () => {
  const { deps } = harness();
  const baseline = deps.baseline();
  deps.baseline.mockReturnValueOnce([
    { ...baseline[0], result: "PASS", invariantViolations: [] },
    { ...baseline[1], result: "PASS", invariantViolations: [] },
  ]);
  baseline[0].observedTimeoutCount = 10;
  deps.baseline.mockReturnValue(baseline);
  const state = await runShift(root, deps, { start: config, mode: "live" });
  expect(state.cycles.map((c) => c.decision)).toEqual(["healthy", "ineligible", "ineligible"]);
  expect(deps.repair).not.toHaveBeenCalled();
});

test("records a terminal workflow failure without logging provider errors or retrying", async () => {
  const { deps } = harness();
  deps.repair.mockRejectedValue(new Error("provider secret"));
  deps.inspectRepair.mockResolvedValue({ status: "failed", omegaRunId: "bad-run", omegaTraceId: "bad-trace" });
  const state = await runShift(root, deps, { start: config, mode: "live" });
  expect(state.cycles[0]?.repair).toMatchObject({ status: "failed", failure: { omegaRunId: "bad-run", omegaTraceId: "bad-trace" } });
  expect(JSON.stringify(await inspectShift(root, state.id))).not.toContain("provider secret");
  expect(deps.repair).toHaveBeenCalledTimes(1);
  expect(deps.verify).not.toHaveBeenCalled();
  expect(state.status).toBe("completed");
});

test("does not treat a failed independent verification as eligible for review", async () => {
  const { deps } = harness();
  deps.repair.mockResolvedValue({ ...outcome, verification: { candidateId, verdict: "FAIL", humanReviewStatus: "not-eligible" } });
  const state = await runShift(root, deps, { start: config, mode: "live" });
  expect(state.cycles[0]?.repair?.outcome?.verification.verdict).toBe("FAIL");
  expect(deps.verify).not.toHaveBeenCalled();
  expect(deps.repair).toHaveBeenCalledTimes(1);
});

test("records a later verification error and continues regression checks", async () => {
  const { deps } = harness();
  deps.verify.mockRejectedValueOnce(new Error("raw path"));
  const state = await runShift(root, deps, { start: config, mode: "live" });
  expect(state.cycles[1]?.verification).toEqual({ candidateId, error: "verification-error" });
  expect(state.cycles[2]?.verification).toEqual(verification);
});

test("does not queue missed cycles or dispatch after the deadline", async () => {
  const { deps, advance } = harness();
  deps.repair.mockImplementation(async () => { advance(450); return outcome; });
  const state = await runShift(root, deps, { start: config, mode: "live" });
  expect(state.cycles.map((c) => c.slot)).toEqual([0]);
  expect(state.completedAt).toBe(10_450);
});

test("rejects overlapping shifts and pauses cleanly while waiting", async () => {
  const { deps, advance } = harness();
  const stop = new AbortController();
  let waiting!: () => void;
  const ready = new Promise<void>((resolve) => { waiting = resolve; });
  deps.clock.wait.mockImplementationOnce(async (_ms, signal) => {
    await new Promise<void>((_, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      waiting();
    });
  });
  const active = runShift(root, deps, { start: config, mode: "live" }, stop.signal);
  await ready;
  try { await expect(runShift(root, deps, { start: config, mode: "live" })).rejects.toThrow("already executing"); }
  finally { stop.abort(); }
  const paused = await active;
  expect(paused).toMatchObject({ status: "paused", completedAt: null });
  advance(220);
  const resumed = await runShift(root, deps, { resume: paused.id, mode: "live" });
  expect(resumed.cycles.map((c) => c.slot)).toEqual([0, 2]);
  expect(resumed.deadline).toBe(paused.deadline);
  expect(deps.repair).toHaveBeenCalledTimes(1);
});

test("resumes only the original reserved repair and the original deadline", async () => {
  const { deps } = harness();
  const { id, repair } = await reserve(deps);
  const state = await runShift(root, deps, { resume: id, mode: "live" });
  expect(deps.inspectRepair).toHaveBeenCalledExactlyOnceWith(repair.id);
  expect(deps.repair).toHaveBeenCalledExactlyOnceWith(repair.id, expect.objectContaining({ resume: true }));
  expect(state.cycles[0]?.repair).toMatchObject({ id: repair.id, recoveryAttempted: true, status: "completed",
    recovery: "requested-native-continuation" });
  expect(state.completedAt).toBe(10_300);
});

test("recovers a committed result without dispatching even after the deadline", async () => {
  const { deps, advance } = harness();
  const { id } = await reserve(deps);
  deps.inspectRepair.mockResolvedValue({ status: "completed", outcome });
  advance(400);
  const state = await runShift(root, deps, { resume: id, mode: "live" });
  expect(deps.repair).not.toHaveBeenCalled();
  expect(state.cycles).toHaveLength(1);
  expect(state.cycles[0]?.repair).toMatchObject({ outcome, recovery: "reconciled-checkpoint" });
  expect(state.completedAt).toBe(10_400);
});

test.each(["guarded", "missing", "already-attempted"] as const)("requires inspection for %s checkpoint recovery", async (kind) => {
  const { deps } = harness();
  const { id } = await reserve(deps, kind === "already-attempted");
  if (kind === "missing") deps.inspectRepair.mockRejectedValue(new Error("no checkpoint"));
  else deps.inspectRepair.mockResolvedValue({ status: "running", checkpoint: { omegaRunId: "held-run", omegaTraceId: "held-trace" } });
  deps.repair.mockRejectedValue(new Error("Uncertain propose outcome"));
  const state = await runShift(root, deps, { resume: id, mode: "live" });
  expect(state.status).toBe("needs-inspection");
  expect(state.cycles[0]?.repair).toMatchObject({ status: "uncertain", recovery: "requires-human-inspection" });
  if (kind !== "missing") expect(state.cycles[0]?.repair?.checkpoint?.omegaRunId).toBe("held-run");
  expect(deps.repair).toHaveBeenCalledTimes(kind === "guarded" ? 1 : 0);
  await expect(runShift(root, deps, { resume: id, mode: "live" })).rejects.toThrow("Uncertain repair outcome");
});

test("does not dispatch if the signal stops a cycle before repair reservation", async () => {
  const { deps } = harness();
  const stop = new AbortController();
  const baseline = deps.baseline();
  deps.baseline.mockImplementation(() => { stop.abort(); return baseline; });
  const state = await runShift(root, deps, { start: config, mode: "live" }, stop.signal);
  expect(state.status).toBe("paused");
  expect(state.cycles[0]?.decision).toBe("stopping");
  expect(deps.repair).not.toHaveBeenCalled();
});

test("rejects an invalid shift ID and prevents resuming offline evidence in live mode", async () => {
  const { deps } = harness();
  const state = await runShift(root, deps, { start: { ...config, maxRepairAttempts: 0, maxModelRequests: 0 }, mode: "offline" });
  await expect(inspectShift(root, "../other")).rejects.toThrow();
  await expect(runShift(root, deps, { resume: state.id, mode: "live" })).rejects.toThrow("mode mismatch");
});

test("runs the native repair, projects checkpoint evidence, and rechecks the real artifact offline", async () => {
  await mkdir(join(workspace, "runtime"), { recursive: true });
  root = await mkdtemp(join(workspace, "runtime", "nightshift-native-test-"));
  roots.push(root);
  for (const path of ["src/engine/notification-worker.ts", "src/engine/notification-service.ts", "src/engine/rehearsal.ts", "src/contracts/notification.ts"]) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await copyFile(join(workspace, path), join(root, path));
  }
  const propose = vi.fn(mockProposal);
  const host = schedulerHost(root, undefined, { provider: mockProvider, propose });
  const { deps } = harness();
  const state = await runShift(root, { ...host, clock: deps.clock }, { start: { durationMs: 60_000, intervalMs: 30_000 }, mode: "live" });
  expect(state.status).toBe("completed");
  const repair = state.cycles[0]!.repair!;
  expect(repair.status).toBe("completed");
  expect(repair.outcome).toMatchObject({ omegaModelRequests: 2, tirionModelRequests: 1,
    verification: { verdict: "PASS", humanReviewStatus: "awaiting-human-review" } });
  expect(await host.inspectRepair(repair.id)).toEqual({ status: "completed", outcome: repair.outcome });
  expect(state.cycles[1]?.verification).toEqual(repair.outcome?.verification);
  expect(propose).toHaveBeenCalledTimes(1);
}, 30_000);
