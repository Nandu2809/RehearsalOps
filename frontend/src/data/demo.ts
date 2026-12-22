import type { DashboardSnapshot, DashboardSource } from './contracts';

const snapshot: DashboardSnapshot = {
  shift: {
    id: 'DEMO-SHIFT-07', status: 'running', completed: 4, scheduled: 6, verified: 2, duplicates: 3,
    budget: { used: 18, limit: 30 },
    timeline: [
      { time: '02:40 UTC', title: 'Candidate verified', detail: 'S02 regression set completed.', status: 'verified' },
      { time: '02:16 UTC', title: 'Duplicate proposal prevented', detail: 'An equivalent candidate was already recorded.', status: 'warning' },
      { time: '01:48 UTC', title: 'Delivery invariant violated', detail: 'S01 baseline accepted a duplicate notification.', status: 'failed' },
      { time: '00:00 UTC', title: 'Night shift opened', detail: 'Six rehearsal cycles scheduled.', status: 'neutral' },
    ],
  },
  stages: [
    { name: 'Diagnose baseline', agent: 'Omega · Diagnosis', status: 'verified', elapsedSeconds: 42 },
    { name: 'Propose repair', agent: 'Tirion · Proposal', status: 'verified', elapsedSeconds: 68 },
    { name: 'Verify candidate', agent: 'Omega · Verification', status: 'verified', elapsedSeconds: 51 },
    { name: 'Record evidence', agent: 'Workflow recorder', status: 'queued', elapsedSeconds: null },
  ],
  scenarios: [
    { id: 'S01', name: 'Duplicate delivery', baseline: { attempts: 4, accepted: 2, timeouts: 0, violations: ['At most one accepted notification'] }, candidate: { attempts: 2, accepted: 1, timeouts: 0, violations: [] } },
    { id: 'S02', name: 'Delivery timeout', baseline: { attempts: 5, accepted: 1, timeouts: 3, violations: ['Retry budget exceeded'] }, candidate: { attempts: 3, accepted: 1, timeouts: 1, violations: [] } },
  ],
  repairs: [{
    id: 'DEMO-CANDIDATE-02', title: 'Bound delivery retry attempts',
    explanation: 'Stop retrying when the delivery budget is exhausted so a slow endpoint cannot extend the workflow indefinitely.',
    file: 'example/delivery.ts (illustrative)', before: 'while (!delivered) {\n  await attemptDelivery();\n}',
    after: 'while (!delivered && attempts < maxAttempts) {\n  attempts += 1;\n  await attemptDelivery();\n}',
    fingerprints: [{ artifact: 'Baseline SHA-256', digest: 'Not computed — fixture only' }, { artifact: 'Candidate SHA-256', digest: 'Not computed — fixture only' }],
    checks: [{ name: 'Scenario replay', result: 'Candidate invariants satisfied', status: 'verified' }, { name: 'Regression suite', result: '12 / 12 passed', status: 'verified' }],
    reviewStatus: 'Pending human review',
  }],
  recoveries: [{
    checkpoint: 'DEMO-CP-004', persistedAt: '02:10 UTC', original: 'DEMO-EXEC-014', resumed: 'DEMO-EXEC-015',
    completed: ['Diagnose baseline', 'Propose repair'], remaining: ['Verify candidate', 'Record evidence'],
    history: [{ time: '02:10 UTC', detail: 'Checkpoint persisted after proposal.' }, { time: '02:13 UTC', detail: 'Verification resumed from checkpoint.' }],
  }],
  quality: {
    gate: { name: 'SonarQube quality gate', result: 'Unavailable: no independent analysis in demo mode', status: 'warning' }, coveragePercent: null,
    regressions: [{ name: 'Candidate regressions', result: '12 / 12 passed', status: 'verified' }],
    estimate: { amount: 0.18, currency: 'USD', basis: 'Illustration at $0.01 per request × 18 requests; not token-based pricing or a provider bill.' },
  },
  reports: [{ id: 'DEMO-REPORT-07', summary: 'Four of six cycles completed; two repair candidates verified and three duplicate proposals prevented.',
    checks: [{ name: 'S01 replay', result: 'No candidate invariant violations', status: 'verified' }, { name: 'S02 replay', result: 'Retry bound verified in fixture', status: 'verified' }],
  }],
};

export const demoSource: DashboardSource = {
  provenance: 'demo',
  async load(signal) {
    signal.throwIfAborted();
    return snapshot;
  },
};
