import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { recordedSource } from '../../frontend/src/data/api.js';
import { createEvidenceServer } from '../../src/dashboard/api.js';
import { EvidenceStorage } from '../../src/dashboard/storage.js';
import { configSchema, shiftDatabase, shiftRoot, type Shift } from '../../src/scheduler/state.js';

let root: string;
let server: Server | undefined;
let base: string;
const commit = 'a'.repeat(40);

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'rehearsal-dashboard-'));
  server = createEvidenceServer(await EvidenceStorage.open(root), commit);
  await new Promise<void>((resolve, reject) => server!.once('error', reject).listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing listener address');
  base = `http://127.0.0.1:${address.port}`;
});
afterEach(async () => {
  if (server?.listening) await new Promise<void>((resolve, reject) => server!.close((e) => e ? reject(e) : resolve()));
  await rm(root, { recursive: true, force: true });
});
const get = (path: string, init?: RequestInit) => fetch(base + path, init);

function activeShift(): Shift {
  const startedAt = 10_000;
  return {
    version: 1, id: randomUUID(), mode: 'live', startedAt, deadline: 10_300, completedAt: null,
    status: 'running', config: configSchema.parse({ durationMs: 300, intervalMs: 100 }),
    cycles: [{ id: randomUUID(), slot: 0, scheduledAt: startedAt, startedAt, completedAt: null,
      baseline: (['S01', 'S02'] as const).map((scenarioId, i) => ({ scenarioId, result: 'FAIL' as const,
        totalAttemptedDeliveries: 2, actualAcceptedNotificationCount: 2, observedTimeoutCount: i,
        invariantViolations: ['Expected 1 accepted notification, got 2'] })) as Shift['cycles'][number]['baseline'],
      verification: null, decision: 'repair', repair: { id: randomUUID(), fingerprint: 'b'.repeat(64), status: 'reserved', recoveryAttempted: false },
    }],
  };
}

test('reads committed state while the active shift connection is open and exports evidence without modifying it', async () => {
  const state = activeShift();
  state.cycles[0]!.baseline[0].invariantViolations.push('<script>private-provider-output</script>');
  const directory = await shiftRoot(root, true);
  const writer = await shiftDatabase(directory, state.id, true);
  try {
    writer.save(state);
    const file = join(directory, state.id, 'shift.sqlite');
    const before = await readFile(file);
    expect(await (await get('/api/shifts')).json()).toEqual({ shifts: [{ id: state.id, status: 'running', startedAt: state.startedAt, mode: 'live' }] });
    const response = await get(`/api/shifts/${state.id}`);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ shift: { recordedStatus: 'running', completed: 0, scheduled: 3, budget: { used: null, limit: 4 } },
      scenarios: [{ id: 'S01', candidate: null }, { id: 'S02', candidate: null }] });
    const report = await get(`/api/shifts/${state.id}/report`);
    expect(report.headers.get('content-disposition')).toContain(`shift-${state.id}.json`);
    const exported = await report.json();
    expect(JSON.stringify(exported)).not.toContain('private-provider-output');
    expect(exported).toMatchObject({ version: 2, provenance: 'recorded', shiftId: state.id,
      sections: expect.arrayContaining([expect.objectContaining({ id: 'executive' })]) });
    const markdown = await get(`/api/shifts/${state.id}/report-markdown`);
    expect(markdown.headers.get('content-type')).toContain('text/markdown');
    expect(markdown.headers.get('content-disposition')).toContain(`shift-${state.id}.md`);
    const markdownBody = await markdown.text();
    expect(markdownBody).toContain('## Executive summary');
    expect(markdownBody).not.toContain('private-provider-output');
    const log = await get(`/api/shifts/${state.id}/report-log`);
    expect(log.headers.get('content-disposition')).toContain(`shift-${state.id}-log.json`);
    expect(await log.json()).toMatchObject({ version: 2, provenance: 'recorded', log: [
      { type: 'shift-started' }, { type: 'cycle-started' },
    ] });
    expect(await readFile(file)).toEqual(before);
    expect(await readdir(join(directory, state.id))).toEqual(['shift.sqlite']);
  } finally { writer.close(); }
});

