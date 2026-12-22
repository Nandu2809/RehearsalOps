import { z } from 'zod';
import type { Check, DashboardSnapshot, Stage } from '../../frontend/src/data/contracts.js';
import { candidate, candidateRef, proposal, verificationRecord } from './artifacts.js';
import { EvidenceError, invalid, maxJson, optional, parseJson, type EvidenceStorage } from './storage.js';

const idText = z.string().regex(/^[a-zA-Z0-9_.:-]{1,128}$/);
const node = z.enum(['input', 'validate', 'baseline', 'diagnosis', 'propose', 'validate-proposal', 'apply', 'verify', 'review', 'report', 'reference', 'verification']);
const checkpoint = z.object({ id: idText, createdAt: z.iso.datetime(), phase: idText,
  completedNodeIds: z.array(node).max(20), nextNodeIds: z.array(node).max(20), state: z.unknown() });
const metadata = z.object({ threadId: idText.optional(), workflowRunLineage: z.object({
  continuations: z.array(z.object({ runId: idText, checkpointId: idText })).max(32),
}).optional() });
const status = z.enum(['running', 'succeeded', 'failed', 'cancelled', 'interrupted', 'paused', 'canceled', 'pending', 'waiting', 'skipped']);
const step = z.object({ nodeId: node, status: status.optional(), startedAt: z.iso.datetime().optional(), endedAt: z.iso.datetime().nullable().optional() });
const header = z.object({ id: idText, workflowId: idText, metadata,
  run: z.object({ id: idText, output: z.unknown(), checkpoints: z.array(checkpoint).max(64), steps: z.array(step).max(64) }) });
const delta = z.object({ runId: idText, workflowId: idText, metadata: metadata.optional(), checkpoint });
const nodeContent = z.object({ content: z.unknown() });
const selectedNodes = z.object({ propose: nodeContent.optional(), verify: nodeContent.optional() });
const stateShape = z.object({ nodes: selectedNodes.optional(), steps: z.array(step).max(64).optional(),
  __omegaCheckpointDelta: z.object({ v: z.literal(1), baseId: idText, nodesDelta: selectedNodes,
    removedNodes: z.array(node).max(20).optional(), stepsBaseCount: z.int().nonnegative(), stepsDelta: z.array(step).max(64),
  }).optional(),
});

// Restore only the allowlisted nodes and step metadata needed by the dashboard.
function checkpointProjection(saved: z.output<typeof checkpoint>[]) {
  let previous: string | undefined;
  let nodes: z.output<typeof selectedNodes> = {};
  let steps: z.output<typeof step>[] = [];
  for (const cp of saved) {
    if (cp.state === undefined || cp.state === null) { previous = undefined; continue; }
    const state = stateShape.parse(cp.state);
    const patch = state.__omegaCheckpointDelta;
    if (patch) {
      if (patch.baseId !== previous || patch.stepsBaseCount > steps.length) throw invalid();
      for (const key of ['propose', 'verify'] as const) if (patch.removedNodes?.includes(key)) delete nodes[key];
      nodes = { ...nodes, ...patch.nodesDelta };
      steps = [...steps.slice(0, patch.stepsBaseCount), ...patch.stepsDelta];
      if (steps.length > 64) throw invalid();
    } else {
      nodes = state.nodes ?? {};
      steps = state.steps ?? [];
    }
    previous = cp.id;
  }
  return { nodes, steps };
}
const persistedOutput = z.object({ verification: z.unknown() });

