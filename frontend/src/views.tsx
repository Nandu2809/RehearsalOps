import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Bot,
  Check,
  Clock3,
  Copy,
  ExternalLink,
  Eye,
  GitCommitHorizontal,
  Info,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Wrench,
} from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Badge, Checks, Empty, Meter, Panel, StatItem } from './components';
import type { Check as EvidenceCheck, DashboardSnapshot, Stage } from './data/contracts';

const SONAR_URL = 'https://sonarcloud.io/project/overview?id=Nandu2809_RehearsalOps';

function duration(seconds: number) {
  if (seconds < 60) return `${Number(seconds.toFixed(3))} s`;
  const whole = Math.floor(seconds);
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor(whole / 60) % 60;
  return `${hours ? `${hours}h ` : ''}${minutes}m ${whole % 60}s`;
}

function formatTimestamp(raw: string) {
  const parsed = Date.parse(raw);
  if (Number.isNaN(parsed)) return raw;
  return new Date(parsed).toISOString().replace('T', ' ').replace(/\.\d{3}Z$/, ' UTC');
}

function useCopyFeedback() {
  const [state, setState] = useState<'idle' | 'copied' | 'error'>('idle');
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => () => clearTimeout(timer.current), []);

  async function copy(text: string) {
    clearTimeout(timer.current);
    try {
      await navigator.clipboard.writeText(text);
      setState('copied');
      timer.current = setTimeout(() => setState('idle'), 2400);
    } catch {
      setState('error');
    }
  }

  return { state, copy };
}

function CopyButton({ value, label }: { value: string; label: string }) {
  const { state, copy } = useCopyFeedback();
  const placeholder = /^not computed\b/i.test(value.trim());
  return (
    <span className="copy-wrap">
      <button
        className={`btn btn-sm${state === 'copied' ? ' btn-copied' : ''}`}
        type="button"
        disabled={placeholder}
        aria-label={label}
        onClick={() => void copy(value)}
      >
        {state === 'copied' ? <Check aria-hidden="true" size={13} /> : <Copy aria-hidden="true" size={13} />}
        <span>{placeholder ? 'Fixture' : state === 'copied' ? 'Copied' : 'Copy'}</span>
      </button>
      <span className="sr-only" role="status">
        {state === 'copied' ? `${label} copied.` : state === 'error' ? 'Could not copy. Select manually.' : ''}
      </span>
      {state === 'error' && <span className="copy-error">Copy manually</span>}
    </span>
  );
}

/* -------------------------------------------------------------------------- */
/*  1. Mission Control                                                        */
/* -------------------------------------------------------------------------- */

function summarizeCycles(shift: DashboardSnapshot['shift']) {
  const cycles = shift.cycles;
  if (!cycles) {
    return {
      missed: null as number | null,
      pending: null as number | null,
      open: Math.max(0, shift.scheduled - shift.completed),
      baselineFailures: null as number | null,
      candidateVerified: null as number | null,
      candidateFailed: null as number | null,
    };
  }
  const recordedSlots = new Set(cycles.map((c) => c.slot));
  const open = cycles.filter((c) => !c.completed).length;
  const maxSlot = cycles.length ? Math.max(...cycles.map((c) => c.slot)) : -1;
  const isCompleted = shift.recordedStatus === 'completed';
  const missed = isCompleted
    ? Math.max(0, shift.scheduled - recordedSlots.size)
    : maxSlot >= 0
      ? Math.max(0, maxSlot + 1 - recordedSlots.size)
      : 0;
  const pending = isCompleted
    ? 0
    : Math.max(0, shift.scheduled - Math.max(0, maxSlot + 1));
  const baselineFailures = cycles.filter((c) => c.baseline === 'FAIL').length;
  const candidateVerified = cycles.filter((c) => c.repair === 'PASS' || c.recheck === 'PASS').length;
  const candidateFailed = cycles.filter((c) => c.repair === 'FAIL' || c.recheck === 'FAIL').length;
  return { missed, pending, open, baselineFailures, candidateVerified, candidateFailed };
}