test('keeps a failed baseline separate from passed repair and recheck verdicts', async () => {
  const state = activeShift();
  const cycle = state.cycles[0]!;
  const verification = { candidateId: randomUUID(), verdict: 'PASS', humanReviewStatus: 'awaiting-human-review' } as const;
  cycle.completedAt = state.startedAt + 25;
  cycle.repair = { ...cycle.repair!, status: 'completed', outcome: {
    verification, omegaRunId: 'run', omegaTraceId: 'trace', omegaModelRequests: 2, tirionModelRequests: null,
    estimatedUsdMicros: null, subscriptionCoveredUsdMicros: null,
  } };
  state.cycles.push({ ...cycle, id: randomUUID(), slot: 1, scheduledAt: state.startedAt + 100,
    startedAt: state.startedAt + 100, completedAt: state.startedAt + 125, decision: 'duplicate', repair: undefined, verification });
  state.cycles.push({ ...cycle, id: randomUUID(), slot: 2, scheduledAt: state.startedAt + 200,
    startedAt: state.startedAt + 200, completedAt: state.startedAt + 225, decision: 'duplicate', repair: undefined, verification: null });
  const writer = await shiftDatabase(await shiftRoot(root, true), state.id, true);
  try {
    writer.save(state);
    const response = await get(`/api/shifts/${state.id}`);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ shift: { elapsedSeconds: 0.225, cycles: [
      { slot: 0, completed: true, baseline: 'FAIL', repair: 'PASS', status: 'verified' },
      { slot: 1, completed: true, baseline: 'FAIL', recheck: 'PASS', status: 'verified' },
      { slot: 2, completed: true, baseline: 'FAIL', status: 'failed' },
    ], timeline: [{ status: 'failed' }, { status: 'verified' }, { status: 'verified' }, { title: 'Shift started' }] } });
  } finally { writer.close(); }
});

test('returns separate empty, missing, invalid request, and method errors', async () => {
  expect(await (await get('/api/shifts')).json()).toEqual({ shifts: [] });
  expect((await get(`/api/repairs/${randomUUID()}`)).status).toBe(404);
  expect((await get('/api/shifts/not-a-uuid')).status).toBe(400);
  expect((await get('/api/shifts/%2e%2e%2fsecret')).status).toBe(400);
  expect((await get('/api/shifts', { method: 'POST' })).status).toBe(405);
  expect((await get('/api/shifts', { headers: { origin: 'https://example.invalid' } })).status).toBe(403);
});

test('frontend adapter rejects an API outage without loading fixtures', async () => {
  const id = randomUUID();
  const fetchMock = vi.fn().mockResolvedValue(new Response('{"error":"evidence_temporarily_unavailable"}', { status: 503 }));
  vi.stubGlobal('fetch', fetchMock);
  try {
    await expect(recordedSource(id).load(new AbortController().signal)).rejects.toThrow('503');
    expect(fetchMock).toHaveBeenCalledWith(`/api/shifts/${id}`, expect.objectContaining({ cache: 'no-store' }));
  } finally { vi.unstubAllGlobals(); }
});

test('rejects invalid state without leaking database content or filesystem paths', async () => {
  const id = randomUUID();
  const dir = join(await shiftRoot(root, true), id);
  await mkdir(dir);
  const db = new DatabaseSync(join(dir, 'shift.sqlite'));
  try { db.exec("CREATE TABLE state (key INTEGER, snapshot TEXT); INSERT INTO state VALUES (1, '{secret-invalid');"); }
  finally { db.close(); }
  const response = await get(`/api/shifts/${id}`);
  expect(response.status).toBe(422);
  expect(await response.json()).toEqual({ error: 'invalid_evidence' });
});

test('rejects a symlink or junction at a shift directory', async () => {
  const id = randomUUID();
  const dir = await shiftRoot(root, true);
  await symlink(root, join(dir, id), process.platform === 'win32' ? 'junction' : 'dir');
  const response = await get(`/api/shifts/${id}`);
  expect(response.status).toBe(422);
  expect(await response.json()).toEqual({ error: 'unsafe_evidence_path' });
});

