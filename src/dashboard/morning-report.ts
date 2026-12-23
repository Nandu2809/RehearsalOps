import type { MorningReport, ReportSection, ReportValue } from '../../frontend/src/data/morning-report.js';
import { requestsPerRepair, type Baseline, type Shift } from '../scheduler/state.js';
import { candidateReadiness, type quality } from './quality.js';
import type { readRepair } from './workflows.js';

const timestamp = (ms: number | null) => ms === null ? null : new Date(ms).toISOString();
type Workflow = Awaited<ReturnType<typeof readRepair>>;
type Quality = Awaited<ReturnType<typeof quality>>;
const fields = (title: string, rows: [string, ReportValue][]) => ({ title, columns: ['Metric', 'Recorded value'], rows });
const section = (id: string, title: string, notes: string[], tables: ReportSection['tables'] = []): ReportSection => ({ id, title, notes, tables });
const agents = [ ['diagnosis', 'Omega Diagnosis Agent'], ['propose', 'Tirion Repair Worker'],
  ['verify', 'Deterministic Verification'], ['review', 'Omega Advisory Review'] ] as const;

function violation(value: string) {
  if (/^Expected 1 accepted notification, got \d+$/.test(value)) return 'Accepted notification count mismatch';
  if (/^Expected 2 delivery attempts, got \d+$/.test(value)) return 'Attempt count mismatch';
  if (/^Expected [01] timeouts, got \d+$/.test(value)) return 'Timeout count mismatch';
  if (/^Unexpected timeout on invocation [12]$/.test(value)) return 'Unexpected timeout';
  if (value.startsWith('Unexpected exception on invocation ')) return 'Unexpected exception (details omitted)';
  if (value === 'Accepted notification has an unexpected logical identity') return 'Unexpected notification identity';
  return 'Unclassified invariant violation (details omitted)';
}

function experiment(result: Baseline): ReportValue[] {
  return [result.result, result.totalAttemptedDeliveries, result.actualAcceptedNotificationCount,
    Math.max(0, result.actualAcceptedNotificationCount - 1), result.observedTimeoutCount,
    result.invariantViolations.map(violation).join('; ') || 'None recorded'];
}

function sumKnown<T>(values: T[], select: (value: T) => number | null | undefined) {
  const numbers = values.map(select);
  return numbers.some((number) => number == null) ? null : numbers.reduce<number>((sum, number) => sum + (number ?? 0), 0);
}

