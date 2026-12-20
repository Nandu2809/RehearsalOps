import { isAbsolute } from "node:path";
import { performance } from "node:perf_hooks";
import { runProcess, TirionAdapterError } from "./process.js";
import { validateResult } from "./result.js";

export { TirionAdapterError } from "./process.js";

export interface TirionHostConfig {
  /** Absolute path to the installed executable, chosen by the trusted host, not the model. */
  executablePath: string;
  /** Absolute path to the trusted workspace containing only synthetic project data. */
  workingDirectory: string;
}

export interface TirionRunOptions {
  signal?: AbortSignal;
  /** Optional exact answer supplied by the host (outer answer whitespace is ignored). */
  expectedAnswer?: string;
}

function trustedPath(value: string) {
  return typeof value === "string" && !value.includes("\0") && isAbsolute(value) &&
    (process.platform !== "win32" || /^[A-Za-z]:[/\\]/.test(value));
}

export function createTirionAdapter({ executablePath, workingDirectory }: TirionHostConfig) {
  if (!trustedPath(executablePath) || !trustedPath(workingDirectory) ||
      (process.platform === "win32" && !/\.exe$/i.test(executablePath))) {
    throw new TirionAdapterError("configuration");
  }
  return Object.freeze({
    async run(prompt: string, { signal, expectedAnswer }: TirionRunOptions = {}) {
      // Always start with ordinary text, never a headless local command or file directive.
      if (typeof prompt !== "string" || !prompt.trim() || Buffer.byteLength(prompt, "utf8") > 8192 || prompt.includes("\0")) {
        throw new TirionAdapterError("invalid-prompt");
      }
      const startedAt = new Date().toISOString();
      const start = performance.now();
      const { stdout, exitCode } = await runProcess(executablePath, workingDirectory,
        `Synthetic RehearsalOps task:\n${prompt}`, 95_000, signal);
      const result = validateResult(stdout, exitCode);
      if (expectedAnswer !== undefined && result.answer !== expectedAnswer) {
        throw new TirionAdapterError("unexpected-answer");
      }
      return {
        answer: result.answer, // Untrusted model text; not included in the evidence or printed by the smoke command.
        evidence: {
          ...result.evidence,
          startedAt,
          finishedAt: new Date().toISOString(),
          durationMs: Math.round(performance.now() - start),
        },
      };
    },
  });
}

export type TirionExecution = Awaited<ReturnType<ReturnType<typeof createTirionAdapter>["run"]>>;
