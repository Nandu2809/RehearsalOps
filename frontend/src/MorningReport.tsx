import { useMemo } from 'react';
import { Download } from 'lucide-react';
import { Badge, Empty, Panel } from './components';
import { loadMorningReport, reportUrl } from './data/api';
import type { ReportSection } from './data/morning-report';
import { useDashboard } from './data/useDashboard';

function ReportTable({ title, columns, rows }: ReportSection['tables'][number]) {
  return <div>
    <h3 className="subsection-title">{title}</h3>
    {rows.length ? <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={title}>
      <table aria-label={title}>
        <thead><tr>{columns.map((column) => <th key={column} scope="col">{column}</th>)}</tr></thead>
        <tbody>{rows.map((row, index) => <tr key={index}>{row.map((value, column) => column === 0
          ? <th key={column} scope="row">{value ?? 'Unavailable'}</th>
          : <td key={column}>{value ?? 'Unavailable'}</td>)}</tr>)}</tbody>
      </table>
    </div> : <Empty>No records available.</Empty>}
  </div>;
}

export function MorningReportView({ shiftId }: { shiftId: string }) {
  const load = useMemo(() => (signal: AbortSignal) => loadMorningReport(shiftId, signal), [shiftId]);
  const { state, retry } = useDashboard(load);
  if (state.kind === 'loading') return <p className="empty" role="status">Loading recorded morning report…</p>;
  if (state.kind === 'empty') return <Empty>No report evidence available for this shift.</Empty>;
  if (state.kind === 'error') return <div className="banner banner-warning" role="alert">
    The report could not be loaded. <button className="btn" type="button" onClick={retry}>Retry</button>
  </div>;
  const report = state.data;
  return <div className="stack">
    {state.stale && <div className="banner banner-warning" role="status">
      Refresh failed. Showing the last loaded report. <button className="btn" type="button" onClick={retry}>Retry</button>
    </div>}
    <Panel title="Shift handover" note={`Shift ${report.shiftId} · schema v${report.version}`} action={<Badge status="neutral">Recorded evidence</Badge>}>
      <ul className="muted list-disc pl-5">{report.sources.map((source) => <li key={source}>{source}</li>)}</ul>
      <div className="export-row">
        {([['markdown', 'Markdown'], ['json', 'JSON'], ['log', 'Execution log (JSON)']] as const).map(([format, label]) =>
          <a key={format} className="btn" href={reportUrl(shiftId, format)} download><Download aria-hidden="true" size={15} /> Download {label}</a>)}
      </div>
      <p className="muted">Downloads read the latest persisted evidence and can differ from the current view while a shift is active.</p>
    </Panel>
    {report.sections.map((part) => <Panel key={part.id} title={part.title}>
      {!!part.notes.length && <ul className="list-disc pl-5 space-y-2">{part.notes.map((note, index) => <li key={index}>{note}</li>)}</ul>}
      {part.tables.map((table) => <ReportTable key={table.title} {...table} />)}
    </Panel>)}
    <Panel title="Chronological execution log" note="Sanitized events. Untimed continuation links are listed under Recovery evidence, not assigned invented timestamps.">
      <details><summary>{report.log.length} events</summary><ReportTable title="Execution events" columns={['Timestamp (UTC)', 'Event', 'Subject', 'Detail']}
        rows={report.log.map(({ at, type, subject, detail }) => [at, type, subject, detail])} /></details>
    </Panel>
  </div>;
}
