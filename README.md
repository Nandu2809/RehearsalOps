RehearsalOps is an open-source overnight AI agent system for rehearsing and verifying background job reliability. It uses Tirion for development and Omega for agent orchestration. The project is currently under development.

## Step 2.13: night shifts

Use Node.js 24 as in CI. For live repairs, start local Ollama with `qwen3:1.7b` available and set `REHEARSALOPS_TIRION_EXECUTABLE` to the trusted installed binary. No Docker is required. Do not run other heavy jobs on the same laptop during a shift.

```powershell
npm.cmd run nightshift -- start
npm.cmd run nightshift -- inspect <shift-id>
npm.cmd run nightshift -- resume <shift-id>
npm.cmd run nightshift -- start --offline
```

Live defaults are **six hours**, a **15-minute interval**, **one repair attempt**, and **four model requests**. Override them with `--duration-ms`, `--interval-ms`, `--max-repair-attempts`, and `--max-model-requests` on `start` only. Durations and intervals are integer milliseconds (at least 100 ms, at most six hours); the interval must fit within the shift with no more than 720 planned cycles. Attempts are limited to 0–10 and model requests to 0–40. `--offline` defaults to a real two-second window at 500 ms intervals, requires both budgets to be zero, and does not launch Ollama or Tirion. It runs real deterministic baselines without creating a candidate.

