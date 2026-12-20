import { EventEmitter } from "node:events";
import { resolve } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createTirionAdapter } from "../../src/integrations/tirion/index.js";

const { spawn } = vi.hoisted(() => ({ spawn: vi.fn() }));
vi.mock("node:child_process", () => ({ spawn }));

const executablePath = resolve("test-fixture", "tirion.exe");
const workingDirectory = resolve("test-fixture", "synthetic-workspace");
const marker = "REHEARSALOPS_TIRION_ADAPTER_READY";
const adapter = createTirionAdapter({ executablePath, workingDirectory });

function receipt() {
  return {
    schema_version: 1, session_id: "sess_0123456789abcdef", outcome: { status: "completed" },
    exit_code: 0, exit_classification: "success", final_text: marker,
    tools: { calls: 0, successes: 0, errors: 0, denials: 0 },
    permissions: { mode: "fail-on-ask", auto_approved: 0, denied: 0 },
    provider: "test-provider", effective_model: "test-model", model_steps: 1,
    sandbox_degraded: false, approval_bypass: false,
    effective_restrictions: {
      deny_patterns: ["*"], no_subagents: true, no_memory_auto_save: true,
      max_model_requests: 2, max_output_tokens: 512,
    },
    usage: { turn: { input_tokens: 123, output_tokens: 12, provider_request_attempts: 1,
      estimated_usd_micros: 30, subscription_covered_usd_micros: 30, private_detail: "must-not-copy" } },
    private_diagnostic: "must-not-copy",
  };
}

class MockChild extends EventEmitter {
  pid: number | undefined = 1234;
  exitCode: number | null = null;
  signalCode: NodeJS.Signals | null = null;
  stdin = new PassThrough();
  stdout = new PassThrough();
  stderr = new PassThrough();
  kill = vi.fn(() => true);
  unref = vi.fn();

  finish(payload: unknown = receipt(), code = 0, signal: NodeJS.Signals | null = null) {
    this.stdout.write(typeof payload === "string" ? payload : JSON.stringify(payload));
    this.exitCode = code;
    this.signalCode = signal;
    this.emit("close", code, signal);
  }
}

let child: MockChild;
beforeEach(() => {
  child = new MockChild();
  spawn.mockReset().mockReturnValue(child);
});
afterEach(() => vi.useRealTimers());

