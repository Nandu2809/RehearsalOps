import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { schedulerHost } from "../../src/scheduler/host.js";
import { inspectShift, runShift } from "../../src/scheduler/scheduler.js";
import { configSchema, type Shift } from "../../src/scheduler/state.js";

vi.mock("../../src/scheduler/scheduler.js", { spy: true });
vi.mock("../../src/scheduler/host.js", { spy: true });
const id = "d81bcd4b-19c7-4012-9c2d-5cf2a58d8b4d";
const argv = process.argv;
const exitCode = process.exitCode;
const state: Shift = { version: 1, id, status: "completed", startedAt: 0, completedAt: 2000,
  deadline: 2000, mode: "offline", cycles: [], config: configSchema.parse({ durationMs: 2000, intervalMs: 500, maxModelRequests: 0, maxRepairAttempts: 0 }) };

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("REHEARSALOPS_TIRION_EXECUTABLE", undefined);
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  process.exitCode = undefined;
});
afterEach(() => {
  process.argv = argv;
  process.exitCode = exitCode;
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});
async function cli(...args: string[]) {
  process.argv = [...argv.slice(0, 2), ...args];
  await import("../../src/scheduler/cli.js");
}

test.each([[], ["inspect"], ["resume", id, "extra"], ["unknown"]])("rejects invalid CLI arguments %j", async (...args) => {
  await cli(...args);
  expect(console.error).toHaveBeenCalledWith(expect.stringContaining("Usage:"));
  expect(runShift).not.toHaveBeenCalled();
  expect(process.exitCode).toBe(1);
});

test.each([["--duration-ms", "1e3"], ["--interval-ms", "0"], ["--offline", "--max-model-requests", "1"], ["--unknown"]])("rejects invalid start options %j", async (...args) => {
  await cli("start", ...args);
  expect(runShift).not.toHaveBeenCalled();
  expect(process.exitCode).toBe(1);
});

test("defaults an offline run to a real short interval and zero model access", async () => {
  vi.mocked(runShift).mockImplementationOnce(async (_workspace, _deps, _command, _signal, onOpen) => {
    onOpen?.(id);
    return state;
  });
  await cli("start", "--offline");
  expect(console.error).toHaveBeenCalledWith(`shiftId=${id}`);
  expect(schedulerHost).toHaveBeenCalledWith(expect.any(String), undefined);
  expect(runShift).toHaveBeenCalledWith(expect.any(String), expect.any(Object), { start: state.config, mode: "offline" }, expect.any(AbortSignal), expect.any(Function));
  expect(console.log).toHaveBeenCalledWith(JSON.stringify(state, null, 2));
  expect(process.exitCode).toBeUndefined();
});

test("requires trusted credentials configuration before a live start", async () => {
  await cli("start");
  expect(console.error).toHaveBeenCalledWith(expect.stringContaining("REHEARSALOPS_TIRION_EXECUTABLE"));
  expect(schedulerHost).not.toHaveBeenCalled();
});

test("inspects without constructing a provider", async () => {
  vi.mocked(inspectShift).mockResolvedValueOnce(state);
  await cli("inspect", id);
  expect(inspectShift).toHaveBeenCalledWith(expect.any(String), id);
  expect(schedulerHost).not.toHaveBeenCalled();
  expect(console.log).toHaveBeenCalledWith(JSON.stringify(state, null, 2));
});

test.each([["paused", 130], ["needs-inspection", 1]] as const)("resumes with persisted mode and reports %s", async (status, code) => {
  vi.mocked(inspectShift).mockResolvedValueOnce(state);
  vi.mocked(runShift).mockResolvedValueOnce({ ...state, status, completedAt: null });
  await cli("resume", id);
  expect(runShift).toHaveBeenCalledWith(expect.any(String), expect.any(Object), { resume: id, mode: "offline" }, expect.any(AbortSignal), expect.any(Function));
  expect(process.exitCode).toBe(code);
});
