# RehearsalOps

> **Rehearse failure. Verify recovery. Wake up with evidence.**

RehearsalOps is an open-source overnight autonomous reliability rehearsal system for background software jobs. Built for the **WeMakeDevs Night Shift** hackathon with **Sonar** (Tirion and SonarQube Cloud) and **Future AGI** (Omega), it reproduces known failure modes, coordinates bounded repair proposals, independently verifies candidate behavior, and produces a deterministic Morning Report handover.

> **Current scope:** RehearsalOps currently targets a synthetic notification delivery fixture and known idempotency defects (`S01` and `S02`). It does not claim general-purpose production code repair, automatic deployment, or autonomous merging.

---

## Why RehearsalOps exists

Background jobs often fail silently under retries, duplicate delivery, acknowledgement timeouts, and process interruptions. Generic AI coding agents can propose fixes, but an AI-generated explanation is not proof of correctness.

RehearsalOps separates **advisory AI work** from **deterministic behavioral verification**:

- **Omega** orchestrates the durable 10-stage workflow, advisory diagnosis, advisory review, checkpoints, and crash recovery.
- **Tirion** acts as the controlled repair worker, producing schema-validated, bounded repair proposals under strict tool, sandbox, output, and request-budget limits.
- **Deterministic engines** execute the defective baseline, apply the allowlisted change to an isolated copy, verify source SHA-256 hashes, and replay `S01`/`S02` plus regression checks with zero model calls.
- **SonarQube Cloud** independently evaluates repository-level quality and coverage on `main`.
- **Morning Report** produces a sanitized, deterministic handover in JSON, Markdown, and execution log formats without extra LLM requests.

---

## Architecture

```mermaid
flowchart LR
  Scheduler["Night Shift Scheduler\n(6h / 15m / 24 cycles)"] --> Engine["Deterministic Rehearsal\n(S01 & S02 Baseline)"]
  Engine -->|"Known failure"| Omega["Omega Durable Workflow\n(SQLite Checkpointer + Journal)"]
  Omega --> Diag["Omega Diagnosis\n(Advisory · Ollama qwen3:1.7b)"]
  Diag --> Tirion["Tirion Repair Worker\n(Headless · Structured Schema)"]
  Tirion --> Validate["Validate Proposal\n& Source SHA-256"]
  Validate --> Apply["Isolated Candidate Copy\n(Original Untouched)"]
  Apply --> Verify["Independent Deterministic\nVerification & Regressions"]
  Verify --> Review["Omega Advisory Review\n(Human Review Required)"]
  Review --> Report["Morning Report & Exports\n(JSON · Markdown · Log)"]
  API["Read-Only Evidence API\n(localhost:4318)"] --> UI["Overnight Reliability Desk\n(React + Vite)"]
  Sonar["SonarQube Cloud\n(Repository main CI)"] -.->|"Read-only collector"| API
```

### Component responsibilities

| Stage / Component | Responsibility | Nature |
| --- | --- | --- |
| `input`, `validate`, `baseline` | Validate job input and run synthetic `S01`/`S02` baselines | Deterministic |
| `diagnosis` | Analyze reproduced failure mode | AI advisory (Omega + local Ollama `qwen3:1.7b`) |
| `propose` | Generate structured idempotency repair proposal | Controlled AI worker (Tirion headless CLI) |
| `validate-proposal`, `apply` | Revalidate proposal, source hash, and write isolated copy | Deterministic |
| `verify` | Replay `S01`/`S02` and five regression checks on staged candidate | Deterministic (no model call) |
| `review` | Summarize verification evidence (never deploys/merges) | AI advisory (Omega) |
| `report` | Persist outcome metadata and generate handover exports | Deterministic |

---

## Reliability rehearsal scenarios

| Scenario | Description | Attempts | Expected Accepted | Defective Baseline Accepted | Timeouts |
| --- | --- | :---: | :---: | :---: | :---: |
| **S01** | Duplicate delivery | 2 | 1 | 2 | 0 |
| **S02** | Acknowledgement timeout after acceptance | 2 | 1 | 2 | 1 |

The known repair applies a stable idempotency key in an isolated candidate copy of the synthetic notification worker. The original intentionally defective fixture remains untouched on disk.

Independent verification checks:
- Both `S01` and `S02` achieve **2 attempts**, **1 accepted notification**, expected timeout count (**0** on `S01`, **1** on `S02`), and zero invariant violations.
- Five regression checks: different notifications, repeated delivery, conflicting idempotency key, timeout behavior, and invalid jobs rejected at the Zod schema boundary.

---

## Prerequisites

