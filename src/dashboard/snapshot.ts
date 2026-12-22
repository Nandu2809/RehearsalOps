import type { Check, DashboardSnapshot, Outcome, Status } from '../../frontend/src/data/contracts.js';
import type { Baseline } from '../scheduler/state.js';
import { candidateReadiness, quality } from './quality.js';
import { readRepair } from './workflows.js';
import { invalid, optional, type EvidenceStorage } from './storage.js';

function outcome(r: Baseline): Outcome {
  return { attempts: r.totalAttemptedDeliveries, accepted: r.actualAcceptedNotificationCount,
    timeouts: r.observedTimeoutCount, violations: r.invariantViolations };
}

export async function snapshot(storage: EvidenceStorage, id: string, commit?: string) {
  const state = await storage.shift(id);
  const reservations = state.cycles.flatMap((cycle) => cycle.repair ? [cycle.repair] : []);
  const workflows = (await Promise.all(reservations.map(async (repair) => {
    const record = await optional(() => readRepair(storage, repair.id));
    if (record && repair.outcome && (record.original !== repair.outcome.omegaRunId ||
        (record.verification && (record.verification.candidateId !== repair.outcome.verification.candidateId ||
          record.verification.verdict !== repair.outcome.verification.verdict)))) throw invalid();
    return record;
  }))).flatMap((record) => record ? [record] : []);
  const latestVerified = workflows.slice().reverse().find((record) => record.verification !== null)?.verification;
  const baseline = latestVerified?.baselineResults ?? state.cycles.at(-1)?.baseline ?? [];
  const scenarios = baseline.map((result, index) => ({
    id: result.scenarioId, name: latestVerified ? `Repair replay · ${latestVerified.candidateId}` : 'Latest recorded shift baseline',
    baseline: outcome(result), candidate: latestVerified ? outcome(latestVerified.candidateResults[index]!) : null,
  }));
  const used = reservations.every((repair) => repair.outcome && repair.outcome.tirionModelRequests !== null)
    ? reservations.reduce((total, repair) => total + repair.outcome!.omegaModelRequests + repair.outcome!.tirionModelRequests!, 0) : null;
  const amountKeys = ['estimatedUsdMicros', 'subscriptionCoveredUsdMicros'] as const;
  const costs = Object.fromEntries(amountKeys.map((key) => [key,
    reservations.length && reservations.every((repair) => repair.outcome?.[key] != null)
      ? reservations.reduce((total, repair) => total + repair.outcome![key]!, 0) : null,
  ])) as Record<(typeof amountKeys)[number], number | null>;
  const gate = await quality(storage, commit);
  const checks = workflows.flatMap((record) => record.checks);
  const verified = reservations.filter((repair) => repair.outcome?.verification.verdict === 'PASS').length;
  const costBasis = 'Recorded Tirion estimates only; excludes Omega and is not a provider bill.';
  const cycleEvidence = state.cycles.map((cycle): NonNullable<DashboardSnapshot['shift']['cycles']>[number] => {
    const baseline = cycle.baseline.some((result) => result.result === 'FAIL') ? 'FAIL' : 'PASS';
    const repair = cycle.repair?.outcome?.verification.verdict ?? null;
    const recheck = cycle.verification ? ('verdict' in cycle.verification ? cycle.verification.verdict : cycle.verification.error) : null;
    const completed = cycle.completedAt !== null;
    const status = cycle.repair?.status === 'uncertain' ? 'warning' : !completed ? 'running' :
      repair === 'PASS' || recheck === 'PASS' ? 'verified' :
      repair === 'FAIL' || recheck === 'FAIL' || baseline === 'FAIL' ? 'failed' :
      recheck === 'verification-error' ? 'warning' : 'verified';
    return { slot: cycle.slot, completed, baseline, repair, recheck, status };
  });
  const latestCycle = state.cycles.at(-1);
  const elapsedSeconds = ((state.completedAt ?? latestCycle?.completedAt ?? latestCycle?.startedAt ?? state.startedAt) - state.startedAt) / 1000;
  const timeline: DashboardSnapshot['shift']['timeline'] = state.cycles.map((cycle, index) => ({
    time: new Date(cycle.startedAt).toISOString(), title: `Cycle ${cycle.slot + 1} · ${cycle.decision}`,
    detail: `Baseline: ${cycle.baseline.map((r) => `${r.scenarioId} ${r.result}`).join(', ')}${cycle.repair ? `; repair ${cycle.repair.status}${cycle.repair.recovery ? ` (${cycle.repair.recovery})` : ''}` : ''}${cycle.verification ? `; recheck ${'verdict' in cycle.verification ? cycle.verification.verdict : cycle.verification.error}` : ''}`,
    status: cycleEvidence[index]!.status,
  })).reverse();
  timeline.push({ time: new Date(state.startedAt).toISOString(), title: 'Shift started', detail: state.mode, status: 'neutral' });
  const completed = state.cycles.filter((cycle) => cycle.completedAt !== null).length;
  if (state.completedAt !== null) timeline.unshift({ time: new Date(state.completedAt).toISOString(), title: 'Shift completed', detail: state.mode, status: 'neutral' });
  const data: DashboardSnapshot = {
    shift: {
      id, status: ({ running: 'running', completed: 'neutral', paused: 'warning', 'needs-inspection': 'warning' } satisfies Record<typeof state.status, Status>)[state.status],
      mode: state.mode, recordedStatus: state.status, completed, scheduled: Math.ceil(state.config.durationMs / state.config.intervalMs),
      verified, duplicates: state.cycles.filter((cycle) => cycle.decision === 'duplicate').length,
      budget: { used, limit: state.config.maxModelRequests }, timeline, cycles: cycleEvidence, elapsedSeconds,
    },
    stages: workflows.at(-1)?.stages ?? [], scenarios,
    repairs: workflows.flatMap((record) => record.candidate ? [{ ...record.candidate, checks: record.checks,
      reviewStatus: record.verification?.humanReviewStatus ?? 'No verification recorded' }] : []),
    recoveries: workflows.flatMap((record) => record.recovery ? [record.recovery] : []),
    quality: {
      gate: gate.status === 'recorded' ? { name: 'SonarQube quality gate', result: `${gate.gate} · ${gate.analyzedAt}`, status: gate.gate === 'OK' ? 'verified' : gate.gate === 'ERROR' ? 'failed' : 'warning' }
        : { name: 'SonarQube quality gate', result: `${gate.status}: ${gate.reason}`, status: 'warning' },
      coveragePercent: gate.status === 'recorded' ? gate.coveragePercent : null,
      lineCoveragePercent: gate.status === 'recorded' ? gate.lineCoveragePercent : null,
      branchCoveragePercent: gate.status === 'recorded' ? gate.branchCoveragePercent : null,
      ...(gate.status === 'recorded' ? { projectKey: gate.projectKey } : {}),
      repositoryReadiness: gate.readiness,
      candidateReadiness,
      ...('commitSha' in gate ? { commitSha: gate.commitSha } : {}),
      regressions: checks.filter((check: Check) => check.name !== 'Candidate verification'),
      subscriptionCoveredUsd: costs.subscriptionCoveredUsdMicros === null ? null : costs.subscriptionCoveredUsdMicros / 1e6,
      estimate: costs.estimatedUsdMicros === null ? null : { amount: costs.estimatedUsdMicros / 1e6, currency: 'USD', basis: costBasis },
    },
    reports: [{ id, summary: `${completed} cycles completed; ${verified} candidates verified. Persisted status: ${state.status}.`, checks }],
  };
  const cycles = state.cycles.map(({ id, slot, scheduledAt, startedAt, completedAt, baseline, verification, decision, repair }) => ({
    id, slot, scheduledAt, startedAt, completedAt, baseline, verification, decision,
    repair: repair ? { id: repair.id, status: repair.status, recovery: repair.recovery, verification: repair.outcome?.verification } : null,
  }));
  return { data, costs, cycles, workflows };
}
