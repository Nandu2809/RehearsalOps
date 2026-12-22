import type { ReactNode } from 'react';
import type { Check, Status } from './data/contracts';

export function Badge({ status, children }: { status: Status; children?: ReactNode }) {
  return (
    <span className={`badge ${status}`}>
      <span className="badge-dot" aria-hidden="true" />
      {children ?? status}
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
    <section className={`panel ${className}`.trim()}>
      <div className="panel-head">
        <div>
          <h2>{title}</h2>
          {note && <p className="muted panel-note">{note}</p>}
        </div>
        {action && <div className="panel-action">{action}</div>}
      </div>
      <div className="panel-body">{children}</div>
    </section>
  );
}

export function Metric({ label, value, hint, tone }: {
  label: string;
  value: ReactNode;
  hint: string;
  tone?: Status;
}) {
  return (
    <div className={`panel metric${tone ? ` metric-${tone}` : ''}`}>
      <p className="metric-label">{label}</p>
      <strong className="metric-value">{value}</strong>
      <small className="metric-hint">{hint}</small>
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>;
}

export function Checks({ checks }: { checks: Check[] }) {
  return checks.length ? (
    <ul className="rows">
      {checks.map((check, index) => (
        <li key={`${check.name}-${index}`}>
          <div className="row-copy">
            <strong>{check.name}</strong>
            <p className="muted">{check.result}</p>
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
          <p className="meter-foot muted">
            {over
              ? `${value - limit} above reserved budget`
              : `${remaining} remaining of ${limit} reserved`}
            {note ? ` · ${note}` : ''}
          </p>
        </>
      ) : (
        <p className="meter-foot muted">No reserved budget limit specified.{note ? ` · ${note}` : ''}</p>
      )}
    </div>
  );
}
