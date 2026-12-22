import { z } from 'zod';
import { optional, parseBytes, type EvidenceStorage } from './storage.js';

export const projectKey = 'Nandu2809_RehearsalOps';
export const qualityFile = ['runtime', 'dashboard-quality.json'] as const;
export const commitSchema = z.string().regex(/^[a-f0-9]{40}$/);
export const metrics = ['coverage', 'line_coverage', 'branch_coverage'] as const;
const percentage = z.number().min(0).max(100).nullable();
export const identity = {
  version: 2, source: 'sonarqube', projectKey, scope: 'repository-main',
} as const;
const header = {
  version: z.literal(identity.version), source: z.literal(identity.source),
  projectKey: z.literal(projectKey), scope: z.literal(identity.scope),
};
const absent = z.strictObject({ ...header, status: z.literal('unavailable') });
export const recordedQuality = z.strictObject({
  ...header, status: z.literal('recorded'), analysisId: z.string().regex(/^[\w-]{1,128}$/),
  commitSha: commitSchema, analyzedAt: z.iso.datetime(),
  gate: z.enum(['OK', 'ERROR', 'WARN', 'NONE']), coveragePercent: percentage,
  lineCoveragePercent: percentage, branchCoveragePercent: percentage,
});
const artifact = z.discriminatedUnion('status', [recordedQuality, absent]);
const maxAgeMs = 24 * 60 * 60 * 1000;

type Readiness = { status: 'ready' | 'blocked'; reason: string };
export const candidateReadiness: Readiness = {
  status: 'blocked', reason: 'No isolated, candidate-bound SonarQube analysis is supported; deterministic checks are separate.',
};

export function assessQuality(value: unknown, expected?: string, now = Date.now()) {
  const blocked = (reason: string): Readiness => ({ status: 'blocked', reason });
  const unavailable = (reason: string) => ({ status: 'unavailable' as const, reason, readiness: blocked(reason) });
  if (!commitSchema.safeParse(expected).success) return unavailable('No valid expected commit configured');
  if (value === null) return unavailable('No recorded SonarQube evidence');
  const parsed = artifact.safeParse(value);
  if (!parsed.success) return unavailable('Invalid or unsupported recorded SonarQube evidence');
  if (parsed.data.status === 'unavailable') return unavailable('No successful SonarQube collection is available');
  const record = parsed.data;
  const age = now - Date.parse(record.analyzedAt);
  const reason = record.commitSha !== expected ? 'Recorded analysis belongs to a different commit' :
    age < 0 ? 'Recorded analysis timestamp is in the future' : age > maxAgeMs ? 'Recorded analysis is older than 24 hours' : null;
  if (reason) return { status: 'stale' as const, reason, commitSha: record.commitSha, analyzedAt: record.analyzedAt, readiness: blocked(reason) };
  const readiness = record.gate !== 'OK' ? blocked(`SonarQube gate is ${record.gate}`) :
    record.coveragePercent === null ? blocked('Overall SonarQube coverage was not reported') :
      { status: 'ready' as const, reason: 'Fresh, matching repository analysis passed its quality gate' };
  return { ...record, readiness };
}

export async function quality(storage: EvidenceStorage, expected?: string) {
  let value: unknown;
  try {
    const bytes = await optional(() => storage.bytes([...qualityFile], 16 * 1024));
    value = bytes ? parseBytes(bytes) : null;
  } catch { value = undefined; }
  return assessQuality(value, expected);
}
