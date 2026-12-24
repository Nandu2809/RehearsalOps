import { lstat, mkdir, realpath } from "node:fs/promises";
import { join, relative } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { exclusively } from "../orchestrator/durable-workflow.js";

export const requestsPerRepair = 4; // Two Omega agent calls plus Tirion's fixed two-request cap.
const count = z.int().nonnegative();
export const shiftIdSchema = z.uuid().refine((id) => id === id.toLowerCase());
export const configSchema = z.strictObject({
  durationMs: z.int().min(100).max(21_600_000).default(21_600_000),
  intervalMs: z.int().min(100).max(21_600_000).default(900_000),
  maxRepairAttempts: z.int().min(0).max(10).default(1),
  maxModelRequests: z.int().min(0).max(40).default(4),
}).refine((c) => c.intervalMs <= c.durationMs && Math.ceil(c.durationMs / c.intervalMs) <= 720,
  "Interval must fit in the shift, with at most 720 scheduled cycles");
export type ShiftConfig = z.output<typeof configSchema>;

export const baselineSchema = z.strictObject({
  scenarioId: z.enum(["S01", "S02"]), result: z.enum(["PASS", "FAIL"]),
  totalAttemptedDeliveries: count, actualAcceptedNotificationCount: count, observedTimeoutCount: count,
  invariantViolations: z.array(z.string().max(512)).max(16),
});
export const verificationSchema = z.strictObject({
  candidateId: shiftIdSchema, verdict: z.enum(["PASS", "FAIL"]),
  humanReviewStatus: z.enum(["awaiting-human-review", "not-eligible"]),
}).refine((v) => (v.verdict === "PASS") === (v.humanReviewStatus === "awaiting-human-review"));
export const outcomeSchema = z.strictObject({
  omegaRunId: z.string().min(1).max(256), omegaTraceId: z.string().min(1).max(256),
  verification: verificationSchema, omegaModelRequests: z.union([z.literal(0), z.literal(2)]), tirionModelRequests: z.int().min(0).max(2).nullable(),
  estimatedUsdMicros: count.nullable(), subscriptionCoveredUsdMicros: count.nullable(),
});
const repairSchema = z.strictObject({
  id: shiftIdSchema, fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  status: z.enum(["reserved", "completed", "failed", "uncertain"]), recoveryAttempted: z.boolean(),
  outcome: outcomeSchema.optional(),
  recovery: z.enum(["reconciled-checkpoint", "requested-native-continuation", "requires-human-inspection"]).optional(),
  checkpoint: z.strictObject({ omegaRunId: z.string().min(1).max(256), omegaTraceId: z.string().min(1).max(256) }).optional(),
  failure: z.strictObject({ omegaRunId: z.string().min(1).max(256), omegaTraceId: z.string().min(1).max(256) }).optional(),
}).refine((r) => (r.status === "completed") === !!r.outcome && (r.status === "failed") === !!r.failure);
const cycleSchema = z.strictObject({
  id: shiftIdSchema, slot: count, scheduledAt: count, startedAt: count, completedAt: count.nullable(),
  baseline: z.tuple([baselineSchema, baselineSchema]),
  verification: z.union([verificationSchema, z.strictObject({ candidateId: shiftIdSchema, error: z.literal("verification-error") })]).nullable(),
  decision: z.enum(["healthy", "ineligible", "duplicate", "budget", "stopping", "repair"]), repair: repairSchema.optional(),
}).refine((c) => c.baseline[0].scenarioId === "S01" && c.baseline[1].scenarioId === "S02" &&
  (c.decision === "repair") === !!c.repair && (c.completedAt === null || c.completedAt >= c.startedAt));
