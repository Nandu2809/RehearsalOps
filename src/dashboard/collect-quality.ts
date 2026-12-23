import { z } from 'zod';
import { commitSchema, identity, metrics, projectKey, recordedQuality } from './quality.js';

const analysis = z.object({ key: recordedQuality.shape.analysisId, revision: commitSchema,
  date: z.string().transform((date) => date.replace(/([+-]\d{2})(\d{2})$/, '$1:$2')).pipe(z.iso.datetime({ offset: true })) });
const history = z.object({ analyses: z.array(analysis).max(1) });
const gate = z.object({ projectStatus: z.object({ status: recordedQuality.shape.gate }) });
const measures = z.object({ component: z.object({ key: z.literal(projectKey), qualifier: z.literal('TRK'),
  measures: z.array(z.object({ metric: z.enum(metrics), value: z.string().regex(/^\d{1,3}(?:\.\d+)?$/).max(32) })).max(metrics.length),
}) });

async function responseJson(response: Response): Promise<unknown> {
  if (!response.ok || !response.body) throw new Error('SonarQube request failed');
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let text = '';
  let bytes = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      bytes += part.value.byteLength;
      if (bytes > 128 * 1024) throw new Error('SonarQube response exceeded size limit');
      text += decoder.decode(part.value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } finally { await reader.cancel().catch(() => {}); }
}

export async function collectQuality(expected: string, token: string, fetcher: typeof fetch = fetch) {
  if (!commitSchema.safeParse(expected).success || !/^[\x21-\x7e]+$/.test(token)) {
    throw new Error('Valid expected commit and SonarQube token are required');
  }
  async function get(endpoint: string, query: Record<string, string>) {
    // Fixed Cloud origin: never send this token to a caller-supplied URL or a redirect.
    const url = new URL(`/api/${endpoint}`, 'https://sonarcloud.io');
    url.search = new URLSearchParams(query).toString();
    return responseJson(await fetcher(url, { method: 'GET', redirect: 'error', cache: 'no-store',
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }, signal: AbortSignal.timeout(10_000) }));
  }
  async function latest() {
    // No branch parameter: these reads explicitly target the configured project's main analysis only.
    const { analyses } = history.parse(await get('project_analyses/search', { project: projectKey, ps: '1' }));
    const result = analyses[0];
    if (!result || result.revision !== expected) throw new Error('Latest SonarQube analysis does not match the expected commit');
    return result;
  }
  const first = await latest();
  const { projectStatus } = gate.parse(await get('qualitygates/project_status', { analysisId: first.key }));
  const { component } = measures.parse(await get('measures/component', { component: projectKey, metricKeys: metrics.join(',') }));
  const last = await latest();
  // Component measures are current, not addressable by analysis ID. Refuse a concurrent analysis change.
  if (first.key !== last.key || first.date !== last.date) throw new Error('SonarQube analysis changed during collection');
  const values = new Map(component.measures.map(({ metric, value }) => [metric, Number(value)]));
  if (values.size !== component.measures.length) throw new Error('Duplicate SonarQube coverage measure');
  return recordedQuality.parse({ ...identity, status: 'recorded', analysisId: first.key,
    commitSha: first.revision, analyzedAt: new Date(first.date).toISOString(), gate: projectStatus.status,
    coveragePercent: values.get('coverage') ?? null, lineCoveragePercent: values.get('line_coverage') ?? null,
    branchCoveragePercent: values.get('branch_coverage') ?? null,
  });
}
