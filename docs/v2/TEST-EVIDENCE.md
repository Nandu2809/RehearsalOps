# TEST-EVIDENCE

Baseline aed7c25, Windows, Node v24.22.1. Backend npm run typecheck passed. npm run test:coverage:ci returned 1, with 207 passed and 1 failed across 16 files in 136.41 s. No coverage summary produced. The focused CLI inspection repeat passed (36 skipped). Frontend npm run build passed including tsc --noEmit. Main chunk 604.88 kB (173.83 kB gzip). Dependencies installed from existing lockfiles and offline cache. Browser and Sonar checks pending.

## Local V2 validation on Windows, 2026-12-23

- npm run test:coverage:ci -- tests/unit/cli.test.ts tests/unit/agent-health.test.ts tests/unit/explore.test.ts tests/unit/reliability-contract.test.ts --maxWorkers=1 passed 50/50 before retry integration.
- npm run test:coverage:ci -- --maxWorkers=2 passed 223/223 across 19 files in 48.10 s after integration, before adding the self-rehearsal CLI test.
- npm run typecheck and npm test -- tests/unit/agent-health.test.ts passed after the CLI addition (7/7).

### Avoid duplicate provider actions
Run node --import tsx src/agent-health/cli.ts from the V2 root. The runner injects adapter faults and makes any second invocation succeed to expose unsafe repeats. All eight rows passed. Sample observed row
{"fault":"timeout","budget":2,"attempts":1,"outcome":"uncertain-external-effect","passed":true}

RepairHost.reservedProposalAttempts defaults to one. Set it to 2 only after reserving a second attempt. Only a pre-launch spawn failure qualifies. Errors from a process with a PID are treated as uncertain. The integration tests exercise the same prompt through candidate verification and block timeout replay. This simulation does not check live provider health or credentials.

### Replay a notification contract
Use a fresh filename for every save. Replay checks exact environment, source fingerprints and evaluation against a fresh run. This is unsigned and limited to the synthetic fixture.

    npm run contracts:rehearse -- reliability-contracts/notification-v1.json corrected 42 save runtime/example.json
    npm run contracts:rehearse -- reliability-contracts/notification-v1.json corrected 42 verify runtime/example.json

Observed both exit 0, passed true, six checks, using runtime/demo-61e3b359-0c5a-46d1-920e-ef46c8c13cb2.json.

## Offline candidate replay, 2026-12-23

A successful model response cannot establish that a repair preserves delivery semantics. Run these PowerShell commands in V2. The first runs the real repair workflow with synthetic proposal and advisory providers. It writes a new candidate under runtime. The next two independently execute the saved transformation against the original, compile the selected notification contract, check candidate results, run three deterministic schedules and exercise the provider recovery policy. Each invocation reconstructs the verdict without relying on advisory text.

    $id = node --import tsx tests/fixtures/offline-candidate.ts
    node --import tsx src/contracts/certificate-cli.ts save $id reliability-contracts/notification-v1.json "runtime/$id.json"
    node --import tsx src/contracts/certificate-cli.ts verify $id reliability-contracts/notification-v1.json "runtime/$id.json"

Observed for 656f04cd-4e5c-4dfb-92c8-19226c33d503

    {"operation":"save","passed":true,"checks":6,"faults":8,"seeds":[1,42,65535]}
    {"operation":"verify","passed":true,"checks":6,"faults":8,"seeds":[1,42,65535]}

Exit 0 indicates a passing evaluation, 1 a failed evaluation and 2 an invalid operation or mismatch. Save refuses overwrite. Select the resulting JSON in the dashboard local receipt inspector. It displays recorded claims only. Verify from the CLI before using them.

Scope is synthetic notification delivery. Schedules run serially. The certificate is unsigned, omits volatile timing and does not attest live provider availability. It depends on retained local candidate artifacts, matching source fingerprints, revision and environment. The expanded source list invalidates earlier fixture receipts. Keep those files and use fresh paths for new evidence.

npm run test:coverage:ci -- --maxWorkers=2 passed 227/227 across 19 files in 46.04 s. The candidate certificate test rejected a changed trace and a changed contract. Two injected proposal failures passed diagnostic checks. Backend type checking and frontend production build passed. Vite warned about the 606.71 kB main chunk. Browser interaction remains untested.

## Expanded V2 implementation
npm run test:coverage:ci -- --maxWorkers=2 passed 242/242 in 23 files, 45.81 seconds. Typecheck and frontend build passed. Main chunk 607.86 kB. See DEMONSTRATIONS.md for the new 18-check certificate and regression results. GitHub execution, browser checks and live providers unverified.
V2 routing and freshness validation. npm run typecheck passed. npm run test:coverage:ci -- --maxWorkers=2 passed 253/253 across 24 files in 70.70 seconds including crash resume, changed-policy denial, absent-policy denial, incident revision replay and five freshness states. Local browser verified the candidate receipt, permission toggle and API empty state. No live models used.

## V2 expanded acceptance checks
Two-worker coverage after all changes passed 285/285 across 27 files in 71.05 seconds. Statement coverage 83.42%, branch 77.12%, function 88.90%, line 86.78%. Backend and frontend typecheck passed. Frontend production build passed with a 610.88 kB main bundle warning. Browser inspected 48a1ec89-38aa-4be9-8113-e1bbe4cddbe8 before adding advisory classification and incident changes. Final offline demo independently replayed 918d38c6-ccd6-4202-bc20-b16b7488093f as CURRENT, with 11 worlds, 18 selected checks, six detected mutations and eight generated schedules. No model requests. Release remains BLOCKED. See DEMONSTRATIONS.md.
Application snapshot 7b36df5b3a69503e323e7d7e226e6707da836eb71c5041ca9f30f7929748a5af. 285/285 tests passed. See runtime/qualification-bcxwkX/{manifest,report,read-check}.json. The first failed packaging run is retained in runtime/qualification-y60NCj.