export const shiftSchema = z.strictObject({
  version: z.literal(1), id: shiftIdSchema, mode: z.enum(["live", "offline"]), config: configSchema,
  startedAt: count, deadline: count, completedAt: count.nullable(),
  status: z.enum(["running", "paused", "completed", "needs-inspection"]),
  cycles: z.array(cycleSchema).max(720),
}).superRefine((s, ctx) => {
  const repairs = s.cycles.filter((c) => c.repair);
  const invalid = s.deadline !== s.startedAt + s.config.durationMs ||
    (s.completedAt !== null) !== (s.status === "completed") ||
    (s.completedAt !== null && s.completedAt < s.deadline) ||
    (s.mode === "offline" && (s.config.maxRepairAttempts !== 0 || s.config.maxModelRequests !== 0)) ||
    repairs.length > s.config.maxRepairAttempts || repairs.length * requestsPerRepair > s.config.maxModelRequests ||
    new Set(s.cycles.flatMap((c) => [c.id, ...(c.repair ? [c.repair.id] : [])])).size !== s.cycles.length + repairs.length ||
    new Set(repairs.map((c) => c.repair!.fingerprint)).size !== repairs.length ||
    (s.status === "needs-inspection") !== (s.cycles.at(-1)?.repair?.status === "uncertain") ||
    s.cycles.some((c, i) => c.scheduledAt !== s.startedAt + c.slot * s.config.intervalMs ||
      c.startedAt < c.scheduledAt || c.startedAt >= s.deadline || (i > 0 && c.slot <= s.cycles[i - 1]!.slot) ||
      (c.completedAt === null) !== (c.repair?.status === "reserved" || c.repair?.status === "uncertain") ||
      (c.completedAt === null && (i !== s.cycles.length - 1 || s.status === "completed")));
  if (invalid) ctx.addIssue({ code: "custom", message: "Inconsistent night shift state" });
});
export type Shift = z.infer<typeof shiftSchema>;
export type Cycle = Shift["cycles"][number];
export type Baseline = z.infer<typeof baselineSchema>;
export type RepairOutcome = z.infer<typeof outcomeSchema>;
export type Verification = z.infer<typeof verificationSchema>;

async function checkedPath(parent: string, name: string, create: boolean, file = false) {
  const path = join(parent, name);
  if (create) await mkdir(path).catch((error: NodeJS.ErrnoException) => { if (error.code !== "EEXIST") throw error; });
  const info = await lstat(path);
  if (info.isSymbolicLink() || relative(path, await realpath(path)) || !(file ? info.isFile() && info.nlink === 1 : info.isDirectory())) {
    throw new Error("Unsafe night shift path");
  }
  return path;
}

export async function shiftRoot(workspace: string, create: boolean) {
  return checkedPath(await checkedPath(await realpath(workspace), "runtime", create), "night-shifts", create);
}

export async function lockShifts<T>(root: string, run: () => Promise<T>) {
  await checkedPath(root, "execution-lock.sqlite", false, true).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
  });
  return exclusively(root, run);
}

export async function shiftDatabase(root: string, id: string, create: boolean, readOnly = false) {
  shiftIdSchema.parse(id);
  if (create) await mkdir(join(root, id));
  const directory = await checkedPath(root, id, false);
  const path = create ? join(directory, "shift.sqlite") : await checkedPath(directory, "shift.sqlite", false, true);
  const db = new DatabaseSync(path, { readOnly });
  try {
    if (!readOnly) db.exec("PRAGMA synchronous=FULL");
    if (create) db.exec("CREATE TABLE state (key INTEGER PRIMARY KEY CHECK(key=1), snapshot TEXT NOT NULL) STRICT");
  } catch (error) {
    db.close();
    throw error;
  }
  return {
    close: () => db.close(),
    load() {
      const row = db.prepare("SELECT snapshot FROM state WHERE key=1").get();
      if (typeof row?.snapshot !== "string") throw new Error("Night shift has no committed state");
      const state = shiftSchema.parse(JSON.parse(row.snapshot));
      if (state.id !== id) throw new Error("Night shift identity mismatch");
      return state;
    },
    save(state: Shift) {
      db.prepare("INSERT INTO state VALUES (1, ?) ON CONFLICT(key) DO UPDATE SET snapshot=excluded.snapshot")
        .run(JSON.stringify(shiftSchema.parse(state)));
    },
  };
}
