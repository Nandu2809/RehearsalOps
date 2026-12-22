import { expect, test } from 'vitest';
import { buildMorningReport, markdownReport } from '../../src/dashboard/morning-report.js';
import { assessQuality, identity } from '../../src/dashboard/quality.js';
import { configSchema, type Baseline, type Shift } from '../../src/scheduler/state.js';

const shiftId = '00000000-0000-4000-8000-000000000001';
const repairId = '00000000-0000-4000-8000-000000000002';
const candidateId = '00000000-0000-4000-8000-000000000003';
const epoch = Date.parse('2026-10-01T00:00:00Z');
const commit = 'a'.repeat(40);
const marker = '<script>PRIVATE_PROMPT_AND_SECRET</script>';
const iso = (ms: number) => new Date(ms).toISOString();
const quality = assessQuality(null, commit, epoch);
const baseline = (scenarioId: 'S01' | 'S02', accepted = 2): Baseline => ({ scenarioId,
  result: accepted === 1 ? 'PASS' : 'FAIL', totalAttemptedDeliveries: 2, actualAcceptedNotificationCount: accepted,
  observedTimeoutCount: scenarioId === 'S02' ? 1 : 0,
  invariantViolations: accepted === 1 ? [] : [`Expected 1 accepted notification, got ${accepted}`, `Unexpected exception on invocation 1: ${marker}`],
});
function shift(): Shift {
  return { version: 1, id: shiftId, mode: 'live', config: configSchema.parse({ durationMs: 300, intervalMs: 100 }),
    startedAt: epoch, deadline: epoch + 300, completedAt: epoch + 300, status: 'completed',
    cycles: [{ id: '00000000-0000-4000-8000-000000000004', slot: 1, scheduledAt: epoch + 100, startedAt: epoch + 106,
      completedAt: epoch + 120, baseline: [baseline('S01'), baseline('S02')], verification: null, decision: 'duplicate' }],
  };
}
function workflow(verdict: 'PASS' | 'FAIL'): Parameters<typeof buildMorningReport>[1][number] {
  const checkpoint = { id: 'cp-1', createdAt: iso(epoch + 110), phase: 'after_superstep', completedNodeIds: ['diagnosis', 'propose', 'verify'] as const, nextNodeIds: ['review'] as const };
  return {
    id: repairId, original: 'run-1', status: 'succeeded', recovery: null,
    stages: [{ name: 'diagnosis', agent: 'Omega · Diagnosis', status: 'verified', elapsedSeconds: 0.003 },
      { name: 'verify', agent: 'Workflow', status: 'verified', elapsedSeconds: null }],
    checkpoints: [{ ...checkpoint, completedNodeIds: [...checkpoint.completedNodeIds], nextNodeIds: [...checkpoint.nextNodeIds] }], continuations: [],
    candidate: { id: candidateId, title: 'Candidate', explanation: 'The worker omits the idempotency key, so the service treats each retry as a new acceptance', file: 'src/engine/notification-worker.ts', before: marker, after: marker, diff: marker,
      fingerprints: [{ artifact: 'Original source SHA-256', digest: 'a'.repeat(64) }, { artifact: 'Candidate source SHA-256', digest: 'b'.repeat(64) }] },
    verification: { candidateId, verdict, humanReviewStatus: verdict === 'PASS' ? 'awaiting-human-review' : 'not-eligible',
      baselineResults: [baseline('S01'), baseline('S02')], candidateResults: [baseline('S01', 1), baseline('S02', verdict === 'PASS' ? 1 : 2)],
      originalSourceSha256: 'a'.repeat(64), candidateSourceSha256: 'b'.repeat(64),
      regressionResults: [{ name: 'repeated delivery', passed: verdict === 'PASS' }] }, checks: [],
  };
}
const part = (report: ReturnType<typeof buildMorningReport>, id: string) => report.sections.find((section) => section.id === id)!;

test('completed shift reports the actual span and missed slots, not continuous uptime', () => {
  const report = buildMorningReport(shift(), [], quality);
  expect(part(report, 'execution').tables[0]!.rows).toEqual(expect.arrayContaining([
    ['Completed cycles', 1], ['Missed slots', 2], ['Recorded elapsed (seconds)', 0.3], ['Duplicate proposals prevented', 1],
  ]));
  expect(part(report, 'quality').tables[1]!.rows).toEqual([]);
  expect(part(report, 'execution').notes.join(' ')).toContain('not worker uptime');
  expect(report.log.map(({ type }) => type)).toEqual(['shift-started', 'missed-slot', 'cycle-started', 'cycle-completed', 'missed-slot', 'shift-completed']);
});

