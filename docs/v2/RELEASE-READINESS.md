# RehearsalOps V2 application qualification

**Local checks passed. Production release remains blocked.**

The target was the RehearsalOps application. The notification worker was a test fixture. The measured Windows x64 snapshot used Node v24.22.1, base revision aed7c251a9f1123bf5962283ba562794d7b92f32 and uncommitted V2 changes. The 126-file SHA-256 manifest digest was 7b36df5b3a69503e323e7d7e226e6707da836eb71c5041ca9f30f7929748a5af. All input hashes matched the original checkout and the isolated copy after testing.

## Reproduce locally

    # Run from the repository root on feat/rehearsalops-v2
    npm.cmd run qualify

Run in a Git worktree with Node 24 and the locked packages available in the npm cache. Each execution retains a new runtime/qualification-* directory including installed dependencies, source, builds and evidence. Review available disk space before repeating. The command exits zero for a local pass only. Its report deliberately keeps deployment blocked. Qualification uses a separate directory and a restricted child environment. This is not OS-level isolation. The package requires local dependencies and a Git checkout for receipt provenance.

## Evidence from qualification-bcxwkX

| Check | Observed result |
|---|---|
| Backend and frontend installations | Both passed offline from lockfiles, with install scripts disabled |
| Backend and frontend type checks | Both passed |
| Backend packaging | Emitted executable JavaScript with the trusted source and contract inputs used at runtime |
| Regression tests | 285 passed across 27 files in 80.48 seconds |
| Coverage | Lines 86.78%, branches 77.12%, functions 88.90%, statements 83.42% |
| Compiled smoke | 16 health cases, four scheduler cycles, identical shift after reload, write request rejected, three report formats |
| Fixture | Both compiled and source demos passed. Zero live requests |
| Frontend | Production build passed |

The first attempt, qualification-y60NCj, failed when test compilation produced duplicate test discovery and omitted verification inputs. The application build now excludes the unit test tree from emission. Vitest ignores generated qualification copies and runs the original 27 source test files. No assertions or test deadlines were relaxed.

## Supplemental local checks

The built frontend and compiled API loaded recorded offline shift 645fe4e3-d747-424c-9179-bcddc6beb6e0. Mission Control showed four of four cycles completed and the expected defective baseline failed in every cycle. Offline mode did not attempt repairs. Quality Center reported unavailable Sonar evidence and blocked release. Morning Report displayed Markdown, JSON and execution-log exports. The API smoke test fetched all three.

Forty loopback report requests at concurrency four returned HTTP 200 with identical bodies. Observed nearest-rank p95 was 110.42 ms and maximum 125.76 ms. This short local sample does not establish a capacity target or sustained-load performance. Both production dependency trees reported zero npm ls problems. This does not constitute a vulnerability audit.

## Release boundary

External checks remain pending by request. No hosted CI execution, V2 Sonar analysis, independent human approval or live-provider qualification was performed. No production deployment or rollout was attempted. Local results apply only to this snapshot and platform. The earlier intermittent proposal failure did not recur on this run and remains unexplained. The existing limitations of the 22 innovation areas still apply.
