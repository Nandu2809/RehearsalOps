import { test, expect } from "vitest";
import { simulate, standard, models } from "../../src/engine/worlds.js";
import { correctedNotificationWorker as fixed, defectiveNotificationWorker as broken } from "../../src/engine/notification-worker.js";

test.each(models)("deterministic %s experiment", model => {
  const input = { ...standard, failure_models: [model] };
  const rows = simulate(input, () => fixed);
  expect(rows).toEqual(simulate(input, () => fixed));
  expect(rows[0].passed).toBe(true);
  expect(simulate(input, () => broken)[0].passed).toBe(["normal", "storage-interruption"].includes(model));
});
test("constant key loses an independent notification despite deduplicating the first", () => {
  const [row] = simulate({ ...standard, failure_models: ["duplicate-delivery"] }, () =>
    (service, job) => service.deliver(job, { idempotencyKey: "constant" }));
  expect(row.counts).toEqual([1,0]);
  expect(row.checks.map(c => c.passed)).toEqual([true,false,false]);
  expect(row.passed).toBe(false);
});
test("restart discards worker-local deduplication", () => {
  const [row] = simulate({ ...standard, failure_models: ["worker-restart"] }, () => {
    const seen = new Set<string>();
    return (service, job) => {
      if (!seen.has(job.notificationId)) service.deliver(job);
      seen.add(job.notificationId);
    };
  });
  expect(row.counts).toEqual([2,2]);
});
test("invalid contracts cannot run code or omit required budget", () => {
  expect(() => simulate({ ...standard, script: "arbitrary" }, () => fixed)).toThrow();
  expect(() => simulate({ ...standard, budget: undefined }, () => fixed)).toThrow();
});

import { allModels } from "../../src/engine/worlds.js";
test.each(allModels)("mandatory suite preserves identity and acceptance timing in %s", model => {
  const [row] = simulate({ ...standard, failure_models: [model] }, () => fixed);
  expect(row.passed).toBe(true);
  expect(row.trace.every(t => t.accepted === t.expectedAccepted && t.identityPreserved)).toBe(true);
});
test("pre-acceptance failure and late acknowledgment have different durable effects", () => {
  const [pre, late, combined] = simulate({ ...standard, failure_models: [
    "timeout-before-acceptance","delayed-acknowledgement","timeout-restart-reorder"] }, () => fixed);
  expect(pre.trace.map(t => t.accepted)).toEqual([0,0,1,2]);
  expect(late.trace.map(t => t.accepted)).toEqual([1,2,2,2]);
  expect(late.trace[0].acknowledgementTick).toBeGreaterThan(late.trace[2].tick);
  expect(combined.trace.map(t => t.identity)).toEqual([0,1,1,0]);
  expect(combined.trace.map(t => t.outcome)).toEqual(["timeout","timeout","ack","ack"]);
});
test("identity swapping fails even when aggregate counts match", () => {
  const [row] = simulate({ ...standard, failure_models:["normal"] }, () => (service, job, timeout) =>
    fixed(service,{ ...job, jobId:"replacement" },timeout));
  expect(row.counts).toEqual([1,1]);
  expect(row.passed).toBe(false);
});

import { compareBehavior, distinguish } from "../../src/engine/intent.js";
test("distinguishes intended deduplication from hidden semantic regression", () => {
  const original = simulate(standard, () => broken);
  const corrected = simulate(standard, () => fixed);
  expect(distinguish(original,corrected).map(h => h.verdict)).toEqual(["REFUTED","SUPPORTED"]);
  expect(distinguish([],[]).map(h => h.verdict)).toEqual(["INCONCLUSIVE","INCONCLUSIVE"]);
  expect(compareBehavior(original,corrected).flatMap(c => c.changes).every(c => c.classification === "expected-change")).toBe(true);
  corrected[0].trace[0].calls = 0;
  expect(compareBehavior(original,corrected)[0].passed).toBe(false);
});
