import { fork } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { FileOmegaDurableTaskJournalStore } from "@future-agi/omega-core";
import { afterEach, describe, expect, test } from "vitest";
import { inspectSavedWorkflow, resumeSavedWorkflow, startSavedWorkflow } from "../../src/orchestrator/durable-workflow.js";

const roots: string[] = [];
const children = new Set<ReturnType<typeof fork>>();
async function tempRoot() {
  const root = await mkdtemp(join(tmpdir(), "rehearsal-recovery-"));
  roots.push(root);
  return root;
}

afterEach(async () => {
  await Promise.all([...children].map(async (child) => {
    const exit = once(child, "exit");
    child.kill("SIGKILL");
    await exit;
  }));
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

function launch(mode: string, root: string, id: string, scenario: string) {
  // Match Vitest's native type stripping so subprocess coverage uses the same source offsets.
  const child = fork(fileURLToPath(new URL("../fixtures/recovery-child.ts", import.meta.url)),
    [mode, root, id, scenario], { execArgv: [], silent: true });
  children.add(child);
  const exit = once(child, "exit").finally(() => children.delete(child));
  let stderr = "";
  child.stderr!.on("data", (chunk) => { stderr += String(chunk); });
  child.stdout!.resume();
  const nodes: string[] = [];
  const models: string[] = [];
  type Report = Awaited<ReturnType<typeof startSavedWorkflow>>;
  let report: Report | undefined;
  let failure: string | undefined;
  const ready = new Promise<void>((resolve) => {
    child.on("message", (message: { node?: string; model?: string; result?: Report; ready?: boolean; error?: string }) => {
      if (message.node) nodes.push(message.node);
      if (message.model) models.push(message.model);
      if (message.result) report = message.result;
      if (message.error) failure = message.error;
      if (message.ready) resolve();
    });
  });
  return {
    child, exit, nodes, models,
    waitUntilReady: () => Promise.race([ready, exit.then(() => { throw new Error(failure ?? stderr); })]),
    async result() {
      const [code] = await exit;
      expect(code, failure ?? stderr).toBe(0);
      expect(stderr).not.toContain("OMEGA_WORKFLOW_TOOL_JOURNAL_ABSENT");
      expect(report).toBeDefined();
      return report!;
    },
  };
}

describe("durable recovery across Node processes (mock provider)", () => {
  test.each(["S01", "S02"])("%s recovers after forced process death", async (scenario) => {
    const root = await tempRoot();
    const id = randomUUID();
    const started = launch("crash", root, id, scenario);
    await started.waitUntilReady();
    const before = await inspectSavedWorkflow(id, { root });
    expect(before.scenarioId).toBe(scenario);
    expect(before.checkpoints.at(-1)).toMatchObject({
      phase: "after_superstep", completedNodeIds: ["input", "validate", "baseline", "diagnosis", "reference"],
      nextNodeIds: ["verification"],
    });
    expect(started.models).toEqual(["Diagnosis Agent"]);
    await expect(resumeSavedWorkflow(id, { root })).rejects.toThrow("already executing");
    const journal = new FileOmegaDurableTaskJournalStore(join(root, id, "tool-journal.json"));
    expect((await journal.list()).filter(({ status }) => status === "succeeded")).toHaveLength(3);

    expect(started.child.kill("SIGKILL")).toBe(true);
    expect(await started.exit).toEqual([null, "SIGKILL"]);
    await expect(resumeSavedWorkflow(id, { root })).rejects.toThrow("Incompatible saved workflow provider");

    const resumed = launch("resume", root, id, scenario);
    const recovered = await resumed.result();
    expect(resumed.child.pid).not.toBe(started.child.pid);
    expect(resumed.nodes).toEqual(["verification", "report"]);
    expect(resumed.models).toEqual(["Verification Agent"]);
    expect(recovered.runId).toBe(before.runId);
    expect(recovered.resumedExecutionId).toEqual(expect.any(String));
    expect(recovered.resumedExecutionId).not.toBe(before.runId);
    const after = await inspectSavedWorkflow(id, { root });
    expect(after.workflowStatus).toBe("succeeded");
    expect(after.checkpoints.slice(0, before.checkpoints.length)).toEqual(before.checkpoints);
    expect(after.continuations).toEqual([expect.objectContaining({
      runId: recovered.resumedExecutionId, checkpointId: before.checkpoints.at(-1)!.id,
    })]);
    await expect(resumeSavedWorkflow(id, { root, provider: {
      id: "mock-recovery-provider", supports: ["text"], async generate() { throw new Error("must not run"); },
    } })).rejects.toThrow("already succeeded");

    const uninterrupted = launch("complete", root, randomUUID(), scenario);
    // This child does not use the crash gate.
    const expected = await uninterrupted.result();
    expect(recovered).toMatchObject({
      scenarioId: scenario, baselineEvidence: expected.baselineEvidence, referenceEvidence: expected.referenceEvidence,
      executedStepIds: expected.executedStepIds, modelRecommendations: expected.modelRecommendations,
      reliabilityVerdict: { baseline: "FAIL", reference: "PASS" }, repairPerformed: false,
    });
  }, 90_000);

  test("rejects invalid identifiers, missing runs, and corrupted storage", async () => {
    const root = await tempRoot();
    const id = randomUUID();
    await expect(resumeSavedWorkflow("../escape", { root })).rejects.toThrow();
    await expect(resumeSavedWorkflow(id, { root })).rejects.toThrow("No saved workflow checkpoint");
    await expect(startSavedWorkflow("S03", id, { root })).rejects.toThrow();
    await mkdir(join(root, id));
    await writeFile(join(root, id, "runs.sqlite"), "not a SQLite database");
    await expect(resumeSavedWorkflow(id, { root })).rejects.toThrow(/database/i);
  });
});