describe("controlled Tirion adapter (mocked subprocess; no provider calls)", () => {
  test("passes fixed arguments and UTF-8 stdin and projects only allowed evidence", async () => {
    const run = adapter.run("Réponds avec le marqueur.", { expectedAnswer: marker });
    expect(spawn).toHaveBeenCalledExactlyOnceWith(executablePath, [
      "--mode", "ask", "--access", "manual", "--shell-sandbox", "required",
      "--prompt-permission-mode", "fail-on-ask", "--deny-tool", "*", "--no-subagents",
      "--no-memory-auto-save", "--in-process", "--timeout", "90", "--max-model-requests", "2",
      "--max-output-tokens", "512", "--format", "result-json", "--quiet", "--prompt", "-",
    ], { cwd: workingDirectory, shell: false, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    expect(child.stdin.read().toString("utf8")).toBe("Synthetic RehearsalOps task:\nRéponds avec le marqueur.");
    child.stderr.write("must-not-copy");
    child.finish();
    const result = await run;
    expect(result).toMatchObject({ answer: marker, evidence: {
      sessionId: "sess_0123456789abcdef", exitClassification: "success", modelSteps: 1, providerRequestAttempts: 1,
      provider: "test-provider", effectiveModel: "test-model", durationMs: expect.any(Number),
      startedAt: expect.any(String), finishedAt: expect.any(String),
      tokens: { input_tokens: 123, output_tokens: 12 }, cost: { estimatedUsdMicros: 30, subscriptionCoveredUsdMicros: 30 },
      security: { sandboxDegraded: false, approvalBypass: false, denyAllTools: true },
    } });
    expect(JSON.stringify(result)).not.toContain("must-not-copy");
    expect(child.kill).not.toHaveBeenCalled();
  });

  test("uses fixed schema flags and accepts the native object without a text answer", async () => {
    const schema = { type: "object", properties: { choice: { type: "string" } } };
    const structured = createTirionAdapter({ executablePath, workingDirectory, outputSchema: schema });
    const run = structured.run("Synthetic structured test");
    expect(spawn.mock.calls[0]?.[1].slice(-4)).toEqual([
      "--output-schema", JSON.stringify(schema), "--output-schema-retries", "0",
    ]);
    child.finish({ ...receipt(), final_text: undefined, structured_output: { choice: "synthetic" } });
    await expect(run).resolves.toMatchObject({ structuredOutput: { choice: "synthetic" } });
  });

  test.each([{}, { structured_output: { choice: "synthetic" }, structured_output_error: "failure" }])(
    "rejects a native structured response without a clean structured result (%j)", async (fields) => {
      const structured = createTirionAdapter({ executablePath, workingDirectory, outputSchema: { type: "object" } });
      const run = structured.run("Synthetic structured test");
      child.finish({ ...receipt(), ...fields });
      await expect(run).rejects.toMatchObject({ code: "invalid-structured-result" });
    },
  );

  test.each([
    ["incorrect answer", { ...receipt(), final_text: "different" }, 0, "unexpected-answer"],
    ["invalid JSON", "not JSON", 0, "invalid-json"],
    ["invalid result schema", { ...receipt(), model_steps: "1" }, 0, "invalid-result"],
    ["missing answer", { ...receipt(), final_text: "  " }, 0, "invalid-result"],
    ["non-zero actual exit even with a successful receipt", receipt(), 1, "exit"],
    ["non-zero receipt exit even with successful process exit", { ...receipt(), exit_code: 2 }, 0, "exit"],
    ["sandbox degradation", { ...receipt(), sandbox_degraded: true }, 0, "security"],
    ["approval bypass", { ...receipt(), approval_bypass: true }, 0, "security"],
    ["automatic approval", { ...receipt(), permissions: { ...receipt().permissions, auto_approved: 1 } }, 0, "security"],
    ["unexpected tool execution", { ...receipt(), tools: { ...receipt().tools, calls: 1, successes: 1 } }, 0, "security"],
    ["missing deny-all", { ...receipt(), effective_restrictions: { ...receipt().effective_restrictions, deny_patterns: ["shell"] } }, 0, "security"],
  ] as const)("rejects %s without retrying", async (_name, payload, code, expected) => {
    const run = adapter.run("Synthetic test", { expectedAnswer: marker });
    child.finish(payload, code);
    await expect(run).rejects.toMatchObject({ code: expected });
    expect(spawn).toHaveBeenCalledTimes(1);
  });

  test("enforces the parent-side timeout even if the child never closes", async () => {
    vi.useFakeTimers();
    const check = expect(adapter.run("Synthetic test")).rejects.toMatchObject({ code: "timeout" });
    await vi.advanceTimersByTimeAsync(95_000);
    await check;
    expect(child.kill).toHaveBeenCalledExactlyOnceWith("SIGKILL");
    expect(spawn).toHaveBeenCalledTimes(1);
  });

  test("cancels before spawn or during execution", async () => {
    await expect(adapter.run("Synthetic test", { signal: AbortSignal.abort() })).rejects.toMatchObject({ code: "cancelled" });
    expect(spawn).not.toHaveBeenCalled();
    const controller = new AbortController();
    const run = adapter.run("Synthetic test", { signal: controller.signal });
    controller.abort();
    await expect(run).rejects.toMatchObject({ code: "cancelled" });
    expect(child.kill).toHaveBeenCalledExactlyOnceWith("SIGKILL");
  });

  test("handles a missing executable without exposing the native error or signalling any PID", async () => {
    child.pid = undefined;
    const run = adapter.run("Synthetic test");
    child.emit("error", Object.assign(new Error("private path"), { code: "ENOENT" }));
    await expect(run).rejects.toMatchObject({ code: "spawn", message: "Tirion adapter: spawn" });
    expect(child.kill).not.toHaveBeenCalled();
  });

  test.each(["stdout", "stderr"] as const)("bounds %s across multiple chunks", async (name) => {
    const run = adapter.run("Synthetic test");
    child[name].write(Buffer.alloc(32 * 1024));
    child[name].write(Buffer.alloc(32 * 1024 + 1));
    await expect(run).rejects.toMatchObject({ code: "output-limit" });
    expect(child.kill).toHaveBeenCalledExactlyOnceWith("SIGKILL");
  });

  test("rejects relative configuration and invalid prompts before spawn", async () => {
    expect(() => createTirionAdapter({ executablePath: "tirion.exe", workingDirectory })).toThrow("configuration");
    await expect(adapter.run(" ")).rejects.toMatchObject({ code: "invalid-prompt" });
    expect(spawn).not.toHaveBeenCalled();
  });
});
