import { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, test, vi, type MockInstance } from "vitest";
import { createTirionAdapter } from "../../src/integrations/tirion/index.js";
import { inspectSavedWorkflow, resumeSavedWorkflow, startSavedWorkflow } from "../../src/orchestrator/durable-workflow.js";
import { RehearsalWorkflowError } from "../../src/orchestrator/rehearsal-workflow.js";
import { inspectRepairWorkflow, resumeRepairWorkflow, startRepairWorkflow } from "../../src/orchestrator/repair-workflow.js";
import { applySavedRepairProposal, CandidateApplicationError } from "../../src/repair/candidate.js";
import { generateRepairProposal, RepairProposalError, repairProposalOutputSchema } from "../../src/repair/proposal.js";
import { verifyCandidate } from "../../src/repair/verify.js";
import { mockProposal, mockProvider } from "../fixtures/mock-repair.js";

vi.mock("node:fs/promises", { spy: true });
vi.mock("node:timers/promises", { spy: true });
vi.mock("../../src/integrations/tirion/index.js", { spy: true });
vi.mock("../../src/orchestrator/durable-workflow.js", { spy: true });
vi.mock("../../src/orchestrator/repair-workflow.js", { spy: true });
vi.mock("../../src/repair/candidate.js", { spy: true });
vi.mock("../../src/repair/proposal.js", { spy: true });
vi.mock("../../src/repair/verify.js", { spy: true });

const load = {
  workflow: () => import("../../src/orchestrator/workflow-cli.js"),
  repair: () => import("../../src/orchestrator/repair-cli.js"),
  apply: () => import("../../src/repair/apply-cli.js"),
  verify: () => import("../../src/repair/verify-cli.js"),
  propose: () => import("../../src/repair/cli.js"),
};
const id = "d81bcd4b-19c7-4012-9c2d-5cf2a58d8b4d";
const executable = process.execPath; // Used only for configuration; never launched.
const adapter = { run: vi.fn().mockRejectedValue(new Error("CLI test must not launch an adapter")) };
const originalArgv = process.argv;
const originalExit = process.exitCode;
let stdout: MockInstance<typeof console.log>;
let stderr: MockInstance<typeof console.error>;

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("REHEARSALOPS_TIRION_EXECUTABLE", undefined);
  vi.stubEnv("OMEGA_WORKFLOW_TIMEOUT_MS", undefined);
  stdout = vi.spyOn(console, "log").mockImplementation(() => {});
  stderr = vi.spyOn(console, "error").mockImplementation(() => {});
  process.exitCode = undefined;
});

