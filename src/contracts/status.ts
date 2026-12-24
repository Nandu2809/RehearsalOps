import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import type { certifyCandidate } from "./certificate.js";

const hash = z.string().regex(/^[a-f0-9]{64}$/);
const envelope = z.strictObject({
  receiptVersion: z.literal(1), revision: z.string().regex(/^[a-f0-9]{40}$/),
  sources: z.record(z.string(), hash), nodeVersion: z.string(), platform: z.string(), arch: z.string(),
  evaluation: z.object({ fixture: z.literal("candidate"), candidateId: z.uuid(), originalSourceSha256: hash,
    candidateSourceSha256: hash, contractDigest: hash, passed: z.boolean(), checks: z.array(z.unknown()).min(1),
    challenges: z.array(z.unknown()).min(1), health: z.array(z.unknown()).min(1) }),
});
export function evidenceStatus(saved: unknown, fresh: Awaited<ReturnType<typeof certifyCandidate>>) {
  if (saved === undefined) return { state: "UNAVAILABLE", reasons: ["missing receipt"] };
  const version = z.object({ receiptVersion: z.int().positive() }).safeParse(saved);
  if (version.success && version.data.receiptVersion !== 1)
    return { state: "INCOMPATIBLE", reasons: ["receipt version"] };
  const result = envelope.safeParse(saved);
  if (!result.success || result.data.evaluation.candidateId !== fresh.evaluation.candidateId)
    return { state: "INVALID", reasons: ["structure or candidate identity"] };
  const old = result.data;
  const reasons: string[] = [];
  for (const key of ["revision","nodeVersion","platform","arch"] as const)
    if (old[key] !== fresh[key]) reasons.push(key);
  for (const [path, digest] of Object.entries(fresh.sources))
    if (old.sources[path] !== digest) reasons.push(path);
  for (const key of ["contractDigest","candidateSourceSha256","originalSourceSha256"] as const)
    if (old.evaluation[key] !== fresh.evaluation[key]) reasons.push(key);
  if (reasons.length) return { state: "STALE", reasons };
  if (!isDeepStrictEqual(saved, fresh)) return { state: "INVALID", reasons: ["replay mismatch"] };
  return { state: "CURRENT", reasons, passed: fresh.evaluation.passed };
}
