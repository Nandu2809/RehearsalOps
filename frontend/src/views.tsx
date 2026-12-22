import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Bot,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock3,
  Copy,
  Download,
  Eye,
  GitCommitHorizontal,
  History,
  Info,
  Loader2,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Wrench,
  XCircle,
} from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Badge, Checks, Empty, Meter, Metric, Panel } from './components';
import type { Check as EvidenceCheck, DashboardSnapshot, Stage } from './data/contracts';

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
        className={`copy${state === 'copied' ? ' copy-done' : ''}`}
        type="button"
        disabled={placeholder}
        aria-label={label}
        onClick={() => void copy(value)}
      >
        {state === 'copied' ? <Check aria-hidden="true" size={14} /> : <Copy aria-hidden="true" size={14} />}
        <span>{placeholder ? 'Fixture only' : state === 'copied' ? 'Copied' : 'Copy'}</span>
      </button>
      <span className="sr-only" role="status">
        {state === 'copied' ? `${label} copied to clipboard.` : state === 'error' ? 'Could not copy. Select the value manually.' : ''}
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
  return { missed, pending, open, baselineFailures, candidateVerified };
}

export function Mission({ shift }: { shift: DashboardSnapshot['shift'] }) {
  const summary = summarizeCycles(shift);
  return (
    <div className="stack">
      <section className="panel shift" aria-label="Shift overview">
        <div className="shift-top">
          <div>
            <p className="eyebrow">OVERNIGHT REHEARSAL</p>
            <h2 className="shift-title">
              Night shift <span className="muted">/ {shift.id}</span>
            </h2>
          </div>
          <div className="shift-top-badges">
            {shift.mode && <span className="mode">Mode: {shift.mode}</span>}
            <Badge status={shift.status}>{shift.recordedStatus ?? shift.status}</Badge>
          </div>
        </div>

        <div className="shift-readout">
          <div className="shift-stat">
            <p className="eyebrow">RECORDED ELAPSED</p>
            <strong>{shift.elapsedSeconds == null ? 'Unavailable' : duration(shift.elapsedSeconds)}</strong>
            <p className="muted">Through last persisted shift or cycle timestamp</p>
          </div>
          <div className="shift-stat">
            <p className="eyebrow">SCHEDULED CYCLES</p>
            <strong>{shift.scheduled}</strong>
            <p className="muted">
              {summary.pending === null
                ? 'Total slots planned for shift'
                : summary.pending > 0
                  ? `${summary.pending} unreached · ${summary.open} open`
                  : summary.open > 0
                    ? `${summary.open} still open`
                    : 'All scheduled slots elapsed'}
            </p>
          </div>
          <div className="shift-stat">
            <p className="eyebrow">COMPLETED CYCLES</p>
            <strong className="tone-candidate">{shift.completed}</strong>
            <p className="muted">{shift.completed} of {shift.scheduled} completed</p>
          </div>
          <div className="shift-stat">
            <p className="eyebrow">MISSED CYCLES</p>
            <strong className={summary.missed && summary.missed > 0 ? 'tone-failed' : ''}>
              {summary.missed === null ? 'Unavailable' : summary.missed}
            </strong>
            <p className="muted">
              {summary.missed === null
                ? 'Slot-level cycle records absent'
                : shift.recordedStatus === 'completed'
                  ? 'Scheduled slots with no recorded cycle'
                  : 'Skipped slots before latest recorded cycle'}
            </p>
          </div>
        </div>

        {shift.cycles && shift.scheduled > 0 && <CycleTimeline shift={shift} summary={summary} />}
      </section>

      <div className="metrics">
        <Metric
          label="Verified candidates"
          value={shift.verified}
          hint={summary.baselineFailures !== null
            ? `${summary.baselineFailures} baseline failure${summary.baselineFailures === 1 ? '' : 's'} recorded`
            : 'Passed candidate verification'}
          tone={shift.verified > 0 ? 'verified' : undefined}
        />
        <Metric
          label="Duplicates prevented"
          value={shift.duplicates}
          hint="Equivalent proposals not repeated"
        />
        <Metric
          label="Observed model requests"
          value={shift.budget.used === null ? 'Unavailable' : shift.budget.used}
          hint={shift.budget.used === null
            ? 'Incomplete request count in recorded outcomes'
            : `vs ${shift.budget.limit} reserved budget`}
        />
        <Metric
          label="Reserved budget"
          value={shift.budget.limit}
          hint="Configured shift model-request cap"
        />
      </div>

      <Panel
        title="Model request budget"
        note="Observed requests come strictly from recorded repair outcomes; unavailable counts are never estimated."
      >
        {shift.budget.used === null ? (
          <div className="banner banner-warning">
            <AlertTriangle aria-hidden="true" size={16} />
            <div>
              <strong>Observed count unavailable</strong>
              <p className="muted">
                Reserved shift budget: <strong>{shift.budget.limit}</strong> model requests. One or more repair outcomes do not include a recorded Tirion request count.
              </p>
            </div>
          </div>
        ) : (
          <Meter
            label="Observed model requests vs reserved budget"
            value={shift.budget.used}
            limit={shift.budget.limit}
          />
        )}
      </Panel>

      <Panel title="Shift execution timeline" note="Chronological events persisted across the rehearsal window.">
        {shift.timeline.length ? (
          <ol className="timeline-list">
            {shift.timeline.map((event, index) => (
              <li key={index} className={`timeline-item ${event.status}`}>
                <span className="timeline-node" aria-hidden="true" />
                <div className="timeline-content">
                  <div className="timeline-head">
                    <p className="eyebrow">{formatTimestamp(event.time)}</p>
                    <Badge status={event.status} />
                  </div>
                  <strong>{event.title}</strong>
                  <p className="muted">{event.detail}</p>
                </div>
              </li>
            ))}
          </ol>
        ) : (
          <Empty>No shift events recorded.</Empty>
        )}
      </Panel>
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
    <div className="cycle-section">
      <div className="cycle-summary-row">
        <p className="eyebrow">BASELINE VS CANDIDATE CYCLE TRACK ({shift.scheduled} SLOTS)</p>
        <div className="cycle-contrast-pills">
          <span className="pill-baseline">
            <XCircle aria-hidden="true" size={13} /> Baseline failed: {summary.baselineFailures ?? 0}
          </span>
          <span className="pill-candidate">
            <CheckCircle2 aria-hidden="true" size={13} /> Candidate verified: {summary.candidateVerified ?? 0}
          </span>
        </div>
      </div>

      <div className="dual-track">
        <div className="track-row">
          <span className="track-label muted">Baseline</span>
          <ol className="cycle-strip" aria-label="Baseline result by cycle slot">
            {slots.map(({ slot, count, cycle }) => {
              const isMissed = !cycle && (isCompleted || slot < maxRecorded);
              const tone = cycle
                ? cycle.baseline === 'FAIL' ? 'failed' : 'verified'
                : isMissed ? 'missed' : 'queued';
              const label = cycle
                ? `Cycle ${slot + 1} baseline: ${cycle.baseline}`
                : isMissed
                  ? `Slot${count === 1 ? '' : 's'} ${slot + 1}${count === 1 ? '' : `–${slot + count}`}: missed (no recorded cycle)`
                  : `Slot${count === 1 ? '' : 's'} ${slot + 1}${count === 1 ? '' : `–${slot + count}`}: not yet reached`;
              return (
                <li key={slot} className={tone} style={{ flexGrow: count }} title={label}>
                  <span className="sr-only">{label}</span>
                </li>
              );
            })}
          </ol>
        </div>
        <div className="track-row">
          <span className="track-label muted">Candidate</span>
          <ol className="cycle-strip" aria-label="Candidate verification result by cycle slot">
            {slots.map(({ slot, count, cycle }) => {
              const verdict = cycle ? (cycle.repair ?? cycle.recheck) : null;
              const isMissed = !cycle && (isCompleted || slot < maxRecorded);
              const tone = !cycle
                ? isMissed ? 'missed' : 'queued'
                : !cycle.completed ? 'running'
                  : verdict === 'PASS' ? 'verified'
                    : verdict === 'FAIL' ? 'failed'
                      : verdict === 'verification-error' ? 'warning'
                        : 'neutral';
              const label = !cycle
                ? isMissed
                  ? `Slot${count === 1 ? '' : 's'} ${slot + 1}${count === 1 ? '' : `–${slot + count}`}: missed`
                  : `Slot${count === 1 ? '' : 's'} ${slot + 1}${count === 1 ? '' : `–${slot + count}`}: not yet reached`
                : `Cycle ${slot + 1} candidate: ${verdict ?? (cycle.completed ? 'not run' : 'in progress')}`;
              return (
                <li key={slot} className={tone} style={{ flexGrow: count }} title={label}>
                  <span className="sr-only">{label}</span>
                </li>
              );
            })}
          </ol>
        </div>
      </div>

      <div className="cycle-key" aria-label="Cycle track legend">
        <Badge status="verified">Passed / Verified</Badge>
        <Badge status="failed">Failed</Badge>
        <Badge status="running">In progress</Badge>
        <Badge status="warning">Error / Needs inspection</Badge>
        <span className="legend-chip"><span className="swatch swatch-missed" aria-hidden="true" /> Missed slot</span>
        <span className="legend-chip"><span className="swatch swatch-queued" aria-hidden="true" /> Unreached</span>
      </div>

      {cycles.length > 0 && (
        <div className="table-scroll cycle-details">
          <table>
            <thead>
              <tr>
                <th scope="col">Cycle</th>
                <th scope="col">Baseline</th>
                <th scope="col">Repair verification</th>
                <th scope="col">Candidate recheck</th>
                <th scope="col">Cycle state</th>
              </tr>
            </thead>
            <tbody>
              {cycles.map(({ slot, completed, baseline, repair, recheck, status }) => (
                <tr key={slot}>
                  <th scope="row">#{slot + 1}</th>
                  {[baseline, repair, recheck].map((result, index) => (
                    <td key={index}>
                      <Badge status={result === 'PASS' ? 'verified' : result === 'FAIL' ? 'failed' : result ? 'warning' : 'neutral'}>
                        {result === 'verification-error' ? 'Error' : result ?? 'Not recorded'}
                      </Badge>
                    </td>
                  ))}
                  <td>
                    <Badge status={completed ? status : 'running'}>
                      {completed ? (baseline === 'FAIL' && (repair === 'PASS' || recheck === 'PASS') ? 'Candidate passed' : status) : 'Open'}
                    </Badge>
                  </td>
                </tr>
              ))}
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

type StageRole = 'omega-diagnosis' | 'tirion-proposal' | 'deterministic-verify' | 'advisory-review' | 'deterministic';

const roleMeta: Record<StageRole, { label: string; subtitle: string; icon: typeof Activity }> = {
  'omega-diagnosis': { label: 'Omega diagnosis', subtitle: 'AI root-cause analysis', icon: Bot },
  'tirion-proposal': { label: 'Tirion proposal', subtitle: 'Candidate patch synthesis', icon: Sparkles },
  'deterministic-verify': { label: 'Deterministic verification', subtitle: 'Automated invariant checks', icon: ShieldCheck },
  'advisory-review': { label: 'Advisory review', subtitle: 'Omega post-check review', icon: Eye },
  deterministic: { label: 'Deterministic step', subtitle: 'Workflow orchestration', icon: Wrench },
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
  if (name === 'review' || agent.includes('review')) {
    return 'advisory-review';
  }
  if (name === 'verify' || (!agent.includes('omega') && (name.includes('verif') || agent.includes('verif')))) {
    return 'deterministic-verify';
  }
  return 'deterministic';
}

export function Observatory({ stages }: { stages: DashboardSnapshot['stages'] }) {
  const recordedDurations = stages.flatMap((stage) => stage.elapsedSeconds === null ? [] : [stage.elapsedSeconds]);
  const maxDuration = recordedDurations.length ? Math.max(...recordedDurations) : 0;
  const sumDuration = recordedDurations.reduce((total, value) => total + value, 0);
  const completedCount = stages.filter((stage) => stage.status === 'verified').length;
  const failedCount = stages.filter((stage) => stage.status === 'failed').length;

  return (
    <div className="stack">
      <div className="metrics">
        <Metric label="Workflow stages" value={stages.length} hint="Stages in latest recorded repair run" />
        <Metric label="Completed stages" value={completedCount} hint={`${stages.length - completedCount} pending, running, or failed`} tone={completedCount === stages.length && stages.length > 0 ? 'verified' : undefined} />
        <Metric label="Failed stages" value={failedCount} hint="Recorded stage execution failures" tone={failedCount > 0 ? 'failed' : undefined} />
        <Metric
          label="Recorded duration"
          value={recordedDurations.length ? duration(sumDuration) : 'Unavailable'}
          hint={recordedDurations.length ? `Sum across ${recordedDurations.length} of ${stages.length} stages` : 'No stage timestamps recorded'}
        />
      </div>

      <Panel
        title="Workflow execution graph"
        note="Directed pipeline distinguishing Omega diagnosis, Tirion proposal, deterministic verification, and advisory review."
      >
        <div className="role-legend" aria-label="Stage role legend">
          {(['omega-diagnosis', 'tirion-proposal', 'deterministic-verify', 'advisory-review', 'deterministic'] as const).map((role) => {
            const meta = roleMeta[role];
            const Icon = meta.icon;
            return (
              <span key={role} className={`role-pill role-${role}`}>
                <Icon aria-hidden="true" size={14} />
                <span><strong>{meta.label}</strong> <span className="muted">· {meta.subtitle}</span></span>
              </span>
            );
          })}
        </div>

        {stages.length ? (
          <ol className="workflow">
            {stages.map((stage, index) => {
              const role = classifyStage(stage);
              const meta = roleMeta[role];
              const Icon = meta.icon;
              const widthPct = stage.elapsedSeconds !== null && maxDuration > 0
                ? Math.max(6, Math.round((stage.elapsedSeconds / maxDuration) * 100))
                : 0;
              return (
                <li key={index} className="workflow-item">
                  <div className={`workflow-node role-${role} status-${stage.status}`}>
                    <div className="workflow-top">
                      <span className="eyebrow workflow-step">
                        STEP {String(index + 1).padStart(2, '0')}
                      </span>
                      <Badge status={stage.status} />
                    </div>
                    <div className="workflow-actor-row">
                      <Icon aria-hidden="true" size={15} className="workflow-actor-icon" />
                      <span className="workflow-actor">{meta.label}</span>
                    </div>
                    <strong className="workflow-name">{stage.name.replaceAll('-', ' ')}</strong>
                    <p className="muted workflow-agent">{stage.agent}</p>
                    <div className="workflow-duration">
                      <span className="workflow-duration-label">
                        <Clock3 aria-hidden="true" size={13} />
                        {stage.elapsedSeconds === null ? 'Duration unavailable' : duration(stage.elapsedSeconds)}
                      </span>
                      {stage.elapsedSeconds !== null && maxDuration > 0 && (
                        <div className="duration-bar" aria-hidden="true">
                          <span style={{ width: `${widthPct}%` }} />
                        </div>
                      )}
                    </div>
                  </div>
                  {index < stages.length - 1 && (
                    <span className="workflow-arrow" aria-hidden="true">
                      <ChevronRight size={18} />
                    </span>
                  )}
                </li>
              );
            })}
          </ol>
        ) : (
          <Empty>No workflow stages recorded.</Empty>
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
  if (diff === 0) return 'Unchanged (0)';
  return diff > 0 ? `+${diff}` : `${diff}`;
}

export function Lab({ scenarios }: { scenarios: DashboardSnapshot['scenarios'] }) {
  if (!scenarios.length) return <Empty>No scenario comparisons recorded.</Empty>;
  return (
    <div className="split">
      {scenarios.map(({ id, name, baseline, candidate }) => {
        const rows = [
          { metric: 'Attempts', Baseline: baseline.attempts, Candidate: candidate?.attempts },
          { metric: 'Accepted', Baseline: baseline.accepted, Candidate: candidate?.accepted },
          { metric: 'Timeouts', Baseline: baseline.timeouts, Candidate: candidate?.timeouts },
        ];
        const acceptedReduced = candidate !== null && candidate.accepted < baseline.accepted;
        const eliminatedDuplicate = acceptedReduced && baseline.accepted === 2 && candidate.accepted === 1;
        const timeoutsUnchanged = candidate !== null && candidate.timeouts === baseline.timeouts;

        return (
          <Panel
            key={id}
            title={`${id} · ${name}`}
            note="Recorded delivery attempts, accepted notifications, and timeout counts."
          >
            <div className="lab-callouts">
              {acceptedReduced && (
                <div className="callout callout-candidate">
                  <p className="eyebrow">
                    {eliminatedDuplicate ? 'DUPLICATE NOTIFICATION ELIMINATED' : 'ACCEPTED NOTIFICATIONS REDUCED'}
                  </p>
                  <div className="callout-figure">
                    <span className="baseline">{baseline.accepted}</span>
                    <ArrowRight aria-hidden="true" size={22} />
                    <span className="candidate">{candidate.accepted}</span>
                    <span className="delta-tag delta-good">
                      −{baseline.accepted - candidate.accepted} accepted
                    </span>
                  </div>
                  <p className="muted">
                    Accepted notifications reduced from {baseline.accepted} (baseline) to {candidate.accepted} (candidate).
                  </p>
                </div>
              )}

              {candidate ? (
                <div className={`callout ${timeoutsUnchanged ? 'callout-neutral' : 'callout-warning'}`}>
                  <p className="eyebrow">
                    {timeoutsUnchanged ? 'TIMEOUT BEHAVIOR UNCHANGED' : 'TIMEOUT COUNT CHANGED'}
                  </p>
                  <div className="callout-figure callout-figure-sm">
                    <span className="baseline">{baseline.timeouts}</span>
                    <ArrowRight aria-hidden="true" size={18} />
                    <span className="candidate">{candidate.timeouts}</span>
                    <span className="delta-tag">
                      {timeoutsUnchanged ? 'No regression' : formatDelta(baseline.timeouts, candidate.timeouts)}
                    </span>
                  </div>
                  <p className="muted">
                    {timeoutsUnchanged
                      ? `Observed timeouts remain ${candidate.timeouts} in both baseline and candidate runs.`
                      : `Observed timeouts changed from ${baseline.timeouts} to ${candidate.timeouts}.`}
                  </p>
                </div>
              ) : (
                <div className="callout callout-neutral">
                  <p className="eyebrow">CANDIDATE NOT RECORDED</p>
                  <p className="muted">Only baseline evidence is available for this scenario.</p>
                </div>
              )}
            </div>

            <div className="chart-legend" role="note" aria-label="Chart series legend">
              <span className="legend-chip">
                <span className="swatch swatch-baseline" aria-hidden="true" /> Baseline (unrepaired)
              </span>
              <span className="legend-chip">
                <span className="swatch swatch-candidate" aria-hidden="true" />
                {candidate ? 'Candidate (verified replay)' : 'Candidate (not recorded)'}
              </span>
            </div>

            <div aria-hidden="true" className="chart-box">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={rows} margin={{ top: 10, right: 12, left: -4, bottom: 4 }}>
                  <CartesianGrid vertical={false} stroke="#27344b" strokeDasharray="3 3" />
                  <XAxis dataKey="metric" tick={{ fill: '#c8d5ea', fontSize: 12 }} axisLine={{ stroke: '#314262' }} />
                  <YAxis width={34} allowDecimals={false} tick={{ fill: '#c8d5ea', fontSize: 12 }} axisLine={false} tickLine={false} />
                  <Tooltip
                    cursor={{ fill: 'rgba(168, 187, 255, 0.08)' }}
                    contentStyle={{ background: '#0e172a', borderColor: '#3b4e70', borderRadius: '0.5rem', color: '#e8eefb' }}
                  />
                  <Legend wrapperStyle={{ fontSize: '12px', color: '#c8d5ea', paddingTop: '6px' }} />
                  <Bar name="Baseline" dataKey="Baseline" fill="#fa889b" radius={[5, 5, 0, 0]} maxBarSize={52} />
                  {candidate && (
                    <Bar name="Candidate" dataKey="Candidate" fill="#66e1aa" radius={[5, 5, 0, 0]} maxBarSize={52} />
                  )}
                </BarChart>
              </ResponsiveContainer>
            </div>

            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Metric</th>
                    <th scope="col">Baseline</th>
                    <th scope="col">Candidate</th>
                    <th scope="col">Delta</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.metric}>
                      <th scope="row">{row.metric}</th>
                      <td className="num">{row.Baseline}</td>
                      <td className="num">{row.Candidate ?? 'Not recorded'}</td>
                      <td className="num muted">{formatDelta(row.Baseline, row.Candidate)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <h3 className="subsection-title">Invariant violations</h3>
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
  );
}

/* -------------------------------------------------------------------------- */
/*  4. Repair Review                                                          */
/* -------------------------------------------------------------------------- */

function Fingerprint({ artifact, digest }: { artifact: string; digest: string }) {
  return (
    <div className="fingerprint">
      <dt>{artifact}</dt>
      <dd>
        <code className="hash-value">{digest}</code>
        <CopyButton value={digest} label={`Copy ${artifact}`} />
      </dd>
    </div>
  );
}

function Diff({ text, file }: { text: string; file: string }) {
  const lines = text.split('\n');
  let additions = 0;
  let deletions = 0;
  for (const line of lines) {
    if (line.startsWith('+') && !line.startsWith('+++ ')) additions++;
    else if (line.startsWith('-') && !line.startsWith('--- ')) deletions++;
  }

  return (
    <div className="diff-wrap">
      <div className="diff-header">
        <span className="diff-file">{file}</span>
        <span className="diff-stats" aria-label={`${additions} additions, ${deletions} deletions`}>
          <span className="diff-stat-add">+{additions}</span>
          <span className="diff-stat-del">−{deletions}</span>
        </span>
      </div>
      <pre className="diff" tabIndex={0} aria-label="Recorded unified diff">
        <code>
          {lines.map((line, index) => {
            const isMeta = /^(?:\+\+\+ |--- |diff |index )/.test(line);
            const isHunk = line.startsWith('@@');
            const isAdd = !isMeta && line.startsWith('+');
            const isRemove = !isMeta && line.startsWith('-');
            const tone = isHunk ? 'diff-hunk' : isMeta ? 'diff-meta' : isAdd ? 'diff-add' : isRemove ? 'diff-remove' : 'diff-context';
            const marker = isAdd ? '+' : isRemove ? '−' : isHunk ? '@' : ' ';
            const display = isAdd || isRemove ? line.slice(1) : line;
            return (
              <span key={index} className={`diff-line ${tone}`}>
                <span className="diff-gutter" aria-hidden="true">{marker}</span>
                <span className="diff-code">{display || ' '}</span>
              </span>
            );
          })}
        </code>
      </pre>
    </div>
  );
}

export function Review({ repairs }: { repairs: DashboardSnapshot['repairs'] }) {
  if (!repairs.length) return <Empty>No repair candidates recorded.</Empty>;
  return (
    <div className="stack">
      {repairs.map((repair) => {
        const normalized = repair.reviewStatus.toLowerCase();
        const awaitingHuman = normalized.includes('awaiting') || normalized.includes('pending');
        const notEligible = normalized.includes('not-eligible') || normalized.includes('not eligible');
        return (
          <Panel key={repair.id} title={repair.title} note={repair.explanation}>
            <div className={`review-status ${awaitingHuman ? 'review-awaiting' : notEligible ? 'review-blocked' : ''}`}>
              <div className="review-status-copy">
                <p className="eyebrow">
                  {awaitingHuman
                    ? 'AWAITING HUMAN REVIEW · NOT DEPLOYED'
                    : notEligible
                      ? 'NOT ELIGIBLE FOR REVIEW · NOT DEPLOYED'
                      : 'HUMAN REVIEW STATUS · NOT DEPLOYED'}
                </p>
                <p className="muted">
                  {awaitingHuman
                    ? 'This verified candidate awaits explicit human approval and has not been applied or deployed.'
                    : notEligible
                      ? 'This candidate failed verification criteria and is not eligible for deployment.'
                      : 'Candidates are never automatically deployed without recorded human review.'}
                </p>
                <code className="review-id">{repair.id}</code>
              </div>
              <div className="review-badges">
                <Badge status={awaitingHuman ? 'warning' : notEligible ? 'failed' : 'neutral'}>
                  {repair.reviewStatus.replaceAll('-', ' ')}
                </Badge>
                <Badge status="neutral">Not deployed</Badge>
              </div>
            </div>

            <h3 className="subsection-title">Recorded diff</h3>
            {repair.diff ? (
              <Diff text={repair.diff} file={repair.file} />
            ) : repair.before || repair.after ? (
              <div className="split">
                <div>
                  <p className="eyebrow mb-2">BEFORE · {repair.file}</p>
                  <pre className="before">{repair.before}</pre>
                </div>
                <div>
                  <p className="eyebrow mb-2">AFTER · {repair.file}</p>
                  <pre className="after">{repair.after}</pre>
                </div>
              </div>
            ) : (
              <Empty>No changed lines recorded.</Empty>
            )}

            <details className="integrity" open>
              <summary>
                Integrity hashes <span className="muted">({repair.fingerprints.length})</span>
              </summary>
              {repair.fingerprints.length ? (
                <dl className="facts fingerprints-list">
                  {repair.fingerprints.map((fingerprint) => (
                    <Fingerprint key={`${fingerprint.artifact}-${fingerprint.digest}`} {...fingerprint} />
                  ))}
                </dl>
              ) : (
                <Empty>No integrity hashes recorded.</Empty>
              )}
            </details>

            <h3 className="subsection-title">Verification &amp; regressions</h3>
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
  if (!recoveries.length) return <Empty>No persisted checkpoints recorded.</Empty>;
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
                {wasResumed ? 'Interrupted & resumed' : 'Normal persistence only'}
              </Badge>
            }
          >
            <div className={`banner ${wasResumed ? 'banner-candidate' : 'banner-info'}`}>
              {wasResumed ? <History aria-hidden="true" size={16} /> : <Info aria-hidden="true" size={16} />}
              <div>
                <strong>
                  {wasResumed
                    ? 'Recorded interruption and resumed execution'
                    : 'Normal checkpoint persistence — no interruption or resume recorded'}
                </strong>
                <p className="muted">
                  {wasResumed
                    ? 'A continuation run resumed from this persisted checkpoint lineage.'
                    : 'Checkpoints are persisted during normal durable runs. Absence of a continuation run does not indicate crash recovery.'}
                </p>
              </div>
            </div>

            <div className="recovery-flow" aria-label="Execution lineage">
              <div className="recovery-node">
                <span className="eyebrow">ORIGINAL EXECUTION</span>
                <code>{record.original}</code>
              </div>
              <ArrowRight aria-hidden="true" size={18} className="recovery-arrow" />
              <div className="recovery-node recovery-node-cp">
                <span className="eyebrow">CHECKPOINT</span>
                <code>{record.checkpoint}</code>
              </div>
              <ArrowRight aria-hidden="true" size={18} className="recovery-arrow" />
              <div className={`recovery-node ${wasResumed ? 'recovery-node-resumed' : 'recovery-node-none'}`}>
                <span className="eyebrow">{wasResumed ? 'RESUMED EXECUTION' : 'CONTINUATION'}</span>
                <code>{record.resumed ?? 'Not resumed'}</code>
              </div>
            </div>

            <div className="split mt-5">
              <div>
                <h3>Completed stages <span className="muted">({record.completed.length})</span></h3>
                {record.completed.length ? (
                  <ul className="stage-chips">
                    {record.completed.map((stage, index) => (
                      <li key={index} className="stage-chip stage-chip-done">
                        <CheckCircle2 aria-hidden="true" size={13} /> {stage}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="muted mt-2">None recorded.</p>
                )}
              </div>
              <div>
                <h3>Remaining stages <span className="muted">({record.remaining.length})</span></h3>
                {record.remaining.length ? (
                  <ul className="stage-chips">
                    {record.remaining.map((stage, index) => (
                      <li key={index} className="stage-chip stage-chip-pending">
                        <Clock3 aria-hidden="true" size={13} /> {stage}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="muted mt-2">None recorded.</p>
                )}
              </div>
            </div>

            <h3 className="subsection-title">Checkpoint timeline</h3>
            {record.history.length ? (
              <ol className="checkpoint-track">
                {record.history.map((event, index) => {
                  const isContinuation = /continued as\s/i.test(event.detail) || /resumed/i.test(event.detail);
                  return (
                    <li key={index} className={isContinuation ? 'cp-resumed' : 'cp-normal'}>
                      <div className="cp-head">
                        <p className="eyebrow">{formatTimestamp(event.time)}</p>
                        <Badge status={isContinuation ? 'verified' : 'neutral'}>
                          {isContinuation ? 'Resumed' : 'Persisted'}
                        </Badge>
                      </div>
                      <p className="cp-detail">{event.detail}</p>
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
        title="Repository health"
        note="SonarQube results require independently recorded evidence matching the expected commit. Missing or stale records are never treated as passing."
      >
        {quality ? (
          <>
            <div className="split quality-readout">
              <div className={`quality-gate-card ${isPassing ? 'gate-ok' : isFailing ? 'gate-err' : 'gate-warn'}`}>
                <div className="gate-head">
                  <p className="eyebrow">SONARQUBE QUALITY GATE</p>
                  <Badge status={quality.gate.status}>
                    {isUnavailable ? 'Unavailable' : isStale ? 'Stale' : isPassing ? 'Recorded OK' : isFailing ? 'Recorded ERROR' : quality.gate.status}
                  </Badge>
                </div>
                <div className="gate-body">
                  {isPassing ? (
                    <ShieldCheck aria-hidden="true" size={22} className="tone-candidate" />
                  ) : isFailing ? (
                    <ShieldAlert aria-hidden="true" size={22} className="tone-failed" />
                  ) : (
                    <AlertTriangle aria-hidden="true" size={22} className="tone-warning" />
                  )}
                  <div>
                    <strong>
                      {isUnavailable
                        ? 'No matching quality gate evidence'
                        : isStale
                          ? 'Recorded analysis is not current'
                          : quality.gate.name}
                    </strong>
                    <p className="muted">{quality.gate.result}</p>
                  </div>
                </div>
              </div>

              <Metric
                label="SonarQube test coverage"
                value={quality.coveragePercent === null ? 'Unavailable' : `${quality.coveragePercent}%`}
                hint={quality.coveragePercent === null ? 'No matching coverage value recorded' : 'From recorded SonarQube analysis'}
              />
            </div>

            {quality.commitSha && (
              <div className="commit-row">
                <GitCommitHorizontal aria-hidden="true" size={16} className="muted" />
                <span className="muted">{isStale ? 'Recorded (stale) commit:' : 'Analyzed commit:'}</span>
                <code className="hash-value">{quality.commitSha}</code>
                <CopyButton value={quality.commitSha} label="Copy commit SHA" />
              </div>
            )}

            {quality.projectKey && <p className="muted">SonarQube Cloud project: <code>{quality.projectKey}</code> · main analysis</p>}
            <div className="split quality-readout mt-4">
              <Metric label="Line coverage" value={quality.lineCoveragePercent == null ? 'Unavailable' : `${quality.lineCoveragePercent}%`} hint="Recorded SonarQube measure" />
              <Metric label="Branch coverage" value={quality.branchCoveragePercent == null ? 'Unavailable' : `${quality.branchCoveragePercent}%`} hint="Recorded SonarQube measure" />
            </div>
            <h3 className="subsection-title">Release readiness</h3>
            <Checks checks={([
              ['Repository quality', quality.repositoryReadiness],
              ['Repair candidate quality', quality.candidateReadiness],
            ] as const).map(([name, readiness]) => ({ name,
              result: `${readiness?.status === 'ready' ? 'Quality requirement met' : 'Blocked'} — ${readiness?.reason ?? 'No independently recorded evidence'}`,
              status: readiness?.status === 'ready' ? 'verified' : 'warning',
            }))} />
            <h3 className="subsection-title">Deterministic repair regressions</h3>
            <Checks checks={quality.regressions} />
          </>
        ) : (
          <Empty>No quality evidence available.</Empty>
        )}
      </Panel>

      <Panel
        title="Model usage &amp; cost"
        note="Observed request counts and recorded cost estimates only. Unavailable data is preserved without substitution."
      >
        {budget.used === null ? (
          <div className="banner banner-warning">
            <AlertTriangle aria-hidden="true" size={16} />
            <span>Model request count unavailable. Reserved shift budget: <strong>{budget.limit}</strong>.</span>
          </div>
        ) : (
          <Meter label="Observed model requests vs reserved budget" value={budget.used} limit={budget.limit} />
        )}

        <div className="cost-grid">
          <div className="cost-card">
            <p className="eyebrow">ESTIMATED MODEL COST</p>
            <strong>
              {quality?.estimate
                ? `${quality.estimate.currency} ${quality.estimate.amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 8 })}`
                : 'Unavailable'}
            </strong>
            <p className="muted">{quality?.estimate ? quality.estimate.basis : 'No complete cost estimate recorded for this shift.'}</p>
          </div>
          {quality?.subscriptionCoveredUsd != null && (
            <div className="cost-card">
              <p className="eyebrow">RECORDED SUBSCRIPTION COVERAGE</p>
              <strong>
                USD {quality.subscriptionCoveredUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 6 })}
              </strong>
              <p className="muted">Tirion recorded subscription-covered portion.</p>
            </div>
          )}
        </div>
      </Panel>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  7. Evidence Reports                                                       */
/* -------------------------------------------------------------------------- */

function extractFilename(disposition: string | null, fallback: string) {
  const match = disposition?.match(/filename="([A-Za-z0-9._-]+)"/);
  return match?.[1] ?? fallback;
}

function summarizeChecks(checks: EvidenceCheck[]) {
  return {
    total: checks.length,
    verified: checks.filter((c) => c.status === 'verified').length,
    failed: checks.filter((c) => c.status === 'failed').length,
    other: checks.filter((c) => c.status !== 'verified' && c.status !== 'failed').length,
  };
}

export function Reports({ reports, exportUrl, shiftId, provenance }: {
  reports: DashboardSnapshot['reports'];
  exportUrl?: string;
  shiftId?: string;
  provenance?: 'recorded' | 'demo';
}) {
  const [download, setDownload] = useState<
    | { kind: 'idle' }
    | { kind: 'loading' }
    | { kind: 'done'; filename: string }
    | { kind: 'error'; message: string }
  >({ kind: 'idle' });

  const isRecorded = provenance === 'recorded' && Boolean(exportUrl);

  async function handleDownload() {
    if (!exportUrl) return;
    setDownload({ kind: 'loading' });
    try {
      const response = await fetch(exportUrl, { cache: 'no-store' });
      if (!response.ok) throw new Error(`Export request failed (HTTP ${response.status}).`);
      const blob = await response.blob();
      const filename = extractFilename(
        response.headers.get('content-disposition'),
        `shift-${shiftId ?? 'evidence'}.json`,
      );
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
      setDownload({ kind: 'done', filename });
    } catch (error) {
      setDownload({
        kind: 'error',
        message: error instanceof Error ? error.message : 'Could not download report.',
      });
    }
  }

  return (
    <div className="stack">
      <Panel
        title="Report export &amp; provenance"
        note="JSON exports preserve recorded provenance, shift cycles, cost fields, and linked workflow records."
        action={
          <Badge status={isRecorded ? 'verified' : 'warning'}>
            {isRecorded ? 'Recorded provenance' : 'Demo fixtures'}
          </Badge>
        }
      >
        <div className={`banner ${isRecorded ? 'banner-info' : 'banner-warning'}`}>
          <Info aria-hidden="true" size={16} />
          <span>
            {isRecorded
              ? 'Evidence below is read directly from the recorded read-only dashboard API for the selected shift.'
              : 'Demo fixtures do not represent recorded execution evidence and cannot be exported as a shift report.'}
          </span>
        </div>

        {exportUrl && (
          <div className="export-row">
            <button
              className="btn"
              type="button"
              disabled={download.kind === 'loading'}
              onClick={() => void handleDownload()}
            >
              {download.kind === 'loading' ? (
                <Loader2 aria-hidden="true" size={15} className="spin" />
              ) : (
                <Download aria-hidden="true" size={15} />
              )}
              <span>{download.kind === 'loading' ? 'Preparing JSON export…' : 'Download shift report (JSON)'}</span>
            </button>

            {download.kind === 'done' && (
              <span className="download-feedback download-ok" role="status">
                <CheckCircle2 aria-hidden="true" size={15} />
                Downloaded <code>{download.filename}</code>
              </span>
            )}
            {download.kind === 'error' && (
              <span className="download-feedback download-err" role="alert">
                <AlertTriangle aria-hidden="true" size={15} />
                {download.message}
              </span>
            )}
          </div>
        )}
      </Panel>

      {reports.length ? reports.map((report) => {
        const counts = summarizeChecks(report.checks);
        return (
          <Panel key={report.id} title={report.id} note={report.summary}>
            <div className="report-summary-strip">
              <div className="report-chip">
                <span className="muted">Total checks</span>
                <strong>{counts.total}</strong>
              </div>
              <div className="report-chip">
                <span className="muted">Verified</span>
                <strong className="tone-candidate">{counts.verified}</strong>
              </div>
              <div className="report-chip">
                <span className="muted">Failed</span>
                <strong className={counts.failed > 0 ? 'tone-failed' : ''}>{counts.failed}</strong>
              </div>
              <div className="report-chip">
                <span className="muted">Other</span>
                <strong>{counts.other}</strong>
              </div>
            </div>

            <h3 className="subsection-title">Verification evidence</h3>
            <Checks checks={report.checks} />
          </Panel>
        );
      }) : (
        <Empty>No shift reports recorded.</Empty>
      )}
    </div>
  );
}