- **Node.js 24** (matches CI; required for `node:sqlite` and subprocess verification)
- **Git**
- For **offline tests, CI, and dashboard UI**: no Ollama, Tirion, Docker, or cloud tokens required.
- For **live Omega workflows / night shifts**: local [Ollama](https://ollama.com/) with `qwen3:1.7b` installed.
- For **live Tirion repair proposals**: trusted local Tirion CLI configured for `--output-schema`, passed via `REHEARSALOPS_TIRION_EXECUTABLE`.

---

## Setup & verification

```powershell
# Install root dependencies (locked)
npm.cmd ci

# Install frontend dependencies (locked)
npm.cmd --prefix frontend ci

# Backend typecheck, tests, and CI coverage
npm.cmd run typecheck
npm.cmd test
npm.cmd run test:coverage:ci

# Frontend typecheck and production build
npm.cmd --prefix frontend run typecheck
npm.cmd --prefix frontend run build
```

---

## Running RehearsalOps

### 1. Offline night shift (no models or credentials)

Runs real deterministic baselines in a 2-second window (500 ms intervals) with zero repair/model budget:

```powershell
npm.cmd run nightshift -- start --offline
npm.cmd run nightshift -- inspect <shift-id>
```

### 2. Live autonomous night shift

Default policy: **6 hours**, **15-minute interval**, **24 planned cycles**, **1 repair attempt**, **4 model requests**.

```powershell
$env:REHEARSALOPS_TIRION_EXECUTABLE = (Get-Command tirion -CommandType Application).Source
npm.cmd run nightshift -- start
npm.cmd run nightshift -- inspect <shift-id>
npm.cmd run nightshift -- resume <shift-id>
```

Override defaults on `start` only with `--duration-ms`, `--interval-ms`, `--max-repair-attempts`, and `--max-model-requests`. Missed intervals are skipped rather than replayed. Ctrl+C / SIGTERM pauses an idle shift while preserving its original deadline.

### 3. Single durable Omega–Tirion repair

```powershell
$env:REHEARSALOPS_TIRION_EXECUTABLE = (Get-Command tirion -CommandType Application).Source
npm.cmd run omega:repair -- start
npm.cmd run omega:repair -- inspect <id>
npm.cmd run omega:repair -- resume <id>
```

### 4. Standalone repair commands

```powershell
npm.cmd run tirion:smoke                 # Synthetic marker smoke test
npm.cmd run repair:propose               # Structured proposal (saved to runtime/repair-proposals/)
npm.cmd run repair:apply -- <proposal>   # Isolated copy + diff + manifest (no model call)
npm.cmd run repair:verify -- <candidate> # Independent S01/S02 + 5 regressions (no model call)
```

### 5. Pull-the-plug crash recovery reproduction

With local Ollama running `qwen3:1.7b`:

```powershell
$demo = Join-Path (New-Item -ItemType Directory -Force runtime).FullName ([guid]::NewGuid().ToString())
New-Item -ItemType Directory $demo | Out-Null
$stdout = Join-Path $demo 'start.stdout.log'
$stderr = Join-Path $demo 'start.stderr.log'
$p = Start-Process node -ArgumentList '--import','tsx','src/orchestrator/workflow-cli.ts','start','S01','--hold-before-verification' -PassThru -RedirectStandardOutput $stdout -RedirectStandardError $stderr
$deadline = (Get-Date).AddMinutes(3)
do {
    Start-Sleep -Milliseconds 250
    $p.Refresh()
    $log = Get-Content $stderr -Raw
    if ($p.HasExited -or (Get-Date) -gt $deadline) { throw "Recovery hold not reached. See $stderr" }
} until ($log -match 'Recovery hold:')
$id = [regex]::Match($log, '(?m)^checkpointId=([0-9a-f-]+)').Groups[1].Value
npm.cmd run omega:workflow -- inspect $id
Stop-Process -Id $p.Id -Force
$p.WaitForExit()
npm.cmd run omega:workflow -- resume $id
npm.cmd run omega:workflow -- inspect $id
```

The resumed run preserves the original `runId`, records `resumedExecutionId`, skips already-checkpointed nodes, and finishes with baseline `FAIL`, reference `PASS`, and `repairPerformed: false`. Recovery applies to process interruption on a local filesystem — not power loss or disk failure.

---

## Dashboard: Overnight Reliability Desk

The frontend is a read-only React + Vite engineering workstation backed by the localhost-only evidence API (`127.0.0.1:4318`):

```powershell
# Terminal 1: read-only evidence API
$env:DASHBOARD_EVIDENCE_WORKSPACE = "C:\Users\NANDU\Projects\RehearsalOps"
npm.cmd run dashboard:api

# Terminal 2: frontend dev server (proxies /api -> 127.0.0.1:4318)
npm.cmd --prefix frontend run dev
```

Sections:
- **Mission Control** — Shift overview, scheduled/completed/missed slots, separated baseline vs candidate strip, model budget, and persisted event timeline.
- **Agent Observatory** — Interactive 10-stage workflow trace distinguishing deterministic steps, Omega diagnosis, Tirion proposal, isolated application, deterministic verification, advisory review, and reporting.
- **Reliability Lab** — `S01` and `S02` paired comparison charts, accepted-notification reduction, timeout preservation, and invariant violations.
- **Repair Review** — Unified diff with line numbers, source SHA-256 copy controls, deterministic verification checks, candidate quality status, and explicit *"not merged or deployed"* notice.
- **Recovery Explorer** — Execution lineage distinguishing normal checkpoint persistence from recorded continuations.
- **Quality Center** — Independent repository SonarQube gate/coverage (`quality.repositoryReadiness`), candidate readiness (`blocked` without isolated candidate analysis), regression checks, and model cost estimates.
- **Morning Report** — Deterministic engineering handover with print layout and read-only downloads:
  - `GET /api/shifts/<id>/report` (v2 JSON handover)
  - `GET /api/shifts/<id>/report-markdown` (Markdown handover)
  - `GET /api/shifts/<id>/report-log` (v2 JSON chronological execution log)

Explicit demo fixtures are available only via `?demo=1`. The dashboard never falls back from a failed API request to demo data, and demo fixtures cannot be exported.

*Screenshots:* Add genuine screenshots captured from the running dashboard against recorded evidence before final submission. Do not substitute demo fixtures as completed live execution.

---

## SonarQube Cloud quality gate & evidence collector

- **Project:** [`Nandu2809_RehearsalOps`](https://sonarcloud.io/project/overview?id=Nandu2809_RehearsalOps) (`organization: nandu2809`)
- **CI workflow:** [`.github/workflows/quality.yml`](.github/workflows/quality.yml) runs `npm ci`, `npm run typecheck`, `npm run test:coverage:ci` (V8 LCOV over `src/**/*.ts`), and waits for the SonarQube Cloud quality gate on `main`, plus a separate `frontend` job running `npm ci`, `typecheck`, and `build`.
- **Coverage scope note:** Backend `src/**/*.ts` is measured by `coverage/lcov.info`. Frontend source under `frontend/src/` is typechecked and built in CI and is not yet included in the backend LCOV report.

To collect sanitized read-only quality evidence for the dashboard (requires `SONAR_TOKEN` injected securely into the shell process — never committed or passed to the dashboard server):

```powershell
$env:DASHBOARD_QUALITY_COMMIT = '<full 40-char main commit SHA>'
npm.cmd run quality:collect
Remove-Item Env:SONAR_TOKEN -ErrorAction SilentlyContinue
```

Missing, malformed, stale (>24h), mismatched-commit, or non-passing records block repository readiness. Candidate-level SonarQube quality remains **blocked** until an isolated candidate-bound analysis exists; passing synthetic replays never substitute for SonarQube.

---

## Security & human review boundaries

- Read-only dashboard API binds strictly to `127.0.0.1:4318`, enforces `GET`-only, rejects cross-site origins, rejects symlinks/junctions, and sanitizes errors.
- Tirion runs headless with restricted permissions, required sandbox, no subagents, no automatic memory saving, request/output/timeout limits, and strict Zod output validation.
- Model output never writes directly to original source files, never runs arbitrary shell commands, never commits/pushes, and never deploys.
- Runtime state (`runtime/`, SQLite databases, journals, proposals, candidates, coverage, `dist/`, `node_modules/`, `.env`) is Git-ignored and excluded from commits.

---

## Current limitations

- Repairs are scoped exclusively to the synthetic notification delivery fixture and known idempotency defects.
- **Six-hour continuous shift evidence:** As of December 22, 2026, two live 360-minute runs exist in local runtime storage but ended before completion (60 min / 5 cycles and 1.23 min / 1 cycle, both with expired deadlines). A qualifying continuous six-hour unattended run must still be completed and exported before submission.
- **Candidate-level SonarQube analysis** is not configured; only repository `main` is scanned in CI.
- **Frontend automated unit/browser test coverage** is not yet integrated into the backend V8 LCOV report.
- **Crash recovery** covers local process interruption, not physical power loss or disk failure.
- Costs shown are recorded Tirion estimates only (local Omega calls are excluded; not a provider bill).

---

## Development tools disclosure

- **Tirion** — primary coding agent inside the RehearsalOps repair workflow and development sessions.
- **Antigravity** — engineering audit, dashboard redesign, validation, and documentation assistance.
- **Local Ollama (`qwen3:1.7b`)** — local model backing Omega diagnosis and advisory review agents.
- **SonarQube Cloud** — CI quality gate and coverage verification.

---

## License

Licensed under the [MIT License](LICENSE). Built by **Madugundu Nanda Kishore** for the **WeMakeDevs Night Shift** hackathon.
