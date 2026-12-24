import { spawn } from "node:child_process";
import { TextDecoder } from "node:util";

export type TirionErrorCode = "configuration" | "invalid-prompt" | "spawn" | "io" | "timeout" |
  "cancelled" | "output-limit" | "invalid-json" | "invalid-result" | "invalid-structured-result" |
  "exit" | "security" | "unexpected-answer";

export class TirionAdapterError extends Error {
  readonly code: TirionErrorCode;

  constructor(code: TirionErrorCode, field?: string) {
    super(`Tirion adapter: ${code}${field ? ` (${field})` : ""}`);
    this.code = code;
    this.name = "TirionAdapterError";
  }
}

const args = Object.freeze([
  "--mode", "ask", "--access", "manual", "--shell-sandbox", "required",
  "--prompt-permission-mode", "fail-on-ask", "--deny-tool", "*", "--no-subagents",
  "--no-memory-auto-save", "--in-process", "--timeout", "90", "--max-model-requests", "2",
  "--max-output-tokens", "512", "--format", "result-json", "--quiet", "--prompt", "-",
]);
const streamLimit = 64 * 1024;

export function runProcess(executable: string, cwd: string, prompt: string, timeoutMs: number,
  signal?: AbortSignal, outputSchema?: string) {
  return new Promise<{ stdout: string; exitCode: number }>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new TirionAdapterError("cancelled"));
      return;
    }
    let child;
    try {
      const invocation = outputSchema === undefined ? args :
        [...args, "--output-schema", outputSchema, "--output-schema-retries", "0"];
      child = spawn(executable, invocation, { cwd, shell: false, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    } catch {
      reject(new TirionAdapterError("spawn"));
      return;
    }
    const process = child;
    let settled = false;
    let outBytes = 0;
    let errBytes = 0;
    const chunks: Buffer[] = [];
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", cancel);
    };
    function fail(code: TirionErrorCode) {
      if (settled) return;
      settled = true;
      cleanup();
      // Keep the error listeners installed while the terminated child and its pipes close.
      if (process.pid !== undefined && process.exitCode === null && process.signalCode === null) {
        try { process.kill("SIGKILL"); } catch { /* The deadline still bounds the caller. */ }
      }
      process.stdin.destroy();
      process.stdout.destroy();
      process.stderr.destroy();
      process.unref();
      reject(new TirionAdapterError(code));
    }
    const cancel = () => fail("cancelled");
    const timer = setTimeout(() => fail("timeout"), timeoutMs);
    process.on("error", () => fail(process.pid === undefined ? "spawn" : "io"));
    for (const stream of [process.stdin, process.stdout, process.stderr]) {
      stream.on("error", () => fail("io"));
    }
    process.stdout.on("data", (chunk: Buffer) => {
      if (settled) return;
      outBytes += chunk.length;
      if (outBytes > streamLimit) fail("output-limit");
      else chunks.push(chunk);
    });
    process.stderr.on("data", (chunk: Buffer) => {
      // Count and drain, but never retain or expose diagnostic text.
      errBytes += chunk.length;
      if (errBytes > streamLimit) fail("output-limit");
    });
    process.once("close", (exitCode, terminationSignal) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (exitCode !== 0 || terminationSignal !== null) {
        reject(new TirionAdapterError("exit"));
        return;
      }
      try {
        resolve({ stdout: new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks, outBytes)), exitCode });
      } catch {
        reject(new TirionAdapterError("invalid-json"));
      }
    });
    signal?.addEventListener("abort", cancel, { once: true });
    if (signal?.aborted) cancel();
    else process.stdin.end(prompt, "utf8");
  });
}