export function Mission({ shift }: { shift: DashboardSnapshot['shift'] }) {
  const summary = summarizeCycles(shift);
  const startEvent = [...shift.timeline].reverse().find((event) => /started|opened/i.test(event.title));
  const finishEvent = shift.timeline.find((event) => /completed/i.test(event.title));
  const recordedStatusText = shift.recordedStatus === 'running'
    ? 'Running at last persistence'
    : (shift.recordedStatus ?? shift.status);

  return (
    <div className="stack">
      <section className="shift-hero" aria-label="Shift overview">
        <div className="shift-hero-top">
          <div>
            <p className="meta-label">
              {shift.mode ? `${shift.mode.toUpperCase()} SHIFT` : 'NIGHT SHIFT'}
            </p>
            <h2 className="shift-hero-id">{shift.id}</h2>
            <p className="shift-timestamps">
              {startEvent ? `Started ${formatTimestamp(startEvent.time)}` : 'Start timestamp unavailable'}
              {finishEvent ? ` · Completed ${formatTimestamp(finishEvent.time)}` : shift.recordedStatus === 'completed' ? '' : ' · Not completed'}
            </p>
          </div>
          <Badge status={shift.status}>{recordedStatusText}</Badge>
        </div>

        <div className="stat-strip">
          <StatItem
            label="Elapsed span"
            value={shift.elapsedSeconds == null ? 'Unavailable' : duration(shift.elapsedSeconds)}
            detail="Wall-clock through last persisted event"
          />
          <StatItem
            label="Scheduled"
            value={shift.scheduled}
            detail={summary.pending !== null && summary.pending > 0 ? `${summary.pending} future slot${summary.pending === 1 ? '' : 's'}` : 'Planned slots'}
          />
          <StatItem
            label="Completed"
            value={shift.completed}
            detail={summary.open > 0 ? `${summary.open} open` : `${shift.completed} of ${shift.scheduled}`}
            tone={shift.completed === shift.scheduled && shift.scheduled > 0 ? 'verified' : undefined}
          />
          <StatItem
            label="Missed"
            value={summary.missed === null ? 'Unavailable' : summary.missed}
            detail={summary.missed === null ? 'Slot data absent' : 'No recorded cycle'}
            tone={summary.missed && summary.missed > 0 ? 'failed' : undefined}
          />
          <StatItem
            label="Candidates verified"
            value={shift.verified}
            detail={`${shift.duplicates} duplicate${shift.duplicates === 1 ? '' : 's'} suppressed`}
            tone={shift.verified > 0 ? 'verified' : undefined}
          />
        </div>

        {shift.cycles && shift.scheduled > 0 && <CycleTimeline shift={shift} summary={summary} />}
      </section>

      <div className="desk-split">
        <Panel
          title="Model budget &amp; repair attempts"
          note="Observed request counts come only from persisted repair outcomes. Reservations are upper bounds, not proof of usage."
        >
          {shift.budget.used === null ? (
            <div className="callout-bar callout-amber">
              <AlertTriangle aria-hidden="true" size={16} />
              <div>
                <strong>Observed count unavailable</strong>
                <p className="muted">
                  Reserved shift cap: <strong>{shift.budget.limit}</strong> model requests. One or more repair outcomes do not include a recorded Tirion request count.
                </p>
              </div>
            </div>
          ) : (
            <Meter
              label="Observed model requests"
              value={shift.budget.used}
              limit={shift.budget.limit}
            />
          )}
          <dl className="kv-list">
            <div>
              <dt>Observed requests</dt>
              <dd>{shift.budget.used === null ? 'Unavailable' : shift.budget.used}</dd>
            </div>
            <div>
              <dt>Reserved shift budget</dt>
              <dd>{shift.budget.limit}</dd>
            </div>
            <div>
              <dt>Duplicates suppressed</dt>
              <dd>{shift.duplicates}</dd>
            </div>
            <div>
              <dt>Candidates passing verification</dt>
              <dd>{shift.verified}</dd>
            </div>
          </dl>
        </Panel>

        <Panel
          title="Shift execution timeline"
          note="Latest persisted events across the rehearsal window. A persisted running state does not imply an active live heartbeat."
        >
          {shift.timeline.length ? (
            <ol className="event-track">
              {shift.timeline.map((event, index) => (
                <li key={index} className={`event-item event-${event.status}`}>
                  <span className="event-dot" aria-hidden="true" />
                  <div className="event-copy">
                    <div className="event-meta">
                      <code className="event-time">{formatTimestamp(event.time)}</code>
                      <Badge status={event.status} />
                    </div>
                    <strong>{event.title}</strong>
                    <span className="muted">{event.detail}</span>
                  </div>
                </li>
              ))}
            </ol>
          ) : (
            <Empty>No shift events recorded.</Empty>
          )}
        </Panel>
      </div>
    </div>
  );
}