export function buildMorningReport(state: Shift, workflows: Workflow[], gate: Quality): MorningReport {
  const cycles = state.cycles;
  const attempts = cycles.flatMap((cycle) => cycle.repair ? [cycle.repair] : []);
  const scheduled = Math.ceil(state.config.durationMs / state.config.intervalMs);
  const completed = cycles.filter((cycle) => cycle.completedAt !== null).length;
  const last = cycles.at(-1);
  const observedThrough = state.completedAt ?? last?.completedAt ?? last?.startedAt ?? state.startedAt;
  const occupied = new Set(cycles.map((cycle) => cycle.slot));
  const observedSlots = state.completedAt !== null ? scheduled : (last?.slot ?? -1) + 1;
  const missed = Array.from({ length: observedSlots }, (_, slot) => slot).filter((slot) => !occupied.has(slot));
  const failedBaselines = cycles.filter((cycle) => cycle.baseline.some((scenario) => scenario.result === 'FAIL'));
  const duplicates = cycles.filter((cycle) => cycle.decision === 'duplicate').length;
  const actionItems: string[] = [];
  const log: MorningReport['log'] = [];
  const event = (at: string, type: string, subject: string, detail: string) => log.push({ at, type, subject, detail });
  event(timestamp(state.startedAt)!, 'shift-started', state.id, `Recorded mode: ${state.mode}`);
  if (state.completedAt !== null) event(timestamp(state.completedAt)!, 'shift-completed', state.id, 'Completion persisted');
  for (const slot of missed) event(timestamp(state.startedAt + slot * state.config.intervalMs)!, 'missed-slot', `Cycle ${slot + 1}`, 'Scheduled timestamp; no cycle persisted for this slot');
  for (const cycle of cycles) {
    const subject = `Cycle ${cycle.slot + 1}`;
    event(timestamp(cycle.startedAt)!, 'cycle-started', subject, `Decision: ${cycle.decision}; ${cycle.baseline.map((row) => `${row.scenarioId} ${row.result}`).join(', ')}`);
    if (cycle.completedAt !== null) event(timestamp(cycle.completedAt)!, 'cycle-completed', subject, 'Completion persisted');
    if (cycle.verification && (!('verdict' in cycle.verification) || cycle.verification.verdict === 'FAIL')) {
      actionItems.push(`Investigate the failed or errored deterministic recheck in ${subject.toLowerCase()} (${cycle.verification.candidateId}).`);
    }
  }

  const candidates = new Map<string, { verdict: string | null; review: string | null; hashes: string[] }>();
  const activity: ReportValue[][] = [];
  const results: ReportValue[][] = [];
  const reductions: ReportValue[][] = [];
  const regressions: ReportValue[][] = [];
  const executions: ReportValue[][] = [];
  const checkpoints: ReportValue[][] = [];
  const continuations: ReportValue[][] = [];
  const rechecks: ReportValue[][] = cycles.flatMap(({ slot, verification }) => verification ?
    [[slot + 1, verification.candidateId, 'verdict' in verification ? verification.verdict : verification.error]] : []);
  for (const item of attempts) {
    const verified = item.outcome?.verification;
    if (verified) candidates.set(verified.candidateId, { verdict: verified.verdict, review: verified.humanReviewStatus, hashes: [] });
    if (item.status === 'uncertain' || item.status === 'failed' || item.status === 'reserved') {
      actionItems.push(`Inspect repair ${item.id}: persisted scheduler state is ${item.status}.`);
    }
    if (!workflows.some((run) => run.id === item.id)) actionItems.push(`Locate workflow artifacts for repair ${item.id}; detailed execution evidence is unavailable.`);
  }
  for (const run of workflows) {
    const verified = run.verification;
    const candidate = run.candidate;
    const latest = run.checkpoints.at(-1);
    const schedulerRepair = attempts.find((item) => item.id === run.id);
    if (candidate) candidates.set(candidate.id, { verdict: verified?.verdict ?? candidates.get(candidate.id)?.verdict ?? null,
      review: verified?.humanReviewStatus ?? candidates.get(candidate.id)?.review ?? null,
      hashes: candidate.fingerprints.map(({ digest }) => digest) });
    executions.push([run.id, run.original, run.status, latest?.completedNodeIds.join(', ') ?? null,
      run.continuations.length ? 'Continuation recorded' : 'No continuation recorded',
      run.status === 'interrupted' || schedulerRepair?.checkpoint ? 'Interruption evidence recorded' : 'Interruption not established']);
    if (['interrupted', 'checkpointed', 'failed', 'cancelled', 'canceled'].includes(run.status)) {
      actionItems.push(`Inspect workflow ${run.id}: recorded workflow status is ${run.status}.`);
    }
    for (const [node, actor] of agents) {
      const stage = run.stages.find(({ name }) => name === node);
      const checkpoint = run.checkpoints.find(({ completedNodeIds }) => completedNodeIds.includes(node));
      if (stage && (stage.status !== 'neutral' || stage.elapsedSeconds !== null || checkpoint)) {
        activity.push([run.id, actor, stage.status, stage.elapsedSeconds, checkpoint?.id ?? null]);
      }
    }
    for (const cp of run.checkpoints) {
      checkpoints.push([run.id, cp.id, cp.createdAt, cp.completedNodeIds.join(', ') || 'None']);
      event(cp.createdAt, 'checkpoint-persisted', cp.id, `Workflow ${run.id}; completed: ${cp.completedNodeIds.join(', ') || 'none'}`);
    }
    for (const entry of run.continuations) {
      continuations.push([run.id, entry.checkpointId, entry.runId]);
    }
    if (!verified) continue;
    verified.baselineResults.forEach((baseline, index) => {
      const observed = verified.candidateResults[index]!;
      results.push([verified.candidateId, baseline.scenarioId, 'Baseline', ...experiment(baseline)],
        [verified.candidateId, observed.scenarioId, 'Candidate', ...experiment(observed)]);
      reductions.push([verified.candidateId, baseline.scenarioId,
        baseline.totalAttemptedDeliveries - observed.totalAttemptedDeliveries,
        Math.max(0, baseline.actualAcceptedNotificationCount - 1) - Math.max(0, observed.actualAcceptedNotificationCount - 1),
        baseline.observedTimeoutCount - observed.observedTimeoutCount]);
    });
    for (const check of verified.regressionResults) {
      regressions.push([verified.candidateId, check.name, check.passed ? 'PASS' : 'FAIL']);
      if (!check.passed) actionItems.push(`Investigate failed regression “${check.name}” for candidate ${verified.candidateId}.`);
    }
  }
  if (!results.length && last) for (const baseline of last.baseline) results.push([null, baseline.scenarioId, 'Latest shift baseline', ...experiment(baseline)]);
  const candidateRows = [...candidates].map(([id, item]) => {
    if (item.review === 'awaiting-human-review') actionItems.push(`Review candidate ${id} and its deterministic evidence; no deployment is implied.`);
    if (item.verdict === 'FAIL') actionItems.push(`Investigate failed deterministic verification for candidate ${id}.`);
    if (!item.verdict) actionItems.push(`Obtain deterministic verification evidence for candidate ${id}.`);
    return [id, item.verdict, item.review, item.hashes[0] ?? null, item.hashes[1] ?? null];
  });
  if (state.completedAt === null || completed !== scheduled) actionItems.push('Review incomplete execution evidence and reconcile unobserved or missed cycles.');
  if (gate.readiness.status === 'blocked') actionItems.push(`Resolve repository quality evidence: ${gate.readiness.reason}.`);
  const omega = sumKnown(attempts, (item) => item.outcome?.omegaModelRequests);
  const tirion = sumKnown(attempts, (item) => item.outcome?.tirionModelRequests);
  const amount = (key: 'estimatedUsdMicros' | 'subscriptionCoveredUsdMicros') => {
    const micros = attempts.length ? sumKnown(attempts, (item) => item.outcome?.[key]) : null;
    return micros === null ? null : micros / 1e6;
  };
  const executionStatus = state.status === 'running' ? 'Running at last persistence (liveness unconfirmed)' : state.status;
  return {
    version: 2, provenance: 'recorded', shiftId: state.id,
    sources: ['Scheduler SQLite snapshot', 'Linked Omega repair records and validated candidate artifacts, when available', 'Versioned SonarQube evidence, when available'],
    sections: [
      section('executive', 'Executive summary', [
        `The ${state.mode} shift recorded ${completed} of ${scheduled} scheduled cycles completed. Status: ${executionStatus}.`,
        failedBaselines.length ? `Synthetic baseline failures in ${failedBaselines.length} cycles: ${[...new Set(failedBaselines.flatMap(({ baseline }) => baseline.filter((result) => result.result === 'FAIL').map((result) => result.scenarioId)))].join(', ')}. See Reliability improvement for recorded invariant categories.` : 'No synthetic baseline failures were recorded.',
        `${candidates.size} candidate IDs recorded across ${attempts.length} reserved repair attempts; ${candidateRows.filter((row) => row[1] === 'PASS').length} passed and ${candidateRows.filter((row) => row[1] === 'FAIL').length} failed deterministic verification.`,
        `${actionItems.length} follow-up items. See Morning actions.`,
      ]),
      section('execution', 'Execution summary', [
        state.completedAt === null ? 'Incomplete: elapsed time ends at the latest recorded shift or cycle timestamp.' : 'Elapsed time is the observed wall-clock span, not worker uptime.',
        'No continuous heartbeat is recorded. Missed slots are counted up to the latest started slot, or through the schedule on completion. Later slots on an unfinished shift are unobserved.',
      ], [fields('Shift record', [
        ['Shift ID', state.id], ['Mode', state.mode], ['Status', executionStatus], ['Start (UTC)', timestamp(state.startedAt)],
        ['Completion (UTC)', timestamp(state.completedAt)], ['Observed through (UTC)', timestamp(observedThrough)],
        ['Recorded elapsed (seconds)', (observedThrough - state.startedAt) / 1000], ['Scheduled cycles', scheduled],
        ['Started cycles', cycles.length], ['Completed cycles', completed], ['Open cycles', cycles.length - completed],
        ['Missed slots', missed.length], ['Unobserved trailing slots', scheduled - observedSlots],
        ['Reserved repair attempts', attempts.length], ['Duplicate proposals prevented', duplicates],
      ])]),
      section('agents', 'Agent activity', ['Only stages with recorded status, timing, or checkpoint completion evidence are shown.'], [
        { title: 'Recorded contributions', columns: ['Repair', 'Actor', 'Stage status', 'Duration (seconds)', 'First completion checkpoint'], rows: activity },
      ]),
      section('reliability', 'Reliability improvement', ['Synthetic fixture results only, not proof of production reliability. Duplicate acceptances are notifications above the expected count of one. A positive delta means a reduction, not necessarily a better outcome.'], [
        { title: 'Observed results', columns: ['Candidate', 'Scenario', 'Run', 'Verdict', 'Attempts', 'Accepted', 'Duplicate acceptances', 'Timeouts', 'Invariant violations'], rows: results },
        { title: 'Baseline minus candidate', columns: ['Candidate', 'Scenario', 'Attempts reduced', 'Duplicates reduced', 'Timeouts reduced'], rows: reductions },
        { title: 'Deterministic regressions', columns: ['Candidate', 'Check', 'Verdict'], rows: regressions },
        { title: 'Later deterministic rechecks', columns: ['Cycle', 'Candidate', 'Verdict'], rows: rechecks },
      ]),
      section('recovery', 'Recovery evidence', ['A checkpoint alone is not crash evidence. Continuation lineage does not establish a crash cause or resume timestamp.'], [
        { title: 'Workflow executions', columns: ['Repair', 'Original run', 'Status', 'Latest completed stages', 'Resume evidence', 'Interruption evidence'], rows: executions },
        { title: 'Scheduler repair states', columns: ['Repair', 'Status', 'Recovery attempted', 'Recovery state', 'Interrupted run checkpoint recorded'], rows: attempts.map((item) => [item.id, item.status, item.recoveryAttempted ? 'Yes' : 'No', item.recovery ?? null, item.checkpoint ? 'Yes' : 'Not recorded']) },
        { title: 'Persisted checkpoints', columns: ['Repair', 'Checkpoint', 'Persisted at (UTC)', 'Completed stages'], rows: checkpoints },
        { title: 'Recorded continuation lineage', columns: ['Repair', 'From checkpoint', 'Continuation run'], rows: continuations },
      ]),
      section('quality', 'Quality and safety', ['Repository SonarQube evidence cannot establish candidate quality. Deterministic fixture verification is separate from SonarQube and human approval.'], [
        fields('Repository and candidate quality', [
          ['Repository evidence status', gate.status], ['Quality gate', gate.status === 'recorded' ? gate.gate : null],
          ['Project', gate.status === 'recorded' ? gate.projectKey : null], ['Analyzed revision', 'commitSha' in gate ? gate.commitSha : null],
          ['Analysis timestamp (UTC)', 'analyzedAt' in gate ? gate.analyzedAt : null], ['Repository quality readiness', gate.readiness.status],
          ['Repository quality reason', gate.readiness.reason], ['Candidate quality readiness', candidateReadiness.status],
          ['Candidate quality reason', candidateReadiness.reason],
        ]),
        { title: 'Candidate integrity and review', columns: ['Candidate', 'Deterministic verdict', 'Human review status', 'Original SHA-256', 'Candidate SHA-256'], rows: candidateRows },
      ]),
      section('budget', 'Cost and budget', ['Omega requests are scheduler-accounted, not independently metered. Tirion counts are recorded provider attempts. Costs are Tirion estimates only, not actual billing.'], [
        fields('Shift accounting', [
          ['Shift request limit', state.config.maxModelRequests], ['Reserved request budget', attempts.length * requestsPerRepair],
          ['Accounted Omega requests', omega], ['Observed Tirion requests', tirion], ['Total accounted requests', omega === null || tirion === null ? null : omega + tirion],
          ['Tirion estimated cost (USD)', amount('estimatedUsdMicros')], ['Tirion subscription-covered estimate (USD)', amount('subscriptionCoveredUsdMicros')],
        ]),
        { title: 'Per-repair accounting', columns: ['Repair', 'Reserved requests', 'Accounted Omega requests', 'Observed Tirion requests'], rows: attempts.map((item) => [item.id, requestsPerRepair, item.outcome?.omegaModelRequests ?? null, item.outcome?.tirionModelRequests ?? null]) },
      ]),
      section('actions', 'Morning actions', actionItems.length ? actionItems : ['No follow-up identified in the available evidence.']),
    ],
    log: log.sort((left, right) => left.at.localeCompare(right.at)),
  };
}

