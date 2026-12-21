import { createHash, randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import {
  configSchema, lockShifts, outcomeSchema, requestsPerRepair, shiftDatabase, shiftRoot, verificationSchema,
  type Baseline, type Cycle, type RepairOutcome, type Shift, type Verification,
} from "./state.js";

export interface Clock {
  now(): number;
  wait(ms: number, signal: AbortSignal): Promise<void>;
}
export const systemClock: Clock = {
  now: Date.now,
  async wait(ms, signal) { await sleep(ms, undefined, { signal }); },
};
type RepairState = { status: "running"; checkpoint?: { omegaRunId: string; omegaTraceId: string } } |
  { status: "completed"; outcome: RepairOutcome } |
  { status: "failed"; omegaRunId: string; omegaTraceId: string };
export interface SchedulerDependencies {
  clock: Clock;
  baseline(): [Baseline, Baseline];
  verify(id: string): Promise<Verification>;
  inspectRepair(id: string): Promise<RepairState>;
  repair(id: string, options: { resume: boolean; remainingMs: number; signal: AbortSignal }): Promise<RepairOutcome>;
}

const duplicateViolation = "Expected 1 accepted notification, got 2";
function repairable(results: Cycle["baseline"]) {
  // The existing bounded workflow only repairs this exact synthetic idempotency defect.
  return results.every((r, i) => r.result === "FAIL" && r.invariantViolations.length === 1 &&
    r.invariantViolations[0] === duplicateViolation && r.totalAttemptedDeliveries === 2 &&
    r.actualAcceptedNotificationCount === 2 && r.observedTimeoutCount === i);
}

function complete(cycle: Cycle, now: number) {
  cycle.completedAt = Math.max(now, cycle.startedAt);
}

async function settleRepair(state: Shift, cycle: Cycle, deps: SchedulerDependencies,
  signal: AbortSignal, save: () => void, recovering: boolean) {
  const repair = cycle.repair!;
  const record = (result: RepairState, fromCheckpoint: boolean) => {
    if (result.status === "running") {
      repair.checkpoint = result.checkpoint;
      return false;
    }
    if (fromCheckpoint) repair.recovery = "reconciled-checkpoint";
    if (result.status === "completed") {
      repair.outcome = outcomeSchema.parse(result.outcome);
      repair.status = "completed";
    } else {
      repair.failure = { omegaRunId: result.omegaRunId, omegaTraceId: result.omegaTraceId };
      repair.status = "failed";
    }
    complete(cycle, deps.clock.now());
    save();
    return true;
  };
  try {
    if (recovering) {
      if (record(await deps.inspectRepair(repair.id), true)) return;
      if (signal.aborted) return;
      if (repair.recoveryAttempted) throw new Error("Recovery already attempted");
      repair.recoveryAttempted = true;
      repair.recovery = "requested-native-continuation";
      save(); // Never execute more than one recovery dispatch for a reservation.
    }
    const remainingMs = state.deadline - deps.clock.now();
    if (remainingMs <= 0) throw new Error("Repair deadline reached");
    const outcome = await deps.repair(repair.id, { resume: recovering, remainingMs, signal });
    record({ status: "completed", outcome }, false);
    return;
  } catch {
    // The checkpoint is authoritative, including when the process died after Omega committed.
    // Never persist raw provider/process errors or dispatch a replacement for this reservation.
    try {
      if (record(await deps.inspectRepair(repair.id), true)) return;
    } catch { /* No validated terminal checkpoint. */ }
  }
  repair.status = "uncertain";
  repair.recovery = "requires-human-inspection";
  state.status = "needs-inspection";
  save();
}

async function execute(state: Shift, deps: SchedulerDependencies, signal: AbortSignal, save: () => void) {
  if (state.status === "completed") return state;
  if (state.status === "needs-inspection") throw new Error("Uncertain repair outcome; inspect the shift and its repair workflow");
  state.status = "running";
  save();
  const previous = state.cycles.at(-1);
  if (previous?.repair?.status === "reserved") await settleRepair(state, previous, deps, signal, save, true);
  while (state.status === "running" && !signal.aborted && deps.clock.now() < state.deadline) {
    const { intervalMs, maxRepairAttempts, maxModelRequests } = state.config;
    const nextSlot = (state.cycles.at(-1)?.slot ?? -1) + 1;
    const slot = Math.max(nextSlot, Math.floor((deps.clock.now() - state.startedAt) / intervalMs));
    const scheduledAt = state.startedAt + slot * intervalMs;
    const wait = Math.min(scheduledAt, state.deadline) - deps.clock.now();
    if (wait > 0) {
      try { await deps.clock.wait(wait, signal); } catch (error) { if (!signal.aborted) throw error; }
      continue;
    }
    const cycle: Cycle = {
      id: randomUUID(), slot, scheduledAt, startedAt: deps.clock.now(), completedAt: null,
      baseline: deps.baseline(), verification: null, decision: "healthy",
    };
    if (cycle.startedAt >= state.deadline) break;
    const existing = state.cycles.flatMap((c) => c.repair ? [c.repair] : []);
    const candidate = existing.reverse().find((r) => r.outcome?.verification.verdict === "PASS")?.outcome?.verification.candidateId;
    if (candidate && !signal.aborted && deps.clock.now() < state.deadline) {
      try {
        cycle.verification = verificationSchema.parse(await deps.verify(candidate));
        if (cycle.verification.candidateId !== candidate) throw new Error("Verification identity mismatch");
      } catch { cycle.verification = { candidateId: candidate, error: "verification-error" }; }
    }
    if (cycle.baseline.some((r) => r.result === "FAIL")) {
      const fingerprint = createHash("sha256").update(JSON.stringify(cycle.baseline)).digest("hex");
      if (!repairable(cycle.baseline)) cycle.decision = "ineligible";
      else if (existing.some((r) => r.fingerprint === fingerprint)) cycle.decision = "duplicate";
      else if (signal.aborted || deps.clock.now() >= state.deadline) cycle.decision = "stopping";
      else if (existing.length >= maxRepairAttempts || (existing.length + 1) * requestsPerRepair > maxModelRequests) cycle.decision = "budget";
      else {
        cycle.decision = "repair";
        cycle.repair = { id: randomUUID(), fingerprint, status: "reserved", recoveryAttempted: false };
      }
    }
    if (!cycle.repair) complete(cycle, deps.clock.now());
    state.cycles.push(cycle);
    save(); // Commit the attempt and its full budget before any model dispatch.
    if (cycle.repair) await settleRepair(state, cycle, deps, signal, save, false);
  }
  // A repair may have moved the state to needs-inspection inside the loop.
  if (state.cycles.at(-1)?.repair?.status !== "uncertain") {
    if (deps.clock.now() >= state.deadline && state.cycles.at(-1)?.repair?.status !== "reserved") {
      state.status = "completed";
      state.completedAt = deps.clock.now();
    } else state.status = "paused";
    save();
  }
  return state;
}

export async function runShift(workspace: string, deps: SchedulerDependencies,
  command: { start: unknown; mode: Shift["mode"] } | { resume: string; mode: Shift["mode"] },
  signal = new AbortController().signal, onOpen?: (id: string) => void) {
  const starting = "start" in command;
  const config = starting ? configSchema.parse(command.start) : undefined;
  if (command.mode === "offline" && config && (config.maxRepairAttempts || config.maxModelRequests)) {
    throw new Error("Offline mode requires zero repair and model budgets");
  }
  const root = await shiftRoot(workspace, starting);
  return lockShifts(root, async () => {
    const id = starting ? randomUUID() : command.resume;
    const db = await shiftDatabase(root, id, starting);
    try {
      const startedAt = deps.clock.now();
      const state: Shift = config ? { version: 1, id, mode: command.mode, config, startedAt,
        deadline: startedAt + config.durationMs, completedAt: null, status: "running", cycles: [] } : db.load();
      if (state.mode !== command.mode) throw new Error("Night shift execution mode mismatch");
      if (starting) db.save(state);
      onOpen?.(id);
      return await execute(state, deps, signal, () => db.save(state));
    } finally { db.close(); }
  });
}

export async function inspectShift(workspace: string, id: string) {
  const db = await shiftDatabase(await shiftRoot(workspace, false), id, false, true);
  try { return db.load(); } finally { db.close(); }
}
