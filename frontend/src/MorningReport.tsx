import { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Download, Loader2, Printer } from 'lucide-react';
import { Badge, Empty, Panel } from './components';
import { loadMorningReport, reportUrl } from './data/api';
import type { ReportSection } from './data/morning-report';
import { useDashboard } from './data/useDashboard';

function extractFilename(disposition: string | null, fallback: string) {
  const match = disposition?.match(/filename="([A-Za-z0-9._-]+)"/);
  return match?.[1] ?? fallback;
}

function ReportTable({ title, columns, rows }: ReportSection['tables'][number]) {
  return (
    <div className="report-table-block">
      <h3 className="section-sub">{title}</h3>
      {rows.length ? (
        <div className="table-scroll" tabIndex={0} role="region" aria-label={title}>
          <table aria-label={title}>
            <thead>
              <tr>
                {columns.map((column) => (
                  <th key={column} scope="col">{column}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => (
                <tr key={index}>
                  {row.map((value, column) =>
                    column === 0 ? (
                      <th key={column} scope="row" className="cell-mono-check">
                        {value ?? <span className="muted">Unavailable</span>}
                      </th>
                    ) : (
                      <td key={column}>
                        {value ?? <span className="muted">Unavailable</span>}
                      </td>
                    ),
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty>No records available.</Empty>
      )}
    </div>
  );
}

type ExportFormat = 'markdown' | 'json' | 'log';

export function MorningReportView({ shiftId }: { shiftId: string }) {
  const load = useMemo(() => (signal: AbortSignal) => loadMorningReport(shiftId, signal), [shiftId]);
  const { state, retry } = useDashboard(load);
  const [download, setDownload] = useState<
    | { kind: 'idle' }
    | { kind: 'loading'; format: ExportFormat }
    | { kind: 'done'; filename: string }
    | { kind: 'error'; message: string }
  >({ kind: 'idle' });

  async function handleDownload(format: ExportFormat) {
    const ext = format === 'markdown' ? 'md' : 'json';
    const fallback = format === 'log' ? `shift-${shiftId}-log.json` : `shift-${shiftId}.${ext}`;
    setDownload({ kind: 'loading', format });
    try {
      const response = await fetch(reportUrl(shiftId, format), { cache: 'no-store' });
      if (!response.ok) throw new Error(`Export failed (HTTP ${response.status}).`);
      const blob = await response.blob();
      const filename = extractFilename(response.headers.get('content-disposition'), fallback);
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
        message: error instanceof Error ? error.message : 'Download failed.',
      });
    }
  }

  if (state.kind === 'loading') return <p className="empty-state" role="status">Loading recorded morning handover…</p>;
  if (state.kind === 'empty') return <Empty>No morning report evidence is available for this shift.</Empty>;
  if (state.kind === 'error') {
    return (
      <div className="empty-state state-row" role="alert">
        <span>The morning report could not be loaded from the read-only API.</span>
        <button className="btn" type="button" onClick={retry}>Retry</button>
      </div>
    );
  }

  const report = state.data;
  const executive = report.sections.find((part) => part.id === 'executive');
  const actions = report.sections.find((part) => part.id === 'actions');
  const bodySections = report.sections.filter((part) => part.id !== 'executive');

  return (
    <div className="stack morning-report">
      {state.stale && (
        <div className="callout-bar callout-amber no-print" role="status">
          <span>Refresh failed. Showing the last loaded handover report.</span>
          <button className="btn btn-sm" type="button" onClick={retry}>Retry</button>
        </div>
      )}

      <section className="handover-brief" aria-label="Morning handover executive briefing">
        <div className="handover-head">
          <div>
            <p className="meta-label">MORNING HANDOVER · SCHEMA V{report.version}</p>
            <h2 className="handover-title">Shift <code className="id-inline">{report.shiftId}</code></h2>
          </div>
          <Badge status="verified">Recorded evidence</Badge>
        </div>

        {executive && executive.notes.length > 0 && (
          <ul className="brief-points">
            {executive.notes.map((note, index) => (
              <li key={index}>{note}</li>
            ))}
          </ul>
        )}

        <div className="handover-meta">
          <p className="muted">
            <strong>Sources:</strong> {report.sources.join(' · ')}
          </p>
          {actions && actions.notes.length > 0 && (
            <p className="muted">
              <strong>Follow-up items:</strong> {actions.notes.length}
            </p>
          )}
        </div>

        <div className="export-toolbar no-print">
          <div className="export-buttons">
            {([
              ['markdown', 'Markdown handover'],
              ['json', 'JSON report'],
              ['log', 'Execution log (JSON)'],
            ] as const).map(([format, label]) => {
              const busy = download.kind === 'loading' && download.format === format;
              return (
                <button
                  key={format}
                  className={format === 'markdown' ? 'btn btn-primary' : 'btn'}
                  type="button"
                  disabled={download.kind === 'loading'}
                  onClick={() => void handleDownload(format)}
                >
                  {busy ? (
                    <Loader2 aria-hidden="true" size={14} className="spin" />
                  ) : (
                    <Download aria-hidden="true" size={14} />
                  )}
                  <span>{busy ? 'Downloading…' : `Download ${label}`}</span>
                </button>
              );
            })}
            <button className="btn" type="button" onClick={() => window.print()}>
              <Printer aria-hidden="true" size={14} />
              <span>Print</span>
            </button>
          </div>

          {download.kind === 'done' && (
            <p className="download-msg download-ok" role="status">
              <CheckCircle2 aria-hidden="true" size={14} /> Saved <code>{download.filename}</code>
            </p>
          )}
          {download.kind === 'error' && (
            <p className="download-msg download-err" role="alert">
              <AlertTriangle aria-hidden="true" size={14} /> {download.message}
            </p>
          )}
          <p className="muted export-note">
            Reports are generated deterministically from the latest persisted evidence without additional model calls. Exports omit diffs, raw errors, prompts, and provider payloads.
          </p>
        </div>
      </section>

      {bodySections.map((part, index) => (
        <Panel
          key={part.id}
          title={`${String(index + 1).padStart(2, '0')} · ${part.title}`}
        >
          {part.notes.length > 0 && (
            <ul className="note-list">
              {part.notes.map((note, noteIndex) => (
                <li key={noteIndex}>{note}</li>
              ))}
            </ul>
          )}
          {part.tables.map((table) => (
            <ReportTable key={table.title} {...table} />
          ))}
        </Panel>
      ))}

      <Panel
        title="Chronological execution log"
        note="Sanitized timestamped events. Untimed continuation links appear under Recovery evidence rather than receiving invented timestamps."
      >
        <details className="log-details" open={report.log.length <= 25}>
          <summary>{report.log.length} recorded event{report.log.length === 1 ? '' : 's'}</summary>
          <ReportTable
            title="Execution events"
            columns={['Timestamp (UTC)', 'Event', 'Subject', 'Detail']}
            rows={report.log.map(({ at, type, subject, detail }) => [at, type, subject, detail])}
          />
        </details>
      </Panel>
    </div>
  );
}
