import { StrictMode, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import { Activity, ClipboardCheck, FileText, FlaskConical, Gauge, GitBranch, History, MoonStar, RefreshCw, ShieldCheck } from 'lucide-react';
import { Empty } from './components';
import { loadShifts, recordedSource, reportUrl } from './data/api';
import type { DashboardSnapshot } from './data/contracts';
import { demoSource } from './data/demo';
import { useDashboard } from './data/useDashboard';
import { Lab, Mission, Observatory, Quality, Recovery, Reports, Review } from './views';
import './styles.css';

const pages = [
  { id: 'mission', label: 'Mission Control', short: 'Mission', icon: Gauge, description: 'Track overnight execution, cycle outcomes, repair verification, and observed model budget.' },
  { id: 'agents', label: 'Agent Observatory', short: 'Agents', icon: GitBranch, description: 'Trace Omega diagnosis, Tirion proposal, deterministic verification, and advisory review.' },
  { id: 'lab', label: 'Reliability Lab', short: 'Lab', icon: FlaskConical, description: 'Compare baseline and candidate delivery outcomes, acceptance counts, and timeout behavior.' },
  { id: 'review', label: 'Repair Review', short: 'Review', icon: ClipboardCheck, description: 'Inspect recorded diffs, integrity hashes, verification checks, and human review status.' },
  { id: 'recovery', label: 'Recovery Explorer', short: 'Recovery', icon: History, description: 'Distinguish normal checkpoint persistence from interrupted and resumed execution.' },
  { id: 'quality', label: 'Quality Center', short: 'Quality', icon: ShieldCheck, description: 'Inspect recorded SonarQube evidence, regression checks, and observed model usage.' },
  { id: 'reports', label: 'Evidence Reports', short: 'Reports', icon: FileText, description: 'Review shift summaries, verification records, and recorded evidence exports.' },
] as const;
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

function View({ page, data, exportUrl, shiftId, provenance }: {
  page: Page;
  data: DashboardSnapshot;
  exportUrl?: string;
  shiftId?: string;
  provenance: 'recorded' | 'demo';
}) {
  switch (page) {
    case 'mission': return <Mission shift={data.shift} />;
    case 'agents': return <Observatory stages={data.stages} />;
    case 'lab': return <Lab scenarios={data.scenarios} />;
    case 'review': return <Review repairs={data.repairs} />;
    case 'recovery': return <Recovery recoveries={data.recoveries} />;
    case 'quality': return <Quality quality={data.quality} budget={data.shift.budget} />;
    case 'reports': return <Reports reports={data.reports} exportUrl={exportUrl} shiftId={shiftId} provenance={provenance} />;
  }
}

function Dashboard({ demo }: { demo: boolean }) {
  const page = useSyncExternalStore(subscribe, activePage);
  const heading = useRef<HTMLHeadingElement>(null);
  const previousPage = useRef(page.id);

  useEffect(() => {
    if (previousPage.current === page.id) return;
    previousPage.current = page.id;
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

      <aside className="sidebar" aria-label="Primary sidebar">
        <div className="brand">
          <div className="brand-icon" aria-hidden="true">
            <Activity size={20} />
          </div>
          <div className="brand-copy">
            <strong>RehearsalOps</strong>
            <p>Reliability command center</p>
          </div>
        </div>

        <nav aria-label="Dashboard">
          <p className="eyebrow nav-label">OPERATIONS</p>
          {pages.map(({ id, label, icon: Icon }) => {
            const current = page.id === id;
            return (
              <a
                key={id}
                href={`#${id}`}
                aria-current={current ? 'page' : undefined}
                onClick={(event) => {
                  if (current) {
                    event.preventDefault();
                    scrollPageToTop();
                    heading.current?.focus({ preventScroll: true });
                  }
                }}
              >
                <Icon aria-hidden="true" size={17} />
                <span>{label}</span>
              </a>
            );
          })}
        </nav>

        <div className="sidebar-footer">
          <MoonStar aria-hidden="true" size={15} />
          <span>Overnight operations · Read-only</span>
        </div>
      </aside>

      <main id="content" tabIndex={-1} className="main">
        <header className="topline">
          <div className="topline-crumb">
            <span className="eyebrow">REHEARSALOPS</span>
            <span className="topline-sep" aria-hidden="true">/</span>
            <span className="topline-page">{page.label}</span>
          </div>
          <div className="topline-badges">
            <span className={`mode ${demo ? 'mode-demo' : 'mode-recorded'}`}>
              {demo ? 'DEMO FIXTURES' : 'RECORDED EVIDENCE'}
            </span>
            <span className="mode">READ ONLY</span>
          </div>
        </header>

        <div className="content">
          {demo && (
            <div className="banner banner-warning mb-5" role="note">
              <strong>DEMO DATA</strong>
              <span>Illustrative fixtures only. Not evidence from an actual recorded execution.</span>
            </div>
          )}

          <div className="page-heading">
            <h1 ref={heading} tabIndex={-1}>{page.label}</h1>
            <p className="muted page-description">{page.description}</p>
          </div>

          {!demo && (
            <div className="stack mb-6">
              {catalog.state.kind === 'loading' && (
                <p role="status" className="empty">Loading recorded shifts…</p>
              )}
              {catalog.state.kind === 'error' && (
                <div className="empty state-box" role="alert">
                  <p>The recorded shifts could not be loaded from the read-only API.</p>
                  <button className="btn" type="button" onClick={catalog.retry}>
                    <RefreshCw aria-hidden="true" size={14} /> Retry
                  </button>
                </div>
              )}
              {catalog.state.kind === 'ready' && catalog.state.stale && (
                <div className="banner banner-warning" role="status">
                  <span>The shift list could not be refreshed. Showing the last loaded list.</span>
                  <button className="btn btn-sm" type="button" onClick={catalog.retry}>
                    <RefreshCw aria-hidden="true" size={14} /> Retry
                  </button>
                </div>
              )}
              {catalog.state.kind === 'ready' && !shifts.length && (
                <Empty>No recorded shifts are available.</Empty>
              )}
              {selected && (
                <div className="shift-bar">
                  <label className="shift-selector" htmlFor="shift-select">
                    <span className="eyebrow">RECORDED SHIFT</span>
                    <select
                      id="shift-select"
                      value={selected.id}
                      onChange={(event) => setSelection(event.target.value)}
                    >
                      {shifts.map(({ id, status }) => (
                        <option key={id} value={id}>{id} · {status}</option>
                      ))}
                    </select>
                  </label>
                  <span className="muted shift-count">
                    {shifts.length} {shifts.length === 1 ? 'shift' : 'shifts'} indexed
                  </span>
                </div>
              )}
            </div>
          )}

          {source && (
            <>
              {state.kind === 'loading' && (
                <p role="status" className="empty">Loading dashboard snapshot…</p>
              )}
              {state.kind === 'empty' && (
                <Empty>No dashboard snapshot is available.</Empty>
              )}
              {state.kind === 'error' && (
                <div className="empty state-box" role="alert">
                  <p>The dashboard snapshot could not be loaded. Demo fixtures are never substituted automatically.</p>
                  <button className="btn" type="button" onClick={retry}>
                    <RefreshCw aria-hidden="true" size={14} /> Retry
                  </button>
                </div>
              )}
              {state.kind === 'ready' && (
                <>
                  {state.stale && (
                    <div className="banner banner-warning mb-5" role="status">
                      <span>The snapshot could not be refreshed. Showing the last loaded snapshot for this shift.</span>
                      <button className="btn btn-sm" type="button" onClick={retry}>
                        <RefreshCw aria-hidden="true" size={14} /> Retry
                      </button>
                    </div>
                  )}
                  <View
                    page={page.id}
                    data={state.data}
                    exportUrl={selected && reportUrl(selected.id)}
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
