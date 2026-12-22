import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { z } from 'zod';
import { quality } from './quality.js';
import { snapshot } from './snapshot.js';
import { EvidenceError, maxJson, uuid, type EvidenceStorage } from './storage.js';
import { readRepair, workflow } from './workflows.js';

function send(response: ServerResponse, status: number, body: unknown, filename?: string) {
  const json = JSON.stringify(body);
  if (Buffer.byteLength(json) > maxJson) throw new EvidenceError(413, 'response_too_large');
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
    'Cross-Origin-Resource-Policy': 'same-origin', 'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
    ...(filename ? { 'Content-Disposition': `attachment; filename="${filename}"` } : {}),
  });
  response.end(json);
}

function pathOf(request: IncomingMessage) {
  const host = request.headers.host;
  if (!host || !/^(localhost|127\.0\.0\.1)(:\d{1,5})?$/.test(host) || request.headers['sec-fetch-site'] === 'cross-site' ||
      (request.headers.origin && request.headers.origin !== `http://${host}`)) throw new EvidenceError(403, 'localhost_only');
  const path = request.url ?? '';
  // Match the raw request target before any URL normalization; encodings are unnecessary for this API.
  if (path.length > 256 || !/^\/api(?:\/[A-Za-z0-9-]+)+$/.test(path)) throw new EvidenceError(400, 'invalid_path');
  return path.split('/').slice(2);
}

async function handle(request: IncomingMessage, response: ServerResponse, storage: EvidenceStorage, commit?: string) {
  const [resource, identifier, action, extra] = pathOf(request);
  if (request.method !== 'GET') {
    response.setHeader('Allow', 'GET');
    throw new EvidenceError(405, 'method_not_allowed');
  }
  if (extra) throw new EvidenceError(404, 'route_not_found');
  if (!identifier) {
    if (resource === 'health') return send(response, 200, { status: 'ok', readOnly: true });
    if (resource === 'shifts') return send(response, 200, { shifts: await storage.shifts() });
    if (resource === 'quality') return send(response, 200, await quality(storage, commit));
  }
  if (!['shifts', 'repairs', 'workflows'].includes(resource ?? '') || !identifier) throw new EvidenceError(404, 'route_not_found');
  if (!uuid.safeParse(identifier).success) throw new EvidenceError(400, 'invalid_identifier');
  if (resource === 'shifts' && (!action || action === 'report')) {
    const report = await snapshot(storage, identifier, commit);
    return action ? send(response, 200, { version: 1, provenance: 'recorded', ...report }, `shift-${identifier}.json`)
      : send(response, 200, report.data);
  }
  if (resource === 'repairs' && (!action || action === 'candidate' || action === 'checkpoints')) {
    const { checkpoints, continuations, candidate, ...repair } = await readRepair(storage, identifier);
    if (action === 'candidate' && !candidate) throw new EvidenceError(404, 'evidence_not_found');
    return send(response, 200, action === 'candidate' ? candidate : action === 'checkpoints'
      ? { original: repair.original, status: repair.status, checkpoints, continuations } : repair);
  }
  if (resource === 'workflows' && action === 'checkpoints') {
    const { original, status, checkpoints, continuations } = await workflow(storage, identifier, 'omega-workflows');
    return send(response, 200, { original, status, checkpoints, continuations });
  }
  throw new EvidenceError(404, 'route_not_found');
}

export function createEvidenceServer(storage: EvidenceStorage, commit?: string) {
  let inFlight = 0;
  return createServer({ maxHeaderSize: 8192, requestTimeout: 10_000, headersTimeout: 8_000 }, (request, response) => {
    if (inFlight >= 4) return send(response, 503, { error: 'server_busy' });
    inFlight++;
    void handle(request, response, storage, commit).catch((error: unknown) => {
      if (response.headersSent) { response.destroy(); return; }
      if (error instanceof EvidenceError) send(response, error.status, { error: error.code });
      else if (error instanceof z.ZodError || error instanceof RangeError) send(response, 422, { error: 'invalid_evidence' });
      else send(response, 500, { error: 'evidence_read_failed' });
    }).finally(() => { inFlight--; });
  });
}
