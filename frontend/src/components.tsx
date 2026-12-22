import type { ReactNode } from 'react';
import type { Check, Status } from './data/contracts';

const statusLabels: Record<Status, string> = {
  verified: 'Verified',
  warning: 'Attention',
  failed: 'Failed',
  running: 'In progress',
  queued: 'Pending',
  neutral: 'Recorded',
};

export function Badge({ status, children }: { status: Status; children?: ReactNode }) {
  return (
    <span className={`status-tag status-${status}`}>
      <span className="status-mark" aria-hidden="true" />
      <span>{children ?? statusLabels[status]}</span>
    </span>
  );
}

export function Panel({ title, note, action, children, className = '' }: {
  title: string;
  note?: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`desk-panel ${className}`.trim()}>
      <div className="desk-panel-head">
        <div className="desk-panel-title">
          <h2>{title}</h2>
          {note && <p className="muted desk-panel-note">{note}</p>}
        </div>
        {action && <div className="desk-panel-action">{action}</div>}
      </div>
      <div className="desk-panel-body">{children}</div>
    </section>
  );
}

export function StatItem({ label, value, detail, tone }: {
  label: string;
  value: ReactNode;
  detail?: string;
  tone?: 'verified' | 'failed' | 'warning';
}) {
  return (
    <div className={`stat-item${tone ? ` stat-${tone}` : ''}`}>
      <span className="stat-label">{label}</span>
      <strong className="stat-value">{value}</strong>
      {detail && <span className="stat-detail">{detail}</span>}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="empty-state">{children}</p>;
}

export function Checks({ checks }: { checks: Check[] }) {
  return checks.length ? (
    <ul className="ledger">
      {checks.map((check, index) => (
        <li key={`${check.name}-${index}`}>
          <div className="ledger-main">
            <strong>{check.name}</strong>
            <span className="muted">{check.result}</span>
          </div>
          <Badge status={check.status} />
        </li>
      ))}
    </ul>
  ) : (
    <Empty>No verification results recorded.</Empty>
  );
}

export function Meter({ label, value, limit, note }: {
  label: string;
  value: number;
  limit: number;
  note?: string;
}) {
  const ratio = limit > 0 ? Math.min(100, Math.round((value / limit) * 100)) : 0;
  const remaining = Math.max(0, limit - value);
  const over = limit > 0 && value > limit;
  return (
    <div className="meter">
      <div className="meter-head">
        <span className="meter-label">{label}</span>
        <strong className="meter-figure">
          {value} <span className="muted">/ {limit}</span>
          {limit > 0 && <span className="meter-pct">{ratio}%</span>}
        </strong>
      </div>
      {limit > 0 ? (
        <>
          <progress
            className={over ? 'over' : undefined}
            aria-label={label}
            value={Math.min(value, limit)}
            max={limit}
          />
          <p className="meter-foot">
            {over
              ? `${value - limit} above reserved budget`
              : `${remaining} remaining of ${limit} reserved cap`}
            {note ? ` · ${note}` : ''}
          </p>
        </>
      ) : (
        <p className="meter-foot">No reserved budget limit specified.{note ? ` · ${note}` : ''}</p>
      )}
    </div>
  );
}