Each cycle runs S01/S02. Only the known synthetic idempotency failure is eligible for repair, once per shift per failure fingerprint. Each dispatched repair reserves its full budget of four (two local Omega agent calls and Tirion's existing two-request cap). Reservations are never credited back after failure or restart. A completed repair records observed request and cost data where available; a reservation is an upper bound, not proof of usage. Subsequent cycles independently recheck the verified candidate and leave it awaiting human review. No merges or deployment are performed.

`start` prints the shift ID to stderr after committing its initial state. Inspect reads `runtime/night-shifts/<shift-id>/shift.sqlite`; times are epoch milliseconds, and gaps in cycle slots indicate missed intervals. A separate SQLite writer lock prevents simultaneous night shifts in the same workspace and releases on process exit. The scheduler skips missed intervals rather than replaying them. A workflow gets only the remaining shift time (and still has its own five-minute cap). An already-dispatched local verification may finish slightly after the deadline; the recorded finish time reflects that. Ctrl+C or SIGTERM requests shutdown and leaves an idle shift paused; resume keeps its original deadline. If a repair was interrupted, the scheduler first inspects the original Omega run and delegates any continuation to Omega's checkpoint and replay guards. Missing or ambiguous recovery evidence is recorded as `needs-inspection`; inspect the shift and then `npm.cmd run omega:repair -- inspect <repair-run-id>` rather than launching a replacement. Shift state omits raw provider logs and credentials.

## Step 2.10: durable rehearsal workflows

Use Node.js 22.18+ and a local Ollama server with `qwen3:1.7b` installed. The workflow uses a 4096-token context, one concurrent node, and advisory-only agents (`repairPerformed: false`).

```powershell
npm.cmd run omega:workflow -- S01
npm.cmd run omega:workflow -- start S02
npm.cmd run omega:workflow -- inspect <checkpoint-id>
npm.cmd run omega:workflow -- resume <checkpoint-id>
```

`start` (also the original `S01`/`S02` shorthand) prints a checkpoint ID to stderr before starting and a JSON report to stdout on success. Resume uses the saved scenario, not a new argument. The checkpoint ID locates the local folder and is distinct from Omega's original `runId`. The resumed report preserves `runId` and shows `resumedExecutionId`; `inspect` shows the checkpoint history and Omega continuation records. Omega represents an interrupted in-progress record as `failed` with an internal running marker; terminal failures without that marker are not automatically retried.

Omega's synchronous checkpointer writes each superstep to `runtime/omega-workflows/<checkpoint-id>/runs.sqlite`. Its durable tool journal is `tool-journal.json` in that directory. `execution-lock.sqlite` is a separate SQLite writer lock held throughout a start or resume, released by the OS on process death. Do not delete or replace these files while a process is running. Runtime evidence is local and ignored by Git; do not copy it into tracked files. The non-CLI, unsaved workflow function uses `runtime/omega-workflows/ad-hoc-tool-journal.json` but does not keep resumable workflow checkpoints.

### Reproduce a real process interruption (PowerShell)

With local Ollama already running and the model available (`ollama list`), run from the project root:

```powershell
Set-Location C:\Users\NANDU\Projects\RehearsalOps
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

The hold occurs before verification begins work and after the reference checkpoint is committed. The final report should have baseline `FAIL`, reference `PASS`, and `repairPerformed: false`. Repeat with `S02` if desired. The automated crash tests use a deterministic **mock provider**, not Ollama.

**Replay and limits.** A node committed in a checkpoint is not executed again. A crash after a node starts but before its superstep snapshot commits can repeat uncheckpointed work, including a model request. Omega can reuse a committed tool-journal result for the same slot; an uncertain non-idempotent call can be refused rather than repeated. This is process-crash recovery on a local filesystem, not a guarantee against power loss, disk damage, or exactly-once external effects. A crash before the first checkpoint is not resumable. If the final node was checkpointed but Omega had not yet finalized the run, resume refuses to fall back to an earlier checkpoint and replay it. No graph-compatibility checks are bypassed.

## Step 2.11.3: controlled Tirion adapter

The adapter in `src/integrations/tirion/` runs a single synthetic prompt through an installed Tirion CLI. It takes an absolute executable path and working directory from trusted host configuration; neither comes from the prompt or model output. It returns a validated, untrusted answer separately from an allowlisted execution receipt. It is not wired into the Omega rehearsal graph and does not edit code.

Run the live smoke test from a regular PowerShell terminal with Tirion 0.5.0.983 already configured and authenticated:

```powershell
$env:REHEARSALOPS_TIRION_EXECUTABLE = (Get-Command tirion -CommandType Application).Source
npm.cmd run tirion:smoke
```

Verify that the resolved executable is your trusted local installation before running it. The smoke uses only a synthetic marker prompt and the existing configured model route; it may consume provider usage and requires Tirion to write to its normal local session store. It prints the marker and sanitized evidence, not raw stdout, stderr, environment, or arbitrary model text. The adapter permits no tools, subagents, automatic memory saving, or approval bypass; it uses a 90-second CLI timeout and a 95-second parent deadline, captures at most 64 KiB per output stream, and does not retry. Missing accounting data is not treated as zero cost. Do not send secrets or private data through this adapter.

## Step 2.11.4: structured repair proposal

```powershell
$env:REHEARSALOPS_TIRION_EXECUTABLE = (Get-Command tirion -CommandType Application).Source
npm.cmd run repair:propose
```

Use a trusted installed Tirion and an already configured model route supporting `--output-schema`. The CLI sends only the synthetic defective declaration, service contract, and real S01/S02 defective-worker rehearsal results. It requires Tirion's native structured result, disables schema retries, and independently validates the proposal against a closed vocabulary of idempotency changes and checks. The proposal is bound to the SHA-256 of the worker file, and the file is checked again before acceptance. The corrected declaration is not sent.

Accepted proposals and sanitized execution receipts are saved to `runtime/repair-proposals/` (Git-ignored). Expected improvements and suggested checks are not verified outcomes: no changes are applied or executed and `repairPerformed` stays `false`.

## Step 2.11.5: apply a saved proposal to a separate candidate

```powershell
npm.cmd run repair:apply -- <proposal-id>
```

This command makes no model request. It revalidates the saved proposal and source hash, then makes one deterministic edit to a copy of the worker. The candidate source, unified diff, and manifest are written to `runtime/repair-candidates/<proposal-id>/`. The original is not edited. Existing candidate directories are never overwritten, including partial directories from an interrupted write. A manifest marks a completed application, not a verified repair: `candidateApplied` is `true` and `repairVerified` is `false`. The candidate preserves the original imports for review and is not run from the artifact directory.

## Step 2.11.6: independently verify a candidate

```powershell
npm.cmd run repair:verify -- <candidate-id>
```

On Node.js 24, the verifier checks the saved proposal, manifest, both source hashes, exact source transformation, and unified diff before staging the fixture and trusted support modules in a temporary runtime directory. It runs both S01/S02 rehearsals and five regression checks without a model call. The invalid-job check exercises the existing Zod input boundary, not worker-side validation. Each completed run writes a separate `verification-*.json` report next to the candidate; the original application manifest is unchanged. A PASS verifies only the synthetic fixture candidate, not a deployed repair.

## Step 2.11.7: durable Omega–Tirion repair

From PowerShell, with local Ollama running `qwen3:1.7b` and a trusted Tirion installation already configured for structured output:

```powershell
$env:REHEARSALOPS_TIRION_EXECUTABLE = (Get-Command tirion -CommandType Application).Source; npm.cmd run omega:repair -- start
```

The CLI prints a storage ID before running. Use `npm.cmd run omega:repair -- inspect <id>` to inspect checkpoint history or `npm.cmd run omega:repair -- resume <id>` to continue an interrupted run. The native Omega SQLite checkpointer, execution lock, and durable tool journal are stored in `runtime/omega-repairs/<id>/`. Proposal and candidate files retain their existing locations. Completed work is not dispatched again. A reservation without a matching completed checkpoint blocks replay of the affected model or artifact-writing stage; inspect these runs rather than deleting the reservation. Recovery is for process interruption on a local filesystem, not a power-loss guarantee.

Only deterministic candidate verification can mark this synthetic fixture candidate as verified. A PASS means awaiting human review, not merged or deployed. AI reviews are advisory text. The report includes the Tirion receipt with its available token and estimated cost accounting.

## Step 2.12: SonarQube Cloud quality gate

1. Import `Nandu2809/RehearsalOps` in SonarQube Cloud under organization `nandu2809` with project key `Nandu2809_RehearsalOps`. Select GitHub Actions (CI-based analysis) and turn off automatic analysis for this project. Keep the Sonar way quality gate unchanged.
2. In GitHub, configure the repository Actions secret `SONAR_TOKEN` using a SonarQube Cloud token authorized to analyze this project. Only the scan step receives the secret. Do not put it in files or logs.
3. After an authorized push to `main`, check **Actions → Repository quality**. The workflow can also be dispatched manually once available. It uses Ubuntu, Node.js 24, and full Git history. It installs locked dependencies, typechecks, runs the full offline regression suite, requires nonempty LCOV, then scans `src` as production and `tests` as tests. A failed gate or a gate wait exceeding 300 seconds fails the job. CI tests do not require Ollama, Tirion, or model credentials.

Reproduce the checks locally with Node.js 24 (`npm.cmd` on Windows):

```sh
npm ci
npm run typecheck
npm run test:coverage:ci
```

The CI coverage command writes `coverage/lcov.info` for Sonar and `coverage/coverage-summary.json` for local review, and prints a text summary. It enables Vitest 5.1.2's V8 subprocess attachment because the durability tests fork Node workers. A forcibly terminated child may not flush coverage; native TypeScript loaded in a child may also trigger coverage remapping warnings. Neither limitation changes the test assertions.

The quality gate assesses the repository, including the intentionally defective baseline fixture. It does not apply a repair or replace independent synthetic candidate verification (`npm run repair:verify -- <candidate-id>`). Likewise, a passing synthetic candidate does not establish that the repository passes its Sonar gate.

## License

RehearsalOps is licensed under the MIT License.
See the LICENSE file for details.
