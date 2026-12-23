# RehearsalOps dashboard — Step 3.1

The dashboard defaults to recorded evidence. `?demo=1` explicitly selects the labeled fixture mode; an API error never switches modes. The shift catalog and selected shift poll again 15 seconds after each response. A failed refresh preserves the last successful response for that selection and labels it stale. Evidence Reports downloads a versioned JSON projection of the selected shift, not the raw source database.

## Launch after dependency work is authorized

Run these from the dashboard worktree, not the original evidence checkout. Use Node 24 and PowerShell (`npm.cmd` also works when the PowerShell npm wrapper is blocked):

```powershell
npm.cmd ci
npm.cmd --prefix frontend install
```

Terminal 1, dashboard worktree root:

```powershell
# Optional: leave unset to read runtime/ in this dashboard worktree.
$env:DASHBOARD_EVIDENCE_WORKSPACE = 'C:\absolute\path\to\trusted-evidence-workspace'
# Optional: use the expected full lowercase SHA of the repository revision being inspected.
$env:DASHBOARD_QUALITY_COMMIT = '<40 lowercase hexadecimal characters>'
npm.cmd run dashboard:api
```

Terminal 2, dashboard worktree root:

```powershell
npm.cmd --prefix frontend run dev -- --port 5173 --strictPort
```

Open `http://localhost:5173/` for recorded evidence or `http://localhost:5173/?demo=1` for the fixtures. Vite proxies relative `/api` requests to `127.0.0.1:4318`. Do not publish either server or override its local bind. These launch commands do not start a scheduler or call a model.

## Read-only API

| GET path | Response |
| --- | --- |
| `/api/health` | Process readiness (`status`, `readOnly`); not an evidence inventory. |
| `/api/shifts` | `{ shifts: [...] }`, newest first, with IDs, persisted status, mode, and epoch-millisecond start times. |
| `/api/shifts/:id` | Dashboard snapshot aggregated from persisted shift and associated repair evidence. |
| `/api/repairs/:id` | Repair workflow status, stage and verification projection. The ID is the scheduler reservation/thread ID. |
| `/api/repairs/:id/checkpoints` | Original execution ID, committed checkpoint history/frontiers, and recorded continuation IDs. |
| `/api/repairs/:id/candidate` | Validated candidate summary, source digests and plain-text diff if the application stage was checkpointed. |
| `/api/workflows/:id/checkpoints` | Checkpoint and continuation history for standalone Omega rehearsal workflows; not attributed to a shift. |
| `/api/quality` | `recorded`, `stale`, or `unavailable`; gate and coverage only on a commit match. |
| `/api/shifts/:id/report` | Version 1 JSON attachment with recorded provenance, the snapshot, cycles, associated repair evidence, and recorded cost fields in USD micros. |

Errors are JSON `{ error: string }`: 400 invalid identifier/path, 403 nonlocal request, 404 missing evidence or route, 405 method rejected, 413 size limit, 422 unsafe or invalid evidence, 503 transient SQLite contention/sidecar state, or 500 unexpected read failure. IDs are lowercase UUIDs. Errors never echo file paths, SQL, raw provider payloads, or exception details. No mutation routes or CORS access are provided.

## Evidence and integrity

- SQLite stores are opened directly read-only; the dashboard does not use the Omega writer adapter or acquire scheduler writer locks. Active WAL stores need existing safe WAL and SHM files; SQLite can coordinate through that existing shared-memory index. Closed WAL files are read without creating sidecars, with a writer-race check. Shift and workflow databases are independent snapshots, not one cross-store transaction.
- Use only a trusted local workspace with no untrusted concurrent filesystem writers. Paths beneath its canonical root reject symlinks, junctions, unexpected file types, and hard-linked files. Candidate review requires the original fixture source from that same workspace, the saved proposal, and the candidate manifest/source/diff to still agree. Incompatible or malformed evidence fails closed. Raw model/provider output and tool journals are not returned.
- The dashboard compares the recorded verification replay pair when present; otherwise it shows the latest cycle's baseline with no candidate result. Paused or running means **persisted status**, not a process heartbeat. Costs are recorded Tirion estimates, not billed totals and not Omega cost. During unresolved repairs, complete request and cost totals may be unavailable. The observatory shows the latest linked repair path; earlier checkpoints remain in the report.
- For local SonarQube evidence, an authorized collector must supply `runtime/dashboard-quality.json`: `{ "version": 1, "source": "sonarqube", "projectKey": "Nandu2809_RehearsalOps", "commitSha": "...", "analyzedAt": "...UTC ISO timestamp...", "gate": "OK or ERROR", "coveragePercent": null }`. A missing file or expected SHA shows unavailable; a mismatch shows stale and suppresses metrics. This app makes no SonarQube network call and does not use `SONAR_TOKEN`. The collector and independent verification of the recorded artifact are not part of this milestone.

## Remaining validation

```powershell
npm.cmd run typecheck
npm.cmd test -- tests/unit/dashboard-api.test.ts
npm.cmd --prefix frontend run typecheck
npm.cmd --prefix frontend run build
```

Smoke-test all pages and JSON download against a vetted recorded workspace, including concurrent reads, no evidence, stale refresh, retry and explicit fixture mode. The Omega storage reader targets the pinned 1.8.0 layout; revalidate on package upgrades. This is a trusted localhost development API, not a multi-user or production service.