afterEach(() => {
  process.argv = originalArgv;
  process.exitCode = originalExit;
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

async function run(cli: keyof typeof load, ...args: string[]) {
  process.argv = [...originalArgv.slice(0, 2), ...args];
  await load[cli]();
}

const output = () => JSON.parse(String(stdout.mock.calls[0]?.[0]));
function failed(message: string | RegExp) {
  expect(process.exitCode).toBe(1);
  expect(stdout).not.toHaveBeenCalled();
  expect(stderr.mock.lastCall?.[0]).toMatch(message);
}

const invalidCommands = [
  ["workflow", []], ["workflow", ["S03"]], ["workflow", ["start", "S02", "--invalid"]],
  ["workflow", ["inspect", id, "extra"]], ["workflow", ["resume"]],
  ["repair", []], ["repair", ["start", "extra"]], ["repair", ["inspect"]], ["repair", ["resume"]],
  ["apply", []], ["apply", [id, "extra"]], ["verify", []], ["verify", [id, "extra"]],
] as const;

test.each(invalidCommands)("%s rejects invalid arguments %j", async (cli, args) => {
  await run(cli, ...args);
  failed(/Usage: npm run/);
  expect(startSavedWorkflow).not.toHaveBeenCalled();
  expect(startRepairWorkflow).not.toHaveBeenCalled();
  expect(applySavedRepairProposal).not.toHaveBeenCalled();
  expect(verifyCandidate).not.toHaveBeenCalled();
});

describe("rehearsal workflow CLI", () => {
  test.each([[["S01"]], [["start", "S02"]]])("starts from %j", async (args) => {
    const scenarioId = args.at(-1);
    vi.mocked(startSavedWorkflow).mockImplementationOnce(async () => ({ scenarioId }) as never);
    await run("workflow", ...args);
    const checkpointId = String(stderr.mock.calls[0]?.[0]).split("=")[1];
    expect(checkpointId).toMatch(/^[a-f0-9-]{36}$/);
    expect(startSavedWorkflow).toHaveBeenCalledWith(scenarioId, checkpointId, { timeoutMs: undefined, onEvent: undefined });
    expect(output()).toEqual({ scenarioId });
    expect(process.exitCode).toBeUndefined();
  });

  test("passes a numeric timeout when resuming", async () => {
    vi.stubEnv("OMEGA_WORKFLOW_TIMEOUT_MS", "1234");
    vi.mocked(resumeSavedWorkflow).mockImplementationOnce(async () => ({ resumed: true }) as never);
    await run("workflow", "resume", id);
    expect(resumeSavedWorkflow).toHaveBeenCalledWith(id, { timeoutMs: 1234 });
    expect(output()).toEqual({ resumed: true });
    expect(process.exitCode).toBeUndefined();
  });

  test("inspects an existing SQLite checkpoint without starting or resuming a run", async () => {
    const root = await mkdtemp(join(tmpdir(), "rehearsal-cli-inspect-"));
    try {
      const real = await vi.importActual<typeof import("../../src/orchestrator/durable-workflow.js")>("../../src/orchestrator/durable-workflow.js");
      const saved = await real.startSavedWorkflow("S02", id, { root, provider: mockProvider });
      vi.mocked(inspectSavedWorkflow).mockImplementationOnce((checkpoint) => real.inspectSavedWorkflow(checkpoint, { root }));
      await run("workflow", "inspect", id);
      expect(output()).toMatchObject({ runId: saved.runId, scenarioId: "S02", workflowStatus: "succeeded" });
      expect(startSavedWorkflow).not.toHaveBeenCalled();
      expect(resumeSavedWorkflow).not.toHaveBeenCalled();
      expect(process.exitCode).toBeUndefined();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 30_000);

  test("rejects a nonnumeric timeout before any model request", async () => {
    const root = await mkdtemp(join(tmpdir(), "rehearsal-cli-timeout-"));
    try {
      const real = await vi.importActual<typeof import("../../src/orchestrator/durable-workflow.js")>("../../src/orchestrator/durable-workflow.js");
      const generate = vi.fn(mockProvider.generate);
      vi.mocked(startSavedWorkflow).mockImplementationOnce((scenario, checkpoint, options) =>
        real.startSavedWorkflow(scenario, checkpoint, { ...options, root, provider: { ...mockProvider, generate } }));
      vi.stubEnv("OMEGA_WORKFLOW_TIMEOUT_MS", "invalid");
      await run("workflow", "S01");
      failed(/NaN|invalid_type/);
      expect(generate).not.toHaveBeenCalled();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("holds only when verification starts", async () => {
    vi.mocked(delay).mockResolvedValueOnce(undefined);
    vi.mocked(startSavedWorkflow).mockImplementationOnce(async (_scenario, _id, options) => {
      const onEvent = options?.onEvent!;
      type Event = Parameters<typeof onEvent>[0];
      await onEvent({ kind: "workflow.step.started", nodeId: "reference" } as Event);
      expect(delay).not.toHaveBeenCalled();
      await onEvent({ kind: "workflow.step.started", nodeId: "verification" } as Event);
      throw new Error("hold did not expire");
    });
    await run("workflow", "start", "S02", "--hold-before-verification");
    expect(delay).toHaveBeenCalledExactlyOnceWith(300_000);
    expect(stderr).toHaveBeenCalledWith(expect.stringContaining("Recovery hold: reference checkpoint persisted"));
    failed(/Recovery hold expired/);
  });

  test("includes execution evidence in structured failures", async () => {
    const execution = { workflowStatus: "failed", runId: id } as RehearsalWorkflowError["execution"];
    const { RehearsalWorkflowError: CliError } = await import("../../src/orchestrator/rehearsal-workflow.js");
    vi.mocked(resumeSavedWorkflow).mockRejectedValueOnce(new CliError("verification failed", execution));
    await run("workflow", "resume", id);
    failed("verification failed");
    expect(JSON.parse(String(stderr.mock.lastCall?.[0]))).toEqual({ error: "verification failed", execution });
  });
});

describe("repair workflow CLI", () => {
  test("inspects persisted repair evidence without requiring a Tirion executable", async () => {
    const workspace = fileURLToPath(new URL("../../", import.meta.url));
    await mkdir(join(workspace, "runtime"), { recursive: true });
    const root = await mkdtemp(join(workspace, "runtime", "repair-cli-inspect-"));
    try {
      for (const path of ["src/engine/notification-worker.ts", "src/engine/notification-service.ts", "src/engine/rehearsal.ts", "src/contracts/notification.ts"]) {
        await mkdir(dirname(join(root, path)), { recursive: true });
        await copyFile(join(workspace, path), join(root, path));
      }
      const real = await vi.importActual<typeof import("../../src/orchestrator/repair-workflow.js")>("../../src/orchestrator/repair-workflow.js");
      await real.startRepairWorkflow({ workspace: root, provider: mockProvider, propose: mockProposal }, id);
      vi.mocked(inspectRepairWorkflow).mockImplementationOnce((_workspace, runId) => real.inspectRepairWorkflow(root, runId));
      await run("repair", "inspect", id);
      expect(inspectRepairWorkflow).toHaveBeenCalledWith(workspace, id);
      expect(createTirionAdapter).not.toHaveBeenCalled();
      expect(output()).toMatchObject({ repairRunId: id, status: "succeeded", evidence: { verification: { repairVerified: true } } });
      expect(process.exitCode).toBeUndefined();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 30_000);

  test("requires a configured executable for start", async () => {
    await run("repair", "start");
    failed(/Set REHEARSALOPS_TIRION_EXECUTABLE/);
    expect(startRepairWorkflow).not.toHaveBeenCalled();
  });

  test("reports rejected configuration before resuming", async () => {
    vi.stubEnv("REHEARSALOPS_TIRION_EXECUTABLE", "relative-tirion");
    await run("repair", "resume", id);
    failed("Tirion adapter: configuration");
    expect(resumeRepairWorkflow).not.toHaveBeenCalled();
  });

  test("starts with a generated run ID and prints a verified report", async () => {
    vi.stubEnv("REHEARSALOPS_TIRION_EXECUTABLE", executable);
    vi.mocked(createTirionAdapter).mockReturnValueOnce(adapter);
    vi.mocked(startRepairWorkflow).mockResolvedValueOnce({ repairVerified: true } as never);
    await run("repair", "start");
    const runId = String(stderr.mock.calls[0]?.[0]).split("=")[1];
    expect(runId).toMatch(/^[a-f0-9-]{36}$/);
    expect(startRepairWorkflow).toHaveBeenCalledWith({ workspace: expect.any(String), propose: adapter.run }, runId);
    expect(output()).toEqual({ repairVerified: true });
    expect(process.exitCode).toBeUndefined();
  });

  test("prints an unverified resumed report and sets failure status", async () => {
    vi.stubEnv("REHEARSALOPS_TIRION_EXECUTABLE", executable);
    vi.mocked(createTirionAdapter).mockReturnValueOnce(adapter);
    vi.mocked(resumeRepairWorkflow).mockResolvedValueOnce({ repairVerified: false } as never);
    await run("repair", "resume", id);
    expect(stderr).toHaveBeenCalledWith(`repairRunId=${id}`);
    expect(resumeRepairWorkflow).toHaveBeenCalledWith(expect.objectContaining({ propose: adapter.run }), id);
    expect(output()).toEqual({ repairVerified: false });
    expect(process.exitCode).toBe(1);
  });

  test("does not expose a non-Error workflow rejection", async () => {
    vi.mocked(inspectRepairWorkflow).mockRejectedValueOnce("private failure details");
    await run("repair", "inspect", id);
    failed("Repair workflow failed");
  });
});

describe("candidate application CLI", () => {
  test("prints the saved candidate manifest", async () => {
    const manifest = { candidateId: id };
    vi.mocked(applySavedRepairProposal).mockResolvedValueOnce(manifest as never);
    await run("apply", id);
    expect(applySavedRepairProposal).toHaveBeenCalledWith(expect.any(String), id);
    expect(output()).toEqual(manifest);
    expect(process.exitCode).toBeUndefined();
  });

  test("reports domain errors without writing a candidate", async () => {
    await run("apply", "not-a-proposal-id");
    failed(new CandidateApplicationError("invalid-id").message);
  });

  test("does not expose raw filesystem errors", async () => {
    vi.mocked(applySavedRepairProposal).mockRejectedValueOnce(new Error("private proposal path"));
    await run("apply", id);
    failed("Unable to read or write candidate artifacts");
    expect(stderr).not.toHaveBeenCalledWith(expect.stringContaining("private proposal path"));
  });
});

describe("candidate verification CLI", () => {
  test.each([true, false])("writes the evidence exclusively (verified=%s)", async (repairVerified) => {
    const report = { candidateId: id, repairVerified };
    vi.mocked(verifyCandidate).mockResolvedValueOnce(report as never);
    vi.mocked(writeFile).mockResolvedValueOnce(undefined);
    await run("verify", id);
    const workspace = vi.mocked(verifyCandidate).mock.calls[0]![0];
    expect(verifyCandidate).toHaveBeenCalledWith(workspace, id);
    const { reportFile } = output();
    expect(reportFile).toBe(join("runtime", "repair-candidates", id, reportFile.split(/[/\\]/).at(-1)));
    expect(reportFile).toMatch(/verification-[a-f0-9-]{36}\.json$/);
    expect(writeFile).toHaveBeenCalledExactlyOnceWith(join(workspace, reportFile), `${JSON.stringify(report, null, 2)}\n`, { flag: "wx" });
    expect(output()).toEqual({ ...report, reportFile });
    expect(process.exitCode).toBe(repairVerified ? undefined : 1);
  });

  test("reports a verifier error without writing evidence", async () => {
    vi.mocked(verifyCandidate).mockRejectedValueOnce(new Error("candidate integrity mismatch"));
    await run("verify", id);
    failed("candidate integrity mismatch");
    expect(writeFile).not.toHaveBeenCalled();
  });

  test("reports evidence write failure without printing success", async () => {
    vi.mocked(verifyCandidate).mockResolvedValueOnce({ candidateId: id, repairVerified: true } as never);
    vi.mocked(writeFile).mockRejectedValueOnce("non-error write failure");
    await run("verify", id);
    failed("Candidate verification failed");
  });
});

describe("proposal CLI", () => {
  test("requires an executable without generating a proposal", async () => {
    await run("propose");
    failed(/Set REHEARSALOPS_TIRION_EXECUTABLE/);
    expect(generateRepairProposal).not.toHaveBeenCalled();
  });

  test("rejects relative executable configuration", async () => {
    vi.stubEnv("REHEARSALOPS_TIRION_EXECUTABLE", "relative-tirion");
    await run("propose");
    failed("Tirion adapter: configuration");
    expect(generateRepairProposal).not.toHaveBeenCalled();
  });

  test.each([true, false])("handles proposal generation and removes signal handlers (success=%s)", async (success) => {
    vi.stubEnv("REHEARSALOPS_TIRION_EXECUTABLE", executable);
    vi.mocked(createTirionAdapter).mockReturnValueOnce(adapter);
    const result = { proposal: { proposalId: id }, repairPerformed: false };
    const listeners = { interrupt: process.listeners("SIGINT"), terminate: process.listeners("SIGTERM") };
    if (success) {
      vi.mocked(generateRepairProposal).mockResolvedValueOnce(result as never);
      vi.mocked(mkdir).mockResolvedValueOnce(undefined);
      vi.mocked(writeFile).mockResolvedValueOnce(undefined);
    } else {
      vi.mocked(generateRepairProposal).mockRejectedValueOnce(new RepairProposalError("stale-source"));
    }
    await run("propose");
    const config = vi.mocked(createTirionAdapter).mock.calls[0]![0];
    expect(config).toMatchObject({ executablePath: executable, outputSchema: repairProposalOutputSchema });
    expect(generateRepairProposal).toHaveBeenCalledWith(adapter.run, expect.any(AbortSignal));
    expect(process.listeners("SIGINT")).toEqual(listeners.interrupt);
    expect(process.listeners("SIGTERM")).toEqual(listeners.terminate);
    if (success) {
      const evidenceFile = join("runtime", "repair-proposals", `${id}.json`);
      expect(writeFile).toHaveBeenCalledExactlyOnceWith(join(config.workingDirectory, evidenceFile), `${JSON.stringify(result, null, 2)}\n`, { flag: "wx" });
      expect(output()).toEqual({ ...result, evidenceFile });
      expect(process.exitCode).toBeUndefined();
    } else {
      failed("Repair proposal rejected: stale-source");
      expect(writeFile).not.toHaveBeenCalled();
    }
  });
});
