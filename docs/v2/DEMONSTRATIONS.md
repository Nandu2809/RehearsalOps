# RehearsalOps V2 • local verification guide

Use PowerShell in the existing V2 worktree. The original hackathon checkout has separate evidence. Commands require Node 24 and locked dependencies.

    # Run from the repository root on feat/rehearsalops-v2
    npm.cmd run reliability -- demo

This creates a fresh candidate in runtime with a synthetic proposal and deterministic advisory provider. Omega records scope before dispatch, applies a bounded change to a copy, runs trusted controls and verifies the saved candidate again. The demo also asks the release evaluator for missing evidence. A successful demo does not authorize release.

Observed on this checkout

    {"mode":"offline","file":"runtime/918d38c6-ccd6-4202-bc20-b16b7488093f.json","status":{"state":"CURRENT","reasons":[],"passed":true},"worlds":11,"checks":18,"detected":6,"schedules":8,"release":"BLOCKED","missing":["build","human-review","regression","sonar"],"modelRequests":0}

## Reproduce the decision

    $id = "918d38c6-ccd6-4202-bc20-b16b7488093f"
    $spec = "reliability-contracts/notification-v2.json"
    npm.cmd run reliability -- certificate status $id $spec "runtime/$id.json"
    npm.cmd run reliability -- release $id $spec "runtime/$id.json"

Status recomputes the candidate verdict. Passing evidence becomes STALE after source, dependency, contract, platform or revision drift. Wrong identity or replay mismatch is INVALID. Unsupported receipt versions are INCOMPATIBLE. Missing files are UNAVAILABLE. The receipt is unsigned and requires the matching checkout and local candidate artifacts. Use a new filename for every reverification.

    npm.cmd run reliability -- certificate reverify $id $spec "runtime/$id.json" "runtime/$id-next.json"

The release CLI deliberately exits 1 when required evidence is missing. The SDK releaseGate accepts independently validated host records bound to candidate digest, revision and receipt. The CLI never manufactures an approval from a file submitted by the repair provider. PASS, FAIL, BLOCKED and INCONCLUSIVE were exercised with mock host records. No remote quality result was obtained.

## Contracts, challenge and behavior

    npm.cmd run reliability -- validate $spec
    npm.cmd run reliability -- rehearse $spec corrected
    npm.cmd run reliability -- rehearse $spec defective
    npm.cmd run reliability -- init runtime/my-contract.json

The supplied six requested models produce 18 rule checks. The mandatory suite always runs 11 worlds. Init writes a fresh example with all models. Validation accepts only explicit version 2 notification rules. The older contracts:rehearse script accepts version 1. Review requirements yourself before using them. A defective worker should exit 1. The simulator runs trusted synchronous workers at virtual times. It models concurrent events in a deterministic sequence and delayed acknowledgements as timing observations. It cannot simulate arbitrary OS crashes or real network races.

Independent challenges generate retry orders, varying attempt counts, repeated identities, case and Unicode boundaries, long identifiers and acknowledgement loss. The first failing prefix is retained. A case-folding repair passed all ordinary worlds but failed the generated A/a challenge. Six mutation controls were detected. Comparisons record intentional deduplication separately from timing, call count and identity regressions. Test files include worlds, challenger and repair-verify.

## Provider and trust controls

    npm.cmd run reliability -- doctor
    npm.cmd run reliability -- assess tests/fixtures/strategies.json

Doctor runs eight provider fault cases and eight advisory classifications offline. The mixed comparison rejects a constant key and hidden timeout, accepts a stable key and intentionally exits 1. The SDK at src/reliability-sdk.ts exposes assessmentSession for trusted host adapters with versioned envelopes, bounded response bytes, timeout signals and shared reservations. Adapter labels are not authenticated identities. The host must authorize the actual callback. A timeout consumes the reservation and does not trigger replay. Provider and assessment tests use mocks only.

Live Omega repair requires the trusted parent process to supply REHEARSALOPS_REPAIR_POLICY. Never derive it from candidate output. Required fields are version 1, advisory rules or local, boolean allowTirion, allowCandidateWrite and allowVerification, plus integer maxRequests up to 6. Rules reserves two slots for Tirion. Local needs another two slots. Each extra reserved pre-launch attempt needs two more. Rules only replaces advisory calls. It does not make a live Tirion repair offline. Old checkpoints without the matching policy and intent cannot resume. Review those without replay. This application gate does not sandbox arbitrary code or cover the standalone proposal CLI.

## Discovery and change review

    npm.cmd run reliability -- discover .
    npm.cmd run reliability -- review

Discovery uses Babel and package manifests. It skips symlinks, hidden folders, dependency folders and runtime evidence. The initial parser scan found 95 modules and 230 inferred edges before later files were added. Dependency names and script names are inspected without executing project scripts. Review follows reverse imports and recommends affected tests. Aliases, computed imports and dynamic runtime edges may be missed. Unsupported files can require manual review. The GitHub workflow definition remains unpublished.

## Incident memory

    npm.cmd run reliability -- recall duplicate
    npm.cmd run reliability -- explain 39d598043b8a6c2b69bf5f73f1f853f5d7bb8ee917229022ce6c93f66ed9d713
    npm.cmd run reliability -- reproduce 39d598043b8a6c2b69bf5f73f1f853f5d7bb8ee917229022ce6c93f66ed9d713

Use record tests/fixtures/incident.json once per revision. Duplicate destinations are refused. Recall skipped two stale records and reproduced [2,2] before and [1,1] after. Review was pending. Only enumerated synthetic symptoms, patterns, seed and model are accepted. The SDK reviewedRegression requires a matching trusted review decision. It never automatically activates an inferred contract.

## Benchmark

    npm.cmd run reliability -- benchmark development
    npm.cmd run reliability -- benchmark evaluation

| Group | Cases | Defective | S01 false accepts | S01 + S02 false accepts | Independent false accepts |
|---|---:|---:|---:|---:|---:|
| Development | 6 | 5 | 2 | 1 | 0 |
| Evaluation | 5 | 4 | 4 | 4 | 0 |

All three methods accepted the two valid examples. Each group runs twice to check repeatability. The paired scenarios are a limited baseline, not a run of every historical V1 test. These small, visible synthetic examples are not a blind independent evaluation. Model requests were zero.

## Dashboard

Start npm.cmd run dashboard:api and npm.cmd --prefix frontend run dev in separate terminals in the same execution context. Open the printed local URL in recorded mode. Select Inspect a local contract receipt and choose the runtime JSON. Browser checks confirmed 11 passing worlds, six detected controls, eight successful schedules, two hypothesis verdicts and a separate release warning. Offline assessment permissions exports local JSON only. The browser does not verify signatures or grant live access.
