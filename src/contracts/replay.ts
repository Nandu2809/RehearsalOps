import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";

const root = new URL("../../", import.meta.url);
const inputs = ["src/agent-health/advisory.ts", "src/engine/intent.ts", "src/engine/challenger.ts", "src/contracts/status.ts", "src/agent-health/routing.ts", "src/orchestrator/repair-workflow.ts", "src/engine/incident.ts", "src/engine/worlds.ts", "package.json", "src/contracts/certificate.ts", "src/contracts/certificate-cli.ts", "src/repair/verify.ts",
  "src/repair/proposal.ts", "src/agent-health/rehearse.ts", "src/agent-health/proposal.ts",
  "src/integrations/tirion/process.ts", "src/contracts/notification.ts", "src/contracts/reliability.ts", "src/contracts/rehearse-cli.ts",
  "src/contracts/replay.ts", "src/engine/notification-worker.ts", "src/engine/notification-service.ts",
  "src/engine/rehearsal.ts", "src/engine/explore.ts", "package-lock.json", "tsconfig.json"] as const;

export function createReceipt<T>(evaluation: T) {
  const sources = Object.fromEntries(inputs.map(path => [path,
    createHash("sha256").update(readFileSync(new URL(path, root))).digest("hex")]));
  const revision = execFileSync("git", ["rev-parse", "--verify", "HEAD"], { cwd: fileURLToPath(root), encoding: "utf8" }).trim();
  return { receiptVersion: 1, revision, sources, nodeVersion: process.version,
    platform: process.platform, arch: process.arch, evaluation };
}

export function verifyReceipt(expected: unknown, replay: unknown) {
  const envelope = z.object({ receiptVersion: z.literal(1), revision: z.string().regex(/^[0-9a-f]{40}$/),
    sources: z.record(z.string(), z.string().regex(/^[0-9a-f]{64}$/)), nodeVersion: z.string(),
    platform: z.string(), arch: z.string(), evaluation: z.object({}).passthrough() }).strict();
  envelope.parse(expected);
  if (!isDeepStrictEqual(expected, replay)) throw new Error("Receipt differs from current inputs or reproduced evaluation");
}