export function markdownReport(report: MorningReport) {
  const literal = (value: ReportValue) => String(value ?? 'Unavailable').replace(/[\r\n]+/g, ' ')
    .replace(/[\\`*_{}\[\]<>()#+.!|&~-]/g, '\\$&');
  const table = (columns: string[], rows: ReportValue[][]) => rows.length ? [
    `| ${columns.map(literal).join(' | ')} |`, `| ${columns.map(() => '---').join(' | ')} |`,
    ...rows.map((row) => `| ${row.map(literal).join(' | ')} |`), '',
  ] : ['No records available.', ''];
  return [`# Morning handover · ${literal(report.shiftId)}`, '',
    `Schema version: ${report.version} · Provenance: ${report.provenance}`, '', ...report.sources.map((source) => `- ${literal(source)}`), '',
    ...report.sections.flatMap(({ title, notes, tables }) => [`## ${literal(title)}`, '', ...notes.map((note) => `- ${literal(note)}`), '',
      ...tables.flatMap(({ title: heading, columns, rows }) => [`### ${literal(heading)}`, '', ...table(columns, rows)])]),
    '## Chronological execution log', '', ...table(['Timestamp (UTC)', 'Event', 'Subject', 'Detail'], report.log.map(({ at, type, subject, detail }) => [at, type, subject, detail])),
  ].join('\n');
}