import { createHash } from 'node:crypto';
import { z } from 'zod';
import { repairProposalSchema } from '../repair/proposal.js';
import { validateCandidateArtifacts } from '../repair/verify.js';
import { baselineSchema } from '../scheduler/state.js';
import { invalid, parseBytes, sha, uuid, type EvidenceStorage } from './storage.js';

const receipt = z.object({ proposal: repairProposalSchema, repairPerformed: z.literal(false) });
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
export const candidateRef = z.object({ proposalId: uuid, sha256: sha });

export async function proposal(storage: EvidenceStorage, id: string, expectedHash?: string) {
  const bytes = await storage.bytes(['runtime', 'repair-proposals', `${id}.json`], 128 * 1024);
  if (expectedHash && hash(bytes) !== expectedHash) throw invalid();
  const value = receipt.parse(parseBytes(bytes)).proposal;
  if (value.proposalId !== id) throw invalid();
  return value;
}

export async function candidate(storage: EvidenceStorage, id: string) {
  const root = ['runtime', 'repair-candidates', id];
  await storage.path([...root, 'manifest.json'], true, 128 * 1024);
  for (const name of ['notification-worker.ts', 'candidate.diff']) await storage.path([...root, name], true, 128 * 1024);
  await storage.path(['src', 'engine', 'notification-worker.ts'], true, 128 * 1024);
  const saved = await proposal(storage, id);
  // Reuse the existing pure artifact validator; do not import or invoke the rehearsal entry point.
  const workspace = await storage.path([], false);
  const validated = await validateCandidateArtifacts(workspace, id).catch(() => { throw invalid(); });
  const change = validated.manifest.changedLines[0]!;
  return {
    id, title: 'Notification delivery idempotency', explanation: saved.rootCauseExplanation,
    file: saved.targetFixture.path, before: change.before, after: change.after, diff: validated.sourceDiff,
    fingerprints: [
      { artifact: 'Original source SHA-256', digest: validated.originalSourceSha256 },
      { artifact: 'Candidate source SHA-256', digest: validated.candidateSourceSha256 },
    ],
  };
}

const scenarioResult = z.object(baselineSchema.shape).transform((result) => ({ ...result,
  invariantViolations: result.invariantViolations.map((issue) => issue.replace(/^(Unexpected exception on invocation \d+):.*$/s, '$1')),
}));
const regressionName = z.enum(['different notifications', 'repeated delivery', 'conflicting idempotency key',
  'timeout behavior', 'invalid jobs rejected at schema boundary']);
export const verificationRecord = z.object({
  candidateId: uuid, originalSourceSha256: sha, candidateSourceSha256: sha,
  verdict: z.enum(['PASS', 'FAIL']), humanReviewStatus: z.enum(['awaiting-human-review', 'not-eligible']),
  baselineResults: z.tuple([scenarioResult, scenarioResult]), candidateResults: z.tuple([scenarioResult, scenarioResult]),
  regressionResults: z.array(z.object({ name: regressionName, passed: z.boolean() })).max(20),
}).refine((v) => [v.baselineResults, v.candidateResults].every((r) => r[0].scenarioId === 'S01' && r[1].scenarioId === 'S02') &&
  (v.verdict === 'PASS') === (v.humanReviewStatus === 'awaiting-human-review'));