function CycleTimeline({ shift, summary }: {
  shift: DashboardSnapshot['shift'];
  summary: ReturnType<typeof summarizeCycles>;
}) {
  const cycles = shift.cycles ?? [];
  const isCompleted = shift.recordedStatus === 'completed';
  const maxRecorded = cycles.length ? Math.max(...cycles.map((c) => c.slot)) : -1;

  const slots = cycles.reduce<{ slot: number; count: number; cycle?: (typeof cycles)[number] }[]>((items, cycle) => {
    const next = items.length ? items[items.length - 1]!.slot + items[items.length - 1]!.count : 0;
    if (cycle.slot > next) items.push({ slot: next, count: cycle.slot - next });
    items.push({ slot: cycle.slot, count: 1, cycle });
    return items;
  }, []);
  const tail = cycles.length ? cycles[cycles.length - 1]!.slot + 1 : 0;
  if (tail < shift.scheduled) slots.push({ slot: tail, count: shift.scheduled - tail });

  return (
    <div className="cycle-block">
      <div className="cycle-head">
        <span className="meta-label">Schedule strip · {shift.scheduled} slots</span>
        <span className="cycle-head-summary">
          <span className="tone-failed">Baseline failed: {summary.baselineFailures ?? 0}</span>
          <span aria-hidden="true">·</span>
          <span className="tone-verified">Candidate verified: {summary.candidateVerified ?? 0}</span>
          {summary.candidateFailed ? (
            <>
              <span aria-hidden="true">·</span>
              <span className="tone-failed">Candidate failed: {summary.candidateFailed}</span>
            </>
          ) : null}
        </span>
      </div>

      <div className="dual-strip">
        <div className="strip-row">
          <span className="strip-label">Baseline</span>
          <ol className="cycle-strip" aria-label="Baseline outcomes by slot">
            {slots.map(({ slot, count, cycle }) => {
              const isMissed = !cycle && (isCompleted || slot < maxRecorded);
              const tone = cycle
                ? cycle.baseline === 'FAIL' ? 'failed' : 'verified'
                : isMissed ? 'missed' : 'future';
              const label = cycle
                ? `Cycle ${slot + 1} baseline: ${cycle.baseline}`
                : isMissed
                  ? `Slot${count === 1 ? '' : 's'} ${slot + 1}${count === 1 ? '' : `–${slot + count}`}: missed`
                  : `Slot${count === 1 ? '' : 's'} ${slot + 1}${count === 1 ? '' : `–${slot + count}`}: future slot`;
              return (
                <li key={slot} className={`slot-${tone}`} style={{ flexGrow: count }} title={label}>
                  <span className="sr-only">{label}</span>
                </li>
              );
            })}
          </ol>
        </div>

        <div className="strip-row">
          <span className="strip-label">Candidate</span>
          <ol className="cycle-strip" aria-label="Candidate verification outcomes by slot">
            {slots.map(({ slot, count, cycle }) => {
              const verdict = cycle ? (cycle.repair ?? cycle.recheck) : null;
              const isMissed = !cycle && (isCompleted || slot < maxRecorded);
              const tone = !cycle
                ? isMissed ? 'missed' : 'future'
                : !cycle.completed ? 'running'
                  : verdict === 'PASS' ? 'verified'
                    : verdict === 'FAIL' ? 'failed'
                      : verdict === 'verification-error' ? 'warning'
                        : 'unknown';
              const label = !cycle
                ? isMissed
                  ? `Slot${count === 1 ? '' : 's'} ${slot + 1}${count === 1 ? '' : `–${slot + count}`}: missed`
                  : `Slot${count === 1 ? '' : 's'} ${slot + 1}${count === 1 ? '' : `–${slot + count}`}: future slot`
                : `Cycle ${slot + 1} candidate: ${verdict ?? (cycle.completed ? 'not run' : 'open')}`;
              return (
                <li key={slot} className={`slot-${tone}`} style={{ flexGrow: count }} title={label}>
                  <span className="sr-only">{label}</span>
                </li>
              );
            })}
          </ol>
        </div>
      </div>

      <div className="strip-legend" aria-label="Schedule strip legend">
        <span><i className="sw sw-verified" aria-hidden="true" />Verified / Pass</span>
        <span><i className="sw sw-failed" aria-hidden="true" />Failed</span>
        <span><i className="sw sw-warning" aria-hidden="true" />Error / Needs inspection</span>
        <span><i className="sw sw-running" aria-hidden="true" />Open</span>
        <span><i className="sw sw-missed" aria-hidden="true" />Missed slot</span>
        <span><i className="sw sw-future" aria-hidden="true" />Future slot</span>
        <span><i className="sw sw-unknown" aria-hidden="true" />Not run / Unknown</span>
      </div>

      {cycles.length > 0 && (
        <div className="table-scroll cycle-table-wrap" tabIndex={0} role="region" aria-label="Recorded cycle outcomes">
          <table>
            <thead>
              <tr>
                <th scope="col">Cycle</th>
                <th scope="col">Baseline</th>
                <th scope="col">Repair verify</th>
                <th scope="col">Recheck</th>
                <th scope="col">Outcome</th>
              </tr>
            </thead>
            <tbody>
              {cycles.map(({ slot, completed, baseline, repair, recheck, status }) => {
                const candidatePassed = baseline === 'FAIL' && (repair === 'PASS' || recheck === 'PASS');
                return (
                  <tr key={slot}>
                    <th scope="row" className="num">#{slot + 1}</th>
                    {[baseline, repair, recheck].map((result, index) => (
                      <td key={index}>
                        <Badge status={result === 'PASS' ? 'verified' : result === 'FAIL' ? 'failed' : result ? 'warning' : 'neutral'}>
                          {result === 'verification-error' ? 'Error' : result ?? 'Not recorded'}
                        </Badge>
                      </td>
                    ))}
                    <td>
                      <Badge status={completed ? status : 'running'}>
                        {!completed ? 'Open' : candidatePassed ? 'Candidate verified' : status}
                      </Badge>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  2. Agent Observatory                                                      */
/* -------------------------------------------------------------------------- */

type StageRole =
  | 'omega-diagnosis'
  | 'tirion-proposal'
  | 'candidate-apply'
  | 'deterministic-verify'
  | 'advisory-review'
  | 'reporting'
  | 'deterministic';

const roleMeta: Record<StageRole, { label: string; responsibility: string; icon: typeof Bot }> = {
  'omega-diagnosis': {
    label: 'Omega diagnosis',
    responsibility: 'Advisory AI agent — diagnoses the reproduced baseline failure.',
    icon: Bot,
  },
  'tirion-proposal': {
    label: 'Tirion proposal',
    responsibility: 'Controlled repair worker — returns a schema-validated, bounded proposal.',
    icon: Sparkles,
  },
  'candidate-apply': {
    label: 'Candidate apply',
    responsibility: 'Deterministic step — writes the allowlisted change to an isolated copy.',
    icon: Wrench,
  },
  'deterministic-verify': {
    label: 'Independent verification',
    responsibility: 'Deterministic suite — replays S01/S02 and regressions without a model call.',
    icon: ShieldCheck,
  },
  'advisory-review': {
    label: 'Omega advisory review',
    responsibility: 'Advisory AI agent — reviews verification results; does not approve deployment.',
    icon: Eye,
  },
  reporting: {
    label: 'Reporting',
    responsibility: 'Deterministic step — records workflow summary and artifact links.',
    icon: Info,
  },
  deterministic: {
    label: 'Deterministic step',
    responsibility: 'Deterministic orchestration — input, validation, or baseline execution.',
    icon: Wrench,
  },
};

function classifyStage(stage: Stage): StageRole {
  const name = stage.name.toLowerCase();
  const agent = stage.agent.toLowerCase();
  if (name === 'diagnosis' || (agent.includes('omega') && (agent.includes('diagnos') || name.includes('diagnos')))) {
    return 'omega-diagnosis';
  }
  if (name === 'propose' || agent.includes('tirion') || name.includes('propos')) {
    return 'tirion-proposal';
  }
  if (name === 'apply') return 'candidate-apply';
  if (name === 'review' || agent.includes('review')) return 'advisory-review';
  if (name === 'report' || name.includes('record evidence')) return 'reporting';
  if (name === 'verify' || (!agent.includes('omega') && (name.includes('verif') || agent.includes('verif')))) {
    return 'deterministic-verify';
  }
  return 'deterministic';
}

export function Observatory({ stages }: { stages: DashboardSnapshot['stages'] }) {
  const [selectedIndex, setSelectedIndex] = useState(0);
  const safeIndex = stages[selectedIndex] ? selectedIndex : 0;
  const selected = stages[safeIndex];
  const recordedDurations = stages.flatMap((s) => (s.elapsedSeconds === null ? [] : [s.elapsedSeconds]));
  const totalSeconds = recordedDurations.reduce((sum, v) => sum + v, 0);
  const completedCount = stages.filter((s) => s.status === 'verified').length;

  return (
    <div className="stack">
      <div className="stat-strip stat-strip-compact">
        <StatItem label="Recorded stages" value={stages.length} detail="Native Omega workflow" />
        <StatItem label="Completed" value={completedCount} detail={`${stages.length - completedCount} pending or other`} tone={stages.length > 0 && completedCount === stages.length ? 'verified' : undefined} />
        <StatItem
          label="Recorded duration"
          value={recordedDurations.length ? duration(totalSeconds) : 'Unavailable'}
          detail={recordedDurations.length ? `Across ${recordedDurations.length} of ${stages.length} stages` : 'No stage timestamps recorded'}
        />
      </div>

      <Panel
        title="Workflow trace"
        note="Select any stage to inspect its recorded responsibility, status, and duration. Deterministic steps are distinct from AI agent work."
      >
        <div className="role-key" aria-label="Stage responsibilities">
          {(['deterministic', 'omega-diagnosis', 'tirion-proposal', 'candidate-apply', 'deterministic-verify', 'advisory-review', 'reporting'] as const).map((role) => (
            <span key={role} className={`role-tag role-${role}`}>
              <i className="role-bar" aria-hidden="true" /> {roleMeta[role].label}
            </span>
          ))}
        </div>

        {stages.length ? (
          <div className="trace-layout">
            <ol className="trace-table" aria-label="Ordered workflow stages">
              {stages.map((stage, index) => {
                const role = classifyStage(stage);
                const meta = roleMeta[role];
                const Icon = meta.icon;
                const active = index === safeIndex;
                return (
                  <li key={`${stage.name}-${index}`}>
                    <button
                      type="button"
                      className={`trace-row role-${role}${active ? ' is-selected' : ''}`}
                      aria-pressed={active}
                      onClick={() => setSelectedIndex(index)}
                    >
                      <span className="trace-index">{String(index + 1).padStart(2, '0')}</span>
                      <span className="trace-main">
                        <strong className="trace-name">{stage.name.replaceAll('-', ' ')}</strong>
                        <span className="trace-actor">
                          <Icon aria-hidden="true" size={13} /> {meta.label}
                        </span>
                      </span>
                      <span className="trace-duration">
                        {stage.elapsedSeconds === null ? 'Unavailable' : duration(stage.elapsedSeconds)}
                      </span>
                      <Badge status={stage.status} />
                    </button>
                  </li>
                );
              })}
            </ol>

            {selected && (() => {
              const role = classifyStage(selected);
              const meta = roleMeta[role];
              const Icon = meta.icon;
              return (
                <aside className={`trace-detail role-${role}`} aria-label="Selected stage details">
                  <p className="meta-label">STAGE {String(safeIndex + 1).padStart(2, '0')} OF {String(stages.length).padStart(2, '0')}</p>
                  <h3 className="trace-detail-title">{selected.name.replaceAll('-', ' ')}</h3>
                  <div className="trace-detail-role">
                    <Icon aria-hidden="true" size={15} />
                    <span>{meta.label}</span>
                  </div>
                  <p className="muted">{meta.responsibility}</p>
                  <dl className="kv-list">
                    <div>
                      <dt>Recorded actor</dt>
                      <dd>{selected.agent}</dd>
                    </div>
                    <div>
                      <dt>Status</dt>
                      <dd><Badge status={selected.status} /></dd>
                    </div>
                    <div>
                      <dt>Recorded duration</dt>
                      <dd>{selected.elapsedSeconds === null ? 'Unavailable (no timestamps)' : duration(selected.elapsedSeconds)}</dd>
                    </div>
                  </dl>
                  <p className="detail-disclaimer">
                    Only persisted stage metadata is shown. Raw prompts, provider responses, and internal reasoning traces are intentionally excluded.
                  </p>
                </aside>
              );
            })()}
          </div>
        ) : (
          <Empty>No workflow stages recorded for this shift.</Empty>
        )}
      </Panel>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  3. Reliability Lab                                                        */
/* -------------------------------------------------------------------------- */

function formatDelta(baseline: number, candidate: number | undefined) {
  if (candidate === undefined) return '—';
  const diff = candidate - baseline;
  if (diff === 0) return 'Unchanged';
  return diff > 0 ? `+${diff}` : `${diff}`;
}

export function Lab({ scenarios }: { scenarios: DashboardSnapshot['scenarios'] }) {
  if (!scenarios.length) return <Empty>No scenario comparisons recorded.</Empty>;
  return (
    <div className="stack">
      <div className="callout-bar callout-info" role="note">
        <Info aria-hidden="true" size={16} />
        <span>
          Results below apply strictly to synthetic notification-delivery scenarios (S01 duplicate delivery and S02 timeout-after-acceptance). They do not establish general production reliability.
        </span>
      </div>

      <div className="desk-split">
        {scenarios.map(({ id, name, baseline, candidate }) => {
          const rows = [
            { metric: 'Attempts', Baseline: baseline.attempts, Candidate: candidate?.attempts, expected: '2' },
            { metric: 'Accepted', Baseline: baseline.accepted, Candidate: candidate?.accepted, expected: '1' },
            { metric: 'Timeouts', Baseline: baseline.timeouts, Candidate: candidate?.timeouts, expected: id === 'S02' ? '1' : '0' },
          ];
          const acceptedReduced = candidate !== null && candidate.accepted < baseline.accepted;
          const timeoutsUnchanged = candidate !== null && candidate.timeouts === baseline.timeouts;

          return (
            <Panel
              key={id}
              title={`${id} · ${name}`}
              note="Expected accepted notifications: 1 per scenario."
            >
              <div className="lab-highlights">
                {acceptedReduced && (
                  <div className="highlight-box highlight-verified">
                    <span className="meta-label">Accepted notifications reduced</span>
                    <div className="highlight-metric">
                      <span className="tone-failed">{baseline.accepted}</span>
                      <ArrowRight aria-hidden="true" size={18} />
                      <span className="tone-verified">{candidate.accepted}</span>
                    </div>
                    <p className="muted">
                      Defective baseline accepted {baseline.accepted}; verified candidate accepted {candidate.accepted}.
                    </p>
                  </div>
                )}

                {candidate ? (
                  <div className={`highlight-box ${timeoutsUnchanged ? '' : 'highlight-warning'}`}>
                    <span className="meta-label">
                      {timeoutsUnchanged ? 'Timeout behavior preserved' : 'Timeout count changed'}
                    </span>
                    <div className="highlight-metric">
                      <span>{baseline.timeouts}</span>
                      <ArrowRight aria-hidden="true" size={18} />
                      <span>{candidate.timeouts}</span>
                    </div>
                    <p className="muted">
                      {timeoutsUnchanged
                        ? `Observed timeouts remain ${candidate.timeouts} in both baseline and candidate runs.`
                        : `Observed timeouts changed from ${baseline.timeouts} to ${candidate.timeouts}.`}
                    </p>
                  </div>
                ) : (
                  <div className="highlight-box">
                    <span className="meta-label">Candidate not recorded</span>
                    <p className="muted">Only baseline evidence is available for this scenario.</p>
                  </div>
                )}
              </div>

              <div className="chart-wrap" role="img" aria-label={`${id} comparison chart: baseline attempts ${baseline.attempts}, accepted ${baseline.accepted}, timeouts ${baseline.timeouts}${candidate ? `; candidate attempts ${candidate.attempts}, accepted ${candidate.accepted}, timeouts ${candidate.timeouts}` : ''}`}>
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={rows} margin={{ top: 10, right: 12, left: -12, bottom: 4 }}>
                    <CartesianGrid vertical={false} stroke="#E1E5E2" />
                    <XAxis dataKey="metric" tick={{ fill: '#52605C', fontSize: 12 }} axisLine={{ stroke: '#C8D0CC' }} tickLine={false} />
                    <YAxis width={34} allowDecimals={false} tick={{ fill: '#52605C', fontSize: 12 }} axisLine={false} tickLine={false} />
                    <Tooltip
                      cursor={{ fill: 'rgba(24, 42, 41, 0.05)' }}
                      contentStyle={{ background: '#FFFFFF', borderColor: '#C8D0CC', borderRadius: '6px', color: '#182A29', fontSize: '13px' }}
                    />
                    <Legend wrapperStyle={{ fontSize: '12px', color: '#182A29', paddingTop: '6px' }} />
                    <Bar name="Baseline (defective)" dataKey="Baseline" fill="#B74740" radius={[3, 3, 0, 0]} maxBarSize={44} />
                    {candidate && (
                      <Bar name="Candidate (verified)" dataKey="Candidate" fill="#146B57" radius={[3, 3, 0, 0]} maxBarSize={44} />
                    )}
                  </BarChart>
                </ResponsiveContainer>
              </div>

              <div className="table-scroll" tabIndex={0} role="region" aria-label={`${id} delivery metrics`}>
                <table>
                  <thead>
                    <tr>
                      <th scope="col">Metric</th>
                      <th scope="col">Expected</th>
                      <th scope="col">Baseline</th>
                      <th scope="col">Candidate</th>
                      <th scope="col">Delta</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => (
                      <tr key={row.metric}>
                        <th scope="row">{row.metric}</th>
                        <td className="num muted">{row.expected}</td>
                        <td className="num">{row.Baseline}</td>
                        <td className="num">{row.Candidate ?? 'Not recorded'}</td>
                        <td className="num muted">{formatDelta(row.Baseline, row.Candidate)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <h3 className="section-sub">Invariant violations</h3>
              <Checks
                checks={([['Baseline', baseline], ['Candidate', candidate]] as const).map(([label, outcome]) => ({
                  name: label,
                  result: outcome ? outcome.violations.join('; ') || 'None recorded' : 'No outcome recorded',
                  status: !outcome ? 'neutral' : outcome.violations.length ? 'failed' : 'verified',
                }))}
              />
            </Panel>
          );
        })}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  4. Repair Review                                                          */
/* -------------------------------------------------------------------------- */

function parseDiffWithLineNumbers(text: string) {
  const rawLines = text.split('\n');
  let oldLine = 0;
  let newLine = 0;
  let hasHunk = false;
  let additions = 0;
  let deletions = 0;

  const lines = rawLines.map((raw) => {
    const isMeta = /^(?:\+\+\+ |--- |diff |index )/.test(raw);
    const hunkMatch = raw.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (hunkMatch) {
      oldLine = Number(hunkMatch[1]);
      newLine = Number(hunkMatch[2]);
      hasHunk = true;
      return { kind: 'hunk' as const, oldNo: null, newNo: null, marker: '@', content: raw };
    }
    if (isMeta) {
      return { kind: 'meta' as const, oldNo: null, newNo: null, marker: ' ', content: raw };
    }
    if (raw.startsWith('+')) {
      additions++;
      const no = hasHunk ? newLine++ : null;
      return { kind: 'add' as const, oldNo: null, newNo: no, marker: '+', content: raw.slice(1) };
    }
    if (raw.startsWith('-')) {
      deletions++;
      const no = hasHunk ? oldLine++ : null;
      return { kind: 'remove' as const, oldNo: no, newNo: null, marker: '−', content: raw.slice(1) };
    }
    const oNo = hasHunk ? oldLine++ : null;
    const nNo = hasHunk ? newLine++ : null;
    return { kind: 'context' as const, oldNo: oNo, newNo: nNo, marker: ' ', content: raw };
  });

  return { lines, additions, deletions, hasHunk };
}

function DiffViewer({ text, file }: { text: string; file: string }) {
  const { lines, additions, deletions, hasHunk } = parseDiffWithLineNumbers(text);
  return (
    <div className="diff-frame">
      <div className="diff-head">
        <code className="diff-path">{file}</code>
        <span className="diff-counts" aria-label={`${additions} additions, ${deletions} deletions`}>
          <span className="diff-count-add">+{additions}</span>
          <span className="diff-count-del">−{deletions}</span>
        </span>
      </div>
      <pre className="diff-pre" tabIndex={0} aria-label="Recorded unified diff">
        <code>
          {lines.map((line, index) => (
            <span key={index} className={`diff-row diff-${line.kind}`}>
              {hasHunk && (
                <>
                  <span className="diff-ln" aria-hidden="true">{line.oldNo ?? ''}</span>
                  <span className="diff-ln" aria-hidden="true">{line.newNo ?? ''}</span>
                </>
              )}
              <span className="diff-sig" aria-hidden="true">{line.marker}</span>
              <span className="diff-text">{line.content || ' '}</span>
            </span>
          ))}
        </code>
      </pre>
    </div>
  );
}

export function Review({ repairs, quality }: {
  repairs: DashboardSnapshot['repairs'];
  quality?: DashboardSnapshot['quality'];
}) {
  if (!repairs.length) return <Empty>No repair candidates recorded.</Empty>;
  const candidateQuality = quality?.candidateReadiness;

  return (
    <div className="stack">
      {repairs.map((repair) => {
        const normalized = repair.reviewStatus.toLowerCase();
        const awaitingHuman = normalized.includes('awaiting') || normalized.includes('pending');
        const notEligible = normalized.includes('not-eligible') || normalized.includes('not eligible');
        return (
          <Panel key={repair.id} title={repair.title} note={repair.explanation}>
            <div className={`callout-bar ${awaitingHuman ? 'callout-amber' : notEligible ? 'callout-red' : ''}`}>
              {awaitingHuman ? <AlertTriangle aria-hidden="true" size={16} /> : <Info aria-hidden="true" size={16} />}
              <div className="review-banner-copy">
                <strong>
                  {awaitingHuman
                    ? 'Verified candidate — not merged or deployed.'
                    : notEligible
                      ? 'Candidate not eligible for human review — not merged or deployed.'
                      : 'Candidate awaits review — not merged or deployed.'}
                </strong>
                <span className="muted">
                  This dashboard is strictly read-only. Human approval, merge, and deployment occur outside RehearsalOps.
                </span>
              </div>
              <Badge status={awaitingHuman ? 'warning' : notEligible ? 'failed' : 'neutral'}>
                {repair.reviewStatus.replaceAll('-', ' ')}
              </Badge>
            </div>

            <dl className="kv-grid">
              <div>
                <dt>Candidate ID</dt>
                <dd><code className="hash-text">{repair.id}</code></dd>
              </div>
              <div>
                <dt>Target fixture path</dt>
                <dd><code className="hash-text">{repair.file}</code></dd>
              </div>
              <div>
                <dt>Candidate SonarQube quality</dt>
                <dd>
                  <Badge status="warning">
                    {candidateQuality ? candidateQuality.status : 'Unavailable'}
                  </Badge>
                  <p className="muted kv-sub">
                    {candidateQuality
                      ? candidateQuality.reason
                      : 'Isolated candidate-bound SonarQube analysis is unavailable.'}
                  </p>
                </dd>
              </div>
            </dl>

            <h3 className="section-sub">Proposed bounded diff</h3>
            {repair.diff ? (
              <DiffViewer text={repair.diff} file={repair.file} />
            ) : repair.before || repair.after ? (
              <div className="desk-split">
                <div>
                  <p className="meta-label mb-2">Before · {repair.file}</p>
                  <pre className="code-side code-before">{repair.before}</pre>
                </div>
                <div>
                  <p className="meta-label mb-2">After · {repair.file}</p>
                  <pre className="code-side code-after">{repair.after}</pre>
                </div>
              </div>
            ) : (
              <Empty>No changed lines recorded.</Empty>
            )}

            <h3 className="section-sub">Source integrity hashes ({repair.fingerprints.length})</h3>
            {repair.fingerprints.length ? (
              <dl className="hash-list">
                {repair.fingerprints.map((fingerprint) => (
                  <div key={`${fingerprint.artifact}-${fingerprint.digest}`} className="hash-row">
                    <dt>{fingerprint.artifact}</dt>
                    <dd>
                      <code className="hash-text">{fingerprint.digest}</code>
                      <CopyButton value={fingerprint.digest} label={`Copy ${fingerprint.artifact}`} />
                    </dd>
                  </div>
                ))}
              </dl>
            ) : (
              <Empty>No integrity hashes recorded.</Empty>
            )}

            <h3 className="section-sub">Independent deterministic verification &amp; regressions</h3>
            <Checks checks={repair.checks} />
          </Panel>
        );
      })}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  5. Recovery Explorer                                                      */
/* -------------------------------------------------------------------------- */

export function Recovery({ recoveries }: { recoveries: DashboardSnapshot['recoveries'] }) {
  if (!recoveries.length) return <Empty>No persisted checkpoints recorded for this shift.</Empty>;
  return (
    <div className="stack">
      {recoveries.map((record) => {
        const wasResumed = record.resumed !== null;
        return (
          <Panel
            key={record.checkpoint}
            title={record.checkpoint}
            note={`Latest checkpoint persisted at ${formatTimestamp(record.persistedAt)}`}
            action={
              <Badge status={wasResumed ? 'verified' : 'neutral'}>
                {wasResumed ? 'Continuation recorded' : 'Normal persistence only'}
              </Badge>
            }
          >
            <div className={`callout-bar ${wasResumed ? 'callout-teal' : 'callout-info'}`}>
              <Info aria-hidden="true" size={16} />
              <div>
                <strong>
                  {wasResumed
                    ? 'Resumed execution recorded from checkpoint lineage'
                    : 'Normal checkpoint persistence — no interruption or resume recorded'}
                </strong>
                <p className="muted">
                  {wasResumed
                    ? 'A continuation run was linked to this checkpoint. Standalone recovery runs retain their own identity and are not attributed to unrelated shifts.'
                    : 'Persisting checkpoints is standard durable execution behavior and is not proof of crash recovery.'}
                </p>
              </div>
            </div>

            <div className="lineage-row" aria-label="Execution lineage">
              <div className="lineage-box">
                <span className="meta-label">Original execution</span>
                <code className="hash-text">{record.original}</code>
              </div>
              <ArrowRight aria-hidden="true" size={16} className="lineage-arrow" />
              <div className="lineage-box">
                <span className="meta-label">Persisted checkpoint</span>
                <code className="hash-text">{record.checkpoint}</code>
              </div>
              <ArrowRight aria-hidden="true" size={16} className="lineage-arrow" />
              <div className={`lineage-box${wasResumed ? ' lineage-resumed' : ' lineage-none'}`}>
                <span className="meta-label">{wasResumed ? 'Resumed execution' : 'Continuation'}</span>
                <code className="hash-text">{record.resumed ?? 'No continuation recorded'}</code>
              </div>
            </div>

            <div className="desk-split mt-5">
              <div>
                <h3 className="section-sub">Completed work ({record.completed.length})</h3>
                {record.completed.length ? (
                  <ul className="chip-list">
                    {record.completed.map((stage, index) => (
                      <li key={index} className="chip chip-done">{stage}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="muted">None recorded.</p>
                )}
              </div>
              <div>
                <h3 className="section-sub">Remaining work ({record.remaining.length})</h3>
                {record.remaining.length ? (
                  <ul className="chip-list">
                    {record.remaining.map((stage, index) => (
                      <li key={index} className="chip">{stage}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="muted">None recorded.</p>
                )}
              </div>
            </div>

            <h3 className="section-sub">Checkpoint history</h3>
            {record.history.length ? (
              <ol className="event-track">
                {record.history.map((event, index) => {
                  const isContinuation = /continued as\s/i.test(event.detail) || /resumed/i.test(event.detail);
                  return (
                    <li key={index} className={`event-item ${isContinuation ? 'event-verified' : 'event-neutral'}`}>
                      <span className="event-dot" aria-hidden="true" />
                      <div className="event-copy">
                        <div className="event-meta">
                          <code className="event-time">{formatTimestamp(event.time)}</code>
                          <Badge status={isContinuation ? 'verified' : 'neutral'}>
                            {isContinuation ? 'Resumed' : 'Persisted'}
                          </Badge>
                        </div>
                        <span>{event.detail}</span>
                      </div>
                    </li>
                  );
                })}
              </ol>
            ) : (
              <Empty>No checkpoint history events recorded.</Empty>
            )}
          </Panel>
        );
      })}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  6. Quality Center                                                         */
/* -------------------------------------------------------------------------- */

export function Quality({ quality, budget }: {
  quality: DashboardSnapshot['quality'];
  budget: DashboardSnapshot['shift']['budget'];
}) {
  const gateText = quality?.gate.result ?? '';
  const isUnavailable = /^unavailable:/i.test(gateText);
  const isStale = /^stale:/i.test(gateText);
  const isPassing = quality?.gate.status === 'verified' && !isUnavailable && !isStale;
  const isFailing = quality?.gate.status === 'failed';

  return (
    <div className="stack">
      <Panel
        title="Repository SonarQube quality"
        note="Repository-level SonarQube evidence is independent from deterministic repair replays. Missing, stale, or mismatched records block readiness."
        action={
          <a className="btn btn-sm" href={SONAR_URL} target="_blank" rel="noreferrer">
            SonarQube project <ExternalLink aria-hidden="true" size={13} />
          </a>
        }
      >
        {quality ? (
          <>
            <div className={`callout-bar ${isPassing ? 'callout-teal' : isFailing ? 'callout-red' : 'callout-amber'}`}>
              {isPassing ? (
                <ShieldCheck aria-hidden="true" size={18} />
              ) : isFailing ? (
                <ShieldAlert aria-hidden="true" size={18} />
              ) : (
                <AlertTriangle aria-hidden="true" size={18} />
              )}
              <div className="review-banner-copy">
                <strong>
                  {isUnavailable
                    ? 'SonarQube evidence unavailable'
                    : isStale
                      ? 'SonarQube evidence is stale or belongs to a different commit'
                      : isPassing
                        ? 'Repository quality gate passed'
                        : isFailing
                          ? 'Repository quality gate failed'
                          : quality.gate.name}
                </strong>
                <span className="muted">{quality.gate.result}</span>
                {quality.repositoryReadiness && (
                  <span className="muted">
                    Readiness: <strong>{quality.repositoryReadiness.status}</strong> — {quality.repositoryReadiness.reason}
                  </span>
                )}
              </div>
              <Badge status={quality.gate.status}>
                {isUnavailable ? 'Unavailable' : isStale ? 'Stale' : isPassing ? 'OK' : isFailing ? 'ERROR' : quality.gate.status}
              </Badge>
            </div>

            <div className="stat-strip mt-4">
              <StatItem
                label="SonarQube overall coverage"
                value={quality.coveragePercent === null ? 'Unavailable' : `${quality.coveragePercent}%`}
                detail="Never substituted with Vitest coverage"
              />
              <StatItem
                label="Line coverage"
                value={quality.lineCoveragePercent == null ? 'Unavailable' : `${quality.lineCoveragePercent}%`}
                detail="From SonarQube measures"
              />
              <StatItem
                label="Branch coverage"
                value={quality.branchCoveragePercent == null ? 'Unavailable' : `${quality.branchCoveragePercent}%`}
                detail="From SonarQube measures"
              />
              <StatItem
                label="Candidate quality"
                value={quality.candidateReadiness ? quality.candidateReadiness.status : 'Blocked'}
                detail="Requires isolated candidate analysis"
                tone="warning"
              />
            </div>

            {quality.commitSha && (
              <div className="commit-bar">
                <GitCommitHorizontal aria-hidden="true" size={15} className="muted" />
                <span className="muted">{isStale ? 'Stale analyzed commit:' : 'Analyzed commit:'}</span>
                <code className="hash-text">{quality.commitSha}</code>
                <CopyButton value={quality.commitSha} label="Copy commit SHA" />
              </div>
            )}

            {quality.candidateReadiness && (
              <p className="muted mt-3">
                <strong>Candidate eligibility:</strong> {quality.candidateReadiness.reason}
              </p>
            )}
          </>
        ) : (
          <Empty>No repository quality evidence recorded.</Empty>
        )}
      </Panel>

      <div className="desk-split">
        <Panel
          title="Deterministic regression checks"
          note="Automated fixture checks from candidate verification — separate from SonarQube."
        >
          {quality ? <Checks checks={quality.regressions} /> : <Empty>No regression checks recorded.</Empty>}
        </Panel>

        <Panel
          title="Model usage &amp; estimated cost"
          note="Tirion estimates only; excludes local Omega calls and is not a provider bill."
        >
          {budget.used === null ? (
            <div className="callout-bar callout-amber">
              <AlertTriangle aria-hidden="true" size={16} />
              <span>Model request count unavailable. Reserved shift budget: <strong>{budget.limit}</strong>.</span>
            </div>
          ) : (
            <Meter label="Observed model requests" value={budget.used} limit={budget.limit} />
          )}

          <dl className="kv-list">
            <div>
              <dt>Estimated model cost</dt>
              <dd>
                {quality?.estimate
                  ? `${quality.estimate.currency} ${quality.estimate.amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 8 })}`
                  : 'Unavailable'}
              </dd>
            </div>
            {quality?.subscriptionCoveredUsd != null && (
              <div>
                <dt>Subscription-covered estimate</dt>
                <dd>
                  USD {quality.subscriptionCoveredUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 6 })}
                </dd>
              </div>
            )}
          </dl>
          {quality?.estimate && <p className="muted mt-2">{quality.estimate.basis}</p>}
        </Panel>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  7. Demo-only Report Placeholder                                           */
/* -------------------------------------------------------------------------- */

export function DemoReports({ reports }: { reports: DashboardSnapshot['reports'] }) {
  const summarize = (checks: EvidenceCheck[]) => ({
    total: checks.length,
    verified: checks.filter((c) => c.status === 'verified').length,
    failed: checks.filter((c) => c.status === 'failed').length,
  });

  return (
    <div className="stack">
      <div className="callout-bar callout-amber" role="note">
        <Info aria-hidden="true" size={16} />
        <span>
          Demo fixtures cannot be exported as recorded shift evidence. Connect the read-only API against a recorded workspace to generate and download a Morning Report.
        </span>
      </div>
      {reports.length ? reports.map((report) => {
        const counts = summarize(report.checks);
        return (
          <Panel
            key={report.id}
            title={report.id}
            note={report.summary}
            action={<Badge status="warning">Demo fixture</Badge>}
          >
            <p className="muted mb-3">
              {counts.total} illustrative checks ({counts.verified} verified, {counts.failed} failed).
            </p>
            <Checks checks={report.checks} />
          </Panel>
        );
      }) : (
        <Empty>No reports available.</Empty>
      )}
    </div>
  );
}
