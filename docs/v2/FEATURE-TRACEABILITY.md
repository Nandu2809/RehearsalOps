# RehearsalOps 2.0 implementation evidence

Scope is the local V2 worktree and its trusted synthetic notification adapter. All rows below have executable paths. The table distinguishes observed tests from acceptance criteria still outstanding. A successful offline check is not production qualification.

| # | Capability | Working path and test evidence | Boundary or open item |
|---|---|---|---|
| 1 | Contract compiler | validate, rehearse, strict schemas and 18 selected assertions | Notification rules only. Host chooses the reviewed contract. |
| 2 | Counterexamples | challenger.test.ts reproduces case collision and detects six seeded mutations | Bounded generated inputs |
| 3 | Failure worlds | worlds.test.ts covers 11 mandatory schedules and restart, interruption and reordering | Virtual clock, serial execution |
| 4 | Repair evidence | demo and certificate status independently execute retained candidate bytes | Unsigned, local artifacts required, no live quality attestation |
| 5 | Agent rehearsal | doctor, agent-health and repair-workflow tests cover recovery, budget, failure classification and interrupted execution | Historical fetch cause inconclusive, no live provider qualification |
| 6 | Evidence debate | distinguish compares two claims with controls, assumptions, alternative explanations and inconclusive outcomes | Two trusted hypotheses, no unconstrained agent claims |
| 7 | Provider independence | assessmentSession, providers.test.ts and existing bounded Tirion proposal path | Strategy envelopes tested via mocks, no arbitrary patches |
| 8 | Reliability memory | record, recall, incident-cli.test.ts retain revisions and skip stale entries | Local synthetic store with a 100-record scan limit |
| 9 | Continuous review | review, scheduler tests and local PR workflow definition | Hosted execution outstanding |
| 10 | Reliability radar | Browser rendered 11 worlds and six control detections from a saved receipt | Viewer displays recorded claims, not current authorization |
| 11 | Repository discovery | discovery.test.ts and Babel-based discovery of Node manifests and JS/TS modules | Supported syntax, relative imports and allowlisted dependencies |
| 12 | Impact graph | review traverses static imports and suggests tests | No general runtime instrumentation |
| 13 | One-command reproduction | npm run reliability -- demo or reproduce with fingerprint | Requires local source and matching evidence |
| 14 | Semantic regression | compareBehavior and worlds.test.ts detect identity and attempt changes | Notification state and error semantics |
| 15 | Risk-aware checks | requiredChecks combines trusted minimums with additive risk settings | Local policy engine, no remote enforcement |
| 16 | Regression firewall | releaseGate tests exercise PASS, FAIL, BLOCKED and INCONCLUSIVE | Actual candidate BLOCKED. External checks require trusted host validation. |
| 17 | Developer intent | compileIntent and pre-dispatch intent record, changed scope rejected | Single permitted change shape |
| 18 | Model routing | Rules/local advisory reservation, provider session caps and cancellation | No independently verified billing or paid fallback |
| 19 | Trust controls | Live Omega policy checks and offline dashboard policy export | Application boundaries only. Standalone proposal path separate. |
| 20 | Workspace integration | Unified CLI, SDK and local dashboard | No installed editor extension, MCP server or published CI integration |
| 21 | Incident conversion | incident.test.ts covers duplicate, lost and false acknowledgment. Host decision required for promotion | Sanitized synthetic evidence only |
| 22 | Evidence expiration | Five status states, exact replay and exclusive reverify output | Local environment and source binding, no external signing |

See DEMONSTRATIONS.md for observed output, scope and commands.