test.each(['running', 'paused'] as const)('distinguishes %s partial shift and trailing unobserved slots', (status) => {
  const partial = { ...shift(), status, completedAt: null };
  const report = buildMorningReport(partial, [], quality);
  expect(part(report, 'execution').tables[0]!.rows).toEqual(expect.arrayContaining([
    ['Completion (UTC)', null], ['Unobserved trailing slots', 1], ['Missed slots', 1], ['Recorded elapsed (seconds)', 0.12],
    ['Status', status === 'running' ? 'Running at last persistence (liveness unconfirmed)' : status],
  ]));
  expect(part(report, 'actions').notes.join(' ')).toContain('incomplete execution evidence');
});

test.each(['PASS', 'FAIL'] as const)('reports deterministic %s without disclosing raw candidate or error details', (verdict) => {
  const report = buildMorningReport(shift(), [workflow(verdict)], quality);
  expect(part(report, 'reliability').tables[1]!.rows[0]).toEqual([candidateId, 'S01', 0, 1, 0]);
  expect(part(report, 'quality').tables[1]!.rows[0]).toEqual([candidateId, verdict,
    verdict === 'PASS' ? 'awaiting-human-review' : 'not-eligible', 'a'.repeat(64), 'b'.repeat(64)]);
  expect(part(report, 'actions').notes.join(' ')).toContain(verdict === 'PASS' ? `Review candidate ${candidateId}` : 'Investigate failed regression');
  expect(part(report, 'agents').tables[0]!.rows[0]).toEqual([repairId, 'Omega Diagnosis Agent', 'verified', 0.003, 'cp-1']);
  const markdown = markdownReport(report);
  expect(markdown).toContain('## Chronological execution log');
  expect(markdown).toContain('Unexpected exception');
  expect(markdown).not.toContain('PRIVATE_PROMPT');
  expect(JSON.stringify(report)).not.toContain('PRIVATE_PROMPT');
});

test('checkpoint reuse is not inferred; recorded continuation and interruption are distinguished', () => {
  const ordinary = workflow('PASS');
  const resumed = { ...ordinary, status: 'interrupted' as const, continuations: [{ runId: 'run-2', checkpointId: 'cp-1' }] };
  const normal = buildMorningReport(shift(), [ordinary], quality);
  const recovery = buildMorningReport(shift(), [resumed], quality);
  expect(part(normal, 'recovery').tables[0]!.rows[0]).toContain('No continuation recorded');
  expect(part(normal, 'recovery').tables[3]!.rows).toEqual([]);
  expect(part(recovery, 'recovery').tables[0]!.rows[0]).toContain('Interruption evidence recorded');
  expect(part(recovery, 'recovery').tables[3]!.rows).toEqual([[repairId, 'cp-1', 'run-2']]);
  expect(recovery.log.find(({ type }) => type === 'checkpoint-persisted')).toMatchObject({ at: iso(epoch + 110), subject: 'cp-1' });
  expect(recovery.log.some(({ type }) => type.includes('resume'))).toBe(false);
});

test('unknown request and cost values stay unavailable despite accounted Omega requests', () => {
  const state = shift();
  state.cycles[0]!.repair = { id: repairId, fingerprint: 'b'.repeat(64), status: 'completed', recoveryAttempted: false,
    outcome: { omegaRunId: 'run-1', omegaTraceId: 'trace-1', omegaModelRequests: 2, tirionModelRequests: null,
      estimatedUsdMicros: null, subscriptionCoveredUsdMicros: null,
      verification: { candidateId, verdict: 'PASS', humanReviewStatus: 'awaiting-human-review' } } };
  state.cycles[0]!.decision = 'repair';
  const report = buildMorningReport(state, [], quality);
  expect(part(report, 'budget').tables[0]!.rows).toEqual(expect.arrayContaining([
    ['Reserved request budget', 4], ['Accounted Omega requests', 2], ['Observed Tirion requests', null],
    ['Total accounted requests', null], ['Tirion estimated cost (USD)', null], ['Tirion subscription-covered estimate (USD)', null],
  ]));
  expect(part(report, 'actions').notes.join(' ')).toContain('detailed execution evidence is unavailable');
});

test('missing or stale quality cannot authorize candidates or repository readiness', () => {
  const stale = assessQuality({ ...identity, status: 'recorded', analysisId: 'old', commitSha: commit,
    analyzedAt: iso(epoch - 86_400_001), gate: 'OK', coveragePercent: 88, lineCoveragePercent: null, branchCoveragePercent: null,
  }, commit, epoch);
  for (const gate of [quality, stale]) {
    const report = buildMorningReport(shift(), [], gate);
    expect(part(report, 'quality').tables[0]!.rows).toEqual(expect.arrayContaining([
      ['Repository evidence status', gate.status], ['Quality gate', null], ['Repository quality readiness', 'blocked'], ['Candidate quality readiness', 'blocked'],
    ]));
    expect(part(report, 'actions').notes.join(' ')).toContain('Resolve repository quality evidence');
  }
});