export async function workflow(storage: EvidenceStorage, thread: string, kind: 'omega-workflows' | 'omega-repairs') {
  const raw = await storage.db(['runtime', kind, thread, 'runs.sqlite'], (db) => {
    // The header and delta rows must come from one SQLite snapshot, even during a live run.
    db.exec('BEGIN');
    try {
      const rows = db.prepare(`SELECT id, status, CASE WHEN length(CAST(payload_json AS BLOB)) <= ? THEN payload_json END AS payload
        FROM omega_workflow_runs LIMIT 2`).all(maxJson);
      if (!rows.length) throw new EvidenceError(404, 'evidence_not_found');
      if (rows.length !== 1) throw invalid();
      const row = rows[0]!;
      const size = db.prepare(`SELECT count(*) AS entries, coalesce(sum(length(CAST(payload_json AS BLOB))), 0) AS bytes
        FROM omega_workflow_run_checkpoints WHERE run_id = ?`).get(row.id!);
      if (Number(size?.entries) > 64 || Number(size?.bytes) > maxJson) throw new EvidenceError(413, 'evidence_too_large');
      const records = db.prepare(`SELECT checkpoint_id, CASE WHEN length(CAST(payload_json AS BLOB)) <= ? THEN payload_json END AS payload
        FROM omega_workflow_run_checkpoints WHERE run_id = ? ORDER BY seq LIMIT 65`).all(512 * 1024, row.id!);
      if (row.payload === null || records.length > 64 || records.some((entry) => entry.payload === null)) throw new EvidenceError(413, 'evidence_too_large');
      return { row, records };
    } finally { db.exec('ROLLBACK'); }
  });
  const record = header.parse(parseJson(raw.row.payload));
  const expected = kind === 'omega-repairs' ? 'notification-repair-v1' : 'notification-reliability-rehearsal';
  if (record.id !== raw.row.id || record.run.id !== record.id || record.metadata.threadId !== thread || record.workflowId !== expected) throw invalid();
  const deltas = raw.records.map((entry) => {
    const value = delta.parse(parseJson(entry.payload));
    if (value.runId !== record.id || value.workflowId !== record.workflowId || value.checkpoint.id !== entry.checkpoint_id ||
        (value.metadata?.threadId !== undefined && value.metadata.threadId !== thread)) throw invalid();
    return value;
  });
  const saved = [...new Map([...record.run.checkpoints, ...deltas.map((item) => item.checkpoint)].map((item) => [item.id, item])).values()];
  const lineage = [...deltas].reverse().find((item) => item.metadata?.workflowRunLineage)?.metadata?.workflowRunLineage ?? record.metadata.workflowRunLineage;
  const checkpoints = saved.map(({ id, createdAt, phase, completedNodeIds, nextNodeIds }) => ({ id, createdAt, phase, completedNodeIds, nextNodeIds }));
  const recordedStatus = status.parse(raw.row.status);
  const exposedStatus = recordedStatus === 'failed' && checkpoints.at(-1)?.phase === 'after_superstep' ? 'checkpointed' : recordedStatus;
  return { original: record.id, status: exposedStatus, checkpoints, continuations: lineage?.continuations ?? [],
    steps: record.run.steps, saved, output: record.run.output };
}

const repairStages = ['input', 'validate', 'baseline', 'diagnosis', 'propose', 'validate-proposal', 'apply', 'verify', 'review', 'report'] as const;
export async function readRepair(storage: EvidenceStorage, id: string) {
  const run = await workflow(storage, id, 'omega-repairs');
  const latest = run.checkpoints.at(-1);
  const projected = checkpointProjection(run.saved);
  const ref = projected.nodes.propose ? candidateRef.parse(projected.nodes.propose.content) : null;
  if (latest?.completedNodeIds.includes('propose') && !ref) throw invalid();
  if (ref) await proposal(storage, ref.proposalId, ref.sha256);
  const artifact = ref && latest?.completedNodeIds.includes('apply') ? await candidate(storage, ref.proposalId) : null;
  const recorded = persistedOutput.safeParse(run.output);
  const verify = recorded.success && recorded.data.verification !== undefined ? recorded.data.verification : projected.nodes.verify?.content;
  const verification = verify === undefined ? null : verificationRecord.parse(verify);
  if (verification && (!artifact || verification.candidateId !== artifact.id ||
      verification.originalSourceSha256 !== artifact.fingerprints[0]?.digest || verification.candidateSourceSha256 !== artifact.fingerprints[1]?.digest)) throw invalid();
  const checks: Check[] = verification ? [
    { name: 'Candidate verification', result: verification.verdict, status: verification.verdict === 'PASS' ? 'verified' : 'failed' },
    ...verification.regressionResults.map(({ name, passed }): Check => ({ name, result: passed ? 'Pass' : 'Fail', status: passed ? 'verified' : 'failed' })),
  ] : [];
  const stages: Stage[] = repairStages.map((name) => {
    const step = (run.steps.length ? run.steps : projected.steps).slice().reverse().find((value) => value.nodeId === name);
    const elapsedSeconds = step?.startedAt && step.endedAt ? (Date.parse(step.endedAt) - Date.parse(step.startedAt)) / 1000 : null;
    return { name, agent: name === 'diagnosis' ? 'Omega · Diagnosis' : name === 'review' ? 'Omega · Verification review' : name === 'propose' ? 'Tirion · Proposal' : 'Workflow',
      status: step?.status === 'failed' ? 'failed' : latest?.completedNodeIds.includes(name) || step?.status === 'succeeded' ? 'verified' :
        step?.status === 'running' ? 'running' : 'neutral', elapsedSeconds };
  });
  const recovery: DashboardSnapshot['recoveries'][number] | null = latest ? {
    checkpoint: latest.id, persistedAt: latest.createdAt, original: run.original, resumed: run.continuations.at(-1)?.runId ?? null,
    completed: latest.completedNodeIds, remaining: repairStages.filter((stage) => !latest.completedNodeIds.includes(stage)),
    history: run.checkpoints.map((cp) => ({ time: cp.createdAt, detail: `${cp.phase} · ${cp.id}` +
      run.continuations.filter((continuation) => continuation.checkpointId === cp.id).map(({ runId }) => ` · continued as ${runId}`).join('') })),
  } : null;
  return { id, original: run.original, status: run.status, stages, checks, verification, recovery,
    checkpoints: run.checkpoints, continuations: run.continuations, candidate: artifact };
}