test('reads Omega WAL checkpoints without creating sidecars after the writer closes', async () => {
  const id = randomUUID();
  const dir = join(root, 'runtime', 'omega-repairs', id);
  await mkdir(dir, { recursive: true });
  const file = join(dir, 'runs.sqlite');
  const checkpoint = { id: 'cp-1', createdAt: '2026-10-01T00:00:00Z', phase: 'after_superstep',
    completedNodeIds: ['input'], nextNodeIds: ['validate'] };
  const next = { ...checkpoint, id: 'cp-2', completedNodeIds: ['input', 'validate'], nextNodeIds: ['baseline'] };
  const header = { id: 'omega-run-1', workflowId: 'notification-repair-v1', metadata: { threadId: id },
    run: { id: 'omega-run-1', steps: [], checkpoints: [], output: null, providerLog: 'must not leave the server' } };
  const db = new DatabaseSync(file);
  try {
    db.exec(`PRAGMA journal_mode=WAL;
      CREATE TABLE omega_workflow_runs (id TEXT, status TEXT, payload_json TEXT);
      CREATE TABLE omega_workflow_run_checkpoints (run_id TEXT, seq INTEGER, checkpoint_id TEXT, payload_json TEXT);`);
    db.prepare('INSERT INTO omega_workflow_runs VALUES (?, ?, ?)').run(header.id, 'running', JSON.stringify(header));
    const append = db.prepare('INSERT INTO omega_workflow_run_checkpoints VALUES (?, ?, ?, ?)');
    append.run(header.id, 1, checkpoint.id, JSON.stringify({ runId: header.id, workflowId: header.workflowId,
      checkpoint: { ...checkpoint, state: { nodes: {}, steps: [{ nodeId: 'input', status: 'succeeded' }] } } }));
    append.run(header.id, 2, next.id, JSON.stringify({ runId: header.id, workflowId: header.workflowId,
      checkpoint: { ...next, state: { __omegaCheckpointDelta: { v: 1, baseId: checkpoint.id, nodesDelta: {}, stepsBaseCount: 1,
        stepsDelta: [{ nodeId: 'validate', status: 'succeeded', startedAt: '2026-10-01T00:00:00Z', endedAt: '2026-10-01T00:00:01Z' }] } } } }));
    const live = await get(`/api/repairs/${id}/checkpoints`);
    expect(live.status).toBe(200);
    expect(await live.json()).toEqual({ original: header.id, status: 'running', checkpoints: [checkpoint, next], continuations: [] });
  } finally { db.close(); }
  const before = await readdir(dir);
  expect(before).toEqual(['runs.sqlite']);
  const closed = await get(`/api/repairs/${id}/checkpoints`);
  expect(closed.status).toBe(200);
  expect(await closed.json()).toMatchObject({ checkpoints: [checkpoint, next] });
  const detail = await get(`/api/repairs/${id}`);
  expect(detail.status).toBe(200);
  expect(await detail.json()).toMatchObject({ stages: expect.arrayContaining([{ name: 'validate', agent: 'Workflow', status: 'verified', elapsedSeconds: 1 }]) });
  expect(await readdir(dir)).toEqual(before);
});

test('shows missing and mismatched quality evidence without asserting a gate pass', async () => {
  expect(await (await get('/api/quality')).json()).toMatchObject({ status: 'unavailable' });
  await mkdir(join(root, 'runtime'));
  const artifact = join(root, 'runtime', 'dashboard-quality.json');
  const quality = { version: 2, source: 'sonarqube', projectKey: 'Nandu2809_RehearsalOps', scope: 'repository-main',
    status: 'recorded', analysisId: 'fixture-analysis', commitSha: 'c'.repeat(40), analyzedAt: new Date().toISOString(),
    gate: 'OK', coveragePercent: 88, lineCoveragePercent: 90, branchCoveragePercent: null };
  await writeFile(artifact, JSON.stringify(quality));
  const stale = await (await get('/api/quality')).json();
  expect(stale).toMatchObject({ status: 'stale', readiness: { status: 'blocked' } });
  expect(stale).not.toHaveProperty('gate');
  await writeFile(artifact, JSON.stringify({ ...quality, commitSha: commit }));
  expect(await (await get('/api/quality')).json()).toMatchObject({ status: 'recorded', gate: 'OK', commitSha: commit, readiness: { status: 'ready' } });
  await writeFile(artifact, JSON.stringify({ ...quality, commitSha: commit, gate: 'ERROR' }));
  expect(await (await get('/api/quality')).json()).toMatchObject({ status: 'recorded', gate: 'ERROR', readiness: { status: 'blocked' } });
  await writeFile(artifact, '{invalid');
  expect(await (await get('/api/quality')).json()).toMatchObject({ status: 'unavailable', readiness: { status: 'blocked' } });
});
