import { StrictMode, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import {
  ClipboardCheck,
  FileText,
  FlaskConical,
  Gauge,
  GitBranch,
  History,
  Menu,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import { Empty } from './components';
import { loadShifts, recordedSource } from './data/api';
import type { DashboardSnapshot } from './data/contracts';
import { demoSource } from './data/demo';
import { useDashboard } from './data/useDashboard';
import { MorningReportView } from './MorningReport';
import { DemoReports, Lab, Mission, Observatory, Quality, Recovery, Review } from './views';
import './styles.css';

const pages = [
  { id: 'mission', group: 'Shift operations', label: 'Mission Control', icon: Gauge, description: 'What happened during this shift, cycle coverage, repair status, and model budget.' },
  { id: 'agents', group: 'Shift operations', label: 'Agent Observatory', icon: GitBranch, description: 'Ten-stage Omega workflow separating deterministic steps, Omega agents, and Tirion.' },
  { id: 'lab', group: 'Shift operations', label: 'Reliability Lab', icon: FlaskConical, description: 'Before-and-after S01 and S02 behavior: attempts, accepted notifications, and timeouts.' },
  { id: 'review', group: 'Engineering review', label: 'Repair Review', icon: ClipboardCheck, description: 'Candidate diff, source SHA-256 verification, and deterministic check outcomes.' },
  { id: 'recovery', group: 'Engineering review', label: 'Recovery Explorer', icon: History, description: 'Checkpoint lineage, interruptions, continuations, and remaining work.' },
  { id: 'quality', group: 'Engineering review', label: 'Quality Center', icon: ShieldCheck, description: 'Independent SonarQube repository quality, candidate readiness, and usage accounting.' },
  { id: 'reports', group: 'Handover', label: 'Morning Report', icon: FileText, description: 'Deterministic shift handover with sanitized JSON, Markdown, and execution log exports.' },
] as const;

const navGroupLabels = ['Shift operations', 'Engineering review', 'Handover'] as const;
const navGroups = navGroupLabels.map((label) => ({
  label,
  items: pages.filter((item) => item.group === label),
}));

type Page = (typeof pages)[number]['id'];

function subscribe(onChange: () => void) {
  window.addEventListener('hashchange', onChange);
  return () => window.removeEventListener('hashchange', onChange);
}
function activePage() {
  return pages.find(({ id }) => `#${id}` === window.location.hash) ?? pages[0];
}
function scrollPageToTop() {
  window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
  document.documentElement.scrollTop = 0;
  document.body.scrollTop = 0;
}

function View({ page, data, shiftId, provenance }: {
  page: Page;
  data: DashboardSnapshot;
  shiftId?: string;
  provenance: 'recorded' | 'demo';
}) {
  switch (page) {
    case 'mission': return <Mission shift={data.shift} />;
    case 'agents': return <Observatory stages={data.stages} />;
    case 'lab': return <Lab scenarios={data.scenarios} />;
    case 'review': return <Review repairs={data.repairs} quality={data.quality} />;
    case 'recovery': return <Recovery recoveries={data.recoveries} />;
    case 'quality': return <Quality quality={data.quality} budget={data.shift.budget} />;
    case 'reports': return provenance === 'recorded' && shiftId
      ? <MorningReportView key={shiftId} shiftId={shiftId} />
      : <DemoReports reports={data.reports} />;
  }
}

function Dashboard({ demo }: { demo: boolean }) {
  const page = useSyncExternalStore(subscribe, activePage);
  const heading = useRef<HTMLHeadingElement>(null);
  const previousPage = useRef(page.id);
  const [navOpen, setNavOpen] = useState(false);

  useEffect(() => {
    if (previousPage.current === page.id) return;
    previousPage.current = page.id;
    setNavOpen(false);
    scrollPageToTop();
    heading.current?.focus({ preventScroll: true });
    const frame = requestAnimationFrame(scrollPageToTop);
    return () => cancelAnimationFrame(frame);
  }, [page.id]);

  const catalog = useDashboard(demo ? undefined : loadShifts);
  const [selection, setSelection] = useState<string>();
  const shifts = catalog.state.kind === 'ready' ? catalog.state.data : [];
  const selected = shifts.find(({ id }) => id === selection) ?? shifts[0];
  const selectedId = selected?.id;
  const source = useMemo(
    () => (demo ? demoSource : selectedId === undefined ? undefined : recordedSource(selectedId)),
    [demo, selectedId],
  );
  const { state, retry } = useDashboard(source?.load, !demo);

  return (
    <div className="shell">
      <a
        className="skip"
        href="#content"
        onClick={(event) => {
          event.preventDefault();
          document.getElementById('content')?.focus();
        }}
      >
        Skip to content
      </a>

      <aside className={`sidebar${navOpen ? ' sidebar-open' : ''}`} aria-label="Workspace navigation">
        <div className="sidebar-brand-row">
          <div className="brand">
            <span className="brand-mark" aria-hidden="true">RO</span>
            <div className="brand-copy">
              <strong>RehearsalOps</strong>
              <span>Overnight Reliability Desk</span>
            </div>
          </div>
          <button
            type="button"
            className="nav-toggle"
            aria-expanded={navOpen}
            aria-controls="primary-nav"
            aria-label={navOpen ? 'Close navigation menu' : 'Open navigation menu'}
            onClick={() => setNavOpen((open) => !open)}
          >
            {navOpen ? <X aria-hidden="true" size={18} /> : <Menu aria-hidden="true" size={18} />}
          </button>
        </div>

        <nav id="primary-nav" className="sidebar-nav" aria-label="Dashboard sections">
          {navGroups.map((group) => (
            <div key={group.label} className="nav-group">
              <p className="nav-group-label">{group.label}</p>
              {group.items.map(({ id, label, icon: Icon }) => {
                const current = page.id === id;
                return (
                  <a
                    key={id}
                    href={`#${id}`}
                    aria-current={current ? 'page' : undefined}
                    onClick={(event) => {
                      setNavOpen(false);
                      if (current) {
                        event.preventDefault();
                        scrollPageToTop();
                        heading.current?.focus({ preventScroll: true });
                      }
                    }}
                  >
                    <Icon aria-hidden="true" size={16} strokeWidth={1.85} />
                    <span>{label}</span>
                  </a>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="sidebar-footer">
          <p className="sidebar-tagline">Rehearse failure. Verify recovery. Wake up with evidence.</p>
          <span className="sidebar-readonly">Read-only workspace · localhost</span>
        </div>
      </aside>

      <main id="content" tabIndex={-1} className="main">
        {!demo && <><ContractReceipt /><AssessmentPolicy /></>}
        <header className="topbar">
          <div className="topbar-left">
            <span className="topbar-section">{page.label}</span>
            {!demo && selected && (
              <label className="shift-select-inline" htmlFor="shift-select">
                <span className="sr-only">Recorded shift</span>
                <select
                  id="shift-select"
                  value={selected.id}
                  onChange={(event) => setSelection(event.target.value)}
                >
                  {shifts.map(({ id, status }) => (
                    <option key={id} value={id}>
                      {id.slice(0, 8)}… · {status}
                    </option>
                  ))}
                </select>
                <span className="shift-count" aria-hidden="true">
                  {shifts.length} indexed
                </span>
              </label>
            )}
          </div>
          <div className="topbar-right">
            <span className={`mode-label ${demo ? 'mode-demo' : 'mode-recorded'}`}>
              {demo ? 'Demo fixtures' : 'Recorded evidence'}
            </span>
            <span className="mode-label">Read only</span>
          </div>
        </header>

        <div className="workspace">
          {demo && (
            <div className="callout-bar callout-amber mb-5" role="note">
              <strong>Demo fixtures active</strong>
              <span>Illustrative data only — not evidence from a recorded execution. Exports are disabled.</span>
            </div>
          )}

          <header className="page-head">
            <h1 ref={heading} tabIndex={-1}>{page.label}</h1>
            <p className="page-lead">{page.description}</p>
          </header>

          {!demo && (
            <>
              {catalog.state.kind === 'loading' && (
                <p role="status" className="empty-state mb-5">Loading recorded shifts…</p>
              )}
              {catalog.state.kind === 'error' && (
                <div className="empty-state state-row mb-5" role="alert">
                  <span>Recorded shifts could not be loaded from the read-only API. Demo fixtures are never substituted.</span>
                  <button className="btn" type="button" onClick={catalog.retry}>
                    <RefreshCw aria-hidden="true" size={14} /> Retry
                  </button>
                </div>
              )}
              {catalog.state.kind === 'ready' && catalog.state.stale && (
                <div className="callout-bar callout-amber mb-5" role="status">
                  <span>Shift list refresh failed. Showing the last loaded list.</span>
                  <button className="btn btn-sm" type="button" onClick={catalog.retry}>
                    <RefreshCw aria-hidden="true" size={14} /> Retry
                  </button>
                </div>
              )}
              {catalog.state.kind === 'ready' && !shifts.length && (
                <Empty>No recorded shifts are available in this workspace.</Empty>
              )}
            </>
          )}

          {source && (
            <>
              {state.kind === 'loading' && (
                <p role="status" className="empty-state">Loading shift evidence…</p>
              )}
              {state.kind === 'empty' && (
                <Empty>No snapshot evidence is available for this shift.</Empty>
              )}
              {state.kind === 'error' && (
                <div className="empty-state state-row" role="alert">
                  <span>Snapshot evidence could not be loaded. Demo fixtures are never substituted automatically.</span>
                  <button className="btn" type="button" onClick={retry}>
                    <RefreshCw aria-hidden="true" size={14} /> Retry
                  </button>
                </div>
              )}
              {state.kind === 'ready' && (
                <>
                  {state.stale && (
                    <div className="callout-bar callout-amber mb-5" role="status">
                      <span>Snapshot refresh failed. Showing the last loaded snapshot for this shift.</span>
                      <button className="btn btn-sm" type="button" onClick={retry}>
                        <RefreshCw aria-hidden="true" size={14} /> Retry
                      </button>
                    </div>
                  )}
                  <View
                    page={page.id}
                    data={state.data}
                    shiftId={selected?.id ?? state.data.shift.id}
                    provenance={source.provenance}
                  />
                </>
              )}
            </>
          )}
        </div>
      </main>
    </div>
  );
}

const demo = new URLSearchParams(window.location.search).get('demo') === '1';
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Dashboard demo={demo} />
  </StrictMode>,
);
import { ContractReceipt } from './ContractReceipt';
import { AssessmentPolicy } from './AssessmentPolicy';
