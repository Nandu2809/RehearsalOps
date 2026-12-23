import { expect, test, vi } from 'vitest';
import { collectQuality } from '../../src/dashboard/collect-quality.js';
import { assessQuality, candidateReadiness, identity, projectKey } from '../../src/dashboard/quality.js';

const commit = 'a'.repeat(40);
const time = '2026-10-01T00:00:00.000Z';
const now = Date.parse(time) + 1000;
const analysis = { key: 'fixture-analysis', revision: commit, date: '2026-10-01T01:00:00+0100' };
const history = { analyses: [analysis] };
const gate = { projectStatus: { status: 'OK', ignoredConditions: false } };
const measures = { component: { key: projectKey, qualifier: 'TRK', measures: [
  { metric: 'coverage', value: '88.5' }, { metric: 'line_coverage', value: '0' },
] } };
const token = 'fixture-token-not-a-credential';

function mockResponses(...values: unknown[]) {
  return vi.fn<typeof fetch>().mockImplementation(async () => {
    if (!values.length) throw new Error('Unexpected request');
    const value = values.shift();
    return value instanceof Response ? value : Response.json(value);
  });
}

test('reads only documented Cloud GET endpoints and stores allowlisted analysis data', async () => {
  const fetcher = mockResponses(history, gate, measures, history);
  const record = await collectQuality(commit, token, fetcher);
  expect(record).toEqual({ ...identity, status: 'recorded', analysisId: analysis.key, commitSha: commit,
    analyzedAt: time, gate: 'OK', coveragePercent: 88.5, lineCoveragePercent: 0, branchCoveragePercent: null });
  const urls = fetcher.mock.calls.map(([url, options]) => {
    expect(options).toMatchObject({ method: 'GET', redirect: 'error', headers: { Authorization: `Bearer ${token}` } });
    expect(url).toBeInstanceOf(URL);
    expect((url as URL).origin).toBe('https://sonarcloud.io');
    return `${(url as URL).pathname}${(url as URL).search}`;
  });
  expect(urls).toEqual([
    `/api/project_analyses/search?project=${projectKey}&ps=1`, '/api/qualitygates/project_status?analysisId=fixture-analysis',
    `/api/measures/component?component=${projectKey}&metricKeys=coverage%2Cline_coverage%2Cbranch_coverage`,
    `/api/project_analyses/search?project=${projectKey}&ps=1`,
  ]);
  expect(assessQuality(record, commit, now).readiness.status).toBe('ready');
  expect(candidateReadiness.status).toBe('blocked');
});

test.each(['ERROR', 'WARN', 'NONE'])('retains a %s gate but blocks repository readiness', async (status) => {
  const record = await collectQuality(commit, token, mockResponses(history, { projectStatus: { status } }, measures, history));
  expect(assessQuality(record, commit, now)).toMatchObject({ status: 'recorded', gate: status, readiness: { status: 'blocked' } });
});

test('blocks readiness for missing coverage, incorrect commit and stale or future timestamps', async () => {
  const record = await collectQuality(commit, token, mockResponses(history, gate, measures, history));
  expect(assessQuality({ ...record, coveragePercent: null }, commit, now).readiness.status).toBe('blocked');
  for (const result of [assessQuality(record, 'b'.repeat(40), now),
    assessQuality(record, commit, now + 86_400_000), assessQuality(record, commit, now - 2000)]) {
    expect(result).toMatchObject({ status: 'stale', readiness: { status: 'blocked' } });
    expect(result).not.toHaveProperty('gate');
  }
  for (const invalid of [null, { ...identity, status: 'unavailable' }, { ...record, version: 1 },
    { ...record, projectKey: 'wrong' }, { ...record, scope: 'candidate' }, { ...record, analyzedAt: 'invalid' }]) {
    expect(assessQuality(invalid, commit, now)).toMatchObject({ status: 'unavailable', readiness: { status: 'blocked' } });
  }
  expect(assessQuality(record, undefined, now).readiness.status).toBe('blocked');
});

test.each([
  ['API unavailable', () => [new Response('provider details', { status: 503 })]],
  ['invalid JSON', () => [new Response('{invalid')]],
  ['empty history', () => [{ analyses: [] }]],
  ['missing SCM revision', () => [{ analyses: [{ key: analysis.key, date: analysis.date }] }]],
  ['mismatched revision', () => [{ analyses: [{ ...analysis, revision: 'b'.repeat(40) }] }]],
  ['malformed gate', () => [history, { projectStatus: { status: 'PASS' } }]],
  ['mismatched project', () => [history, gate, { component: { ...measures.component, key: 'wrong' } }]],
  ['malformed coverage', () => [history, gate, { component: { ...measures.component, measures: [{ metric: 'coverage', value: '' }] } }]],
  ['out-of-range coverage', () => [history, gate, { component: { ...measures.component, measures: [{ metric: 'coverage', value: '101' }] } }, history]],
  ['duplicate metric', () => [history, gate, { component: { ...measures.component, measures: [measures.component.measures[0], measures.component.measures[0]] } }, history]],
  ['analysis changed mid-read', () => [history, gate, measures, { analyses: [{ ...analysis, key: 'new-analysis' }] }]],
] as const)('does not produce evidence for %s', async (_name, responses) => {
  await expect(collectQuality(commit, token, mockResponses(...responses()))).rejects.toThrow();
});
