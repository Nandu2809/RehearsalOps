import { randomUUID } from "node:crypto";
import { mkdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  createWorkflowCheckpointer, FileOmegaDurableTaskJournalStore, SqliteWorkflowRunStore,
  WORKFLOW_CHECKPOINT_RUNNING_METADATA_KEY, workflowRunCheckpoint, workflowRunContinuations,
  type AgentWorkflowStreamEventHandler, type WorkflowRunRecord,
} from "@future-agi/omega-core";
import { z } from "zod";

import {
  rehearsalModel, rehearsalWorkflowId, runRehearsalWorkflow, stepIds, workflowRuntimeDirectory,
  type RehearsalWorkflowOptions,
} from "./rehearsal-workflow.js";

const scenario = z.enum(["S01", "S02"]);
const storageId = z.uuid();
// Bump on changes to prompts, tools, provider config, or checkpoint format. Omega also checks the graph fingerprint.
const revision = "rehearsal-v1/omega-1.8.0";
const numCtx = 4096;

interface SavedWorkflowOptions extends Omit<RehearsalWorkflowOptions, "numCtx"> {
  root?: string;
  onEvent?: AgentWorkflowStreamEventHandler;
}

function location(id: string, options: SavedWorkflowOptions) {
  return join(options.root ?? workflowRuntimeDirectory, storageId.parse(id));
}

async function requireStore(directory: string) {
  const file = join(directory, "runs.sqlite");
  const info = await stat(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
  });
  if (!info?.isFile() || info.size === 0) throw new Error("No saved workflow checkpoint found");
  return file;
}

// A separate database holds only the OS-backed writer lock. The checkpoint and journal
// writers must be able to commit independently. SQLite releases the lock on process death.
export async function exclusively<T>(directory: string, body: () => Promise<T>): Promise<T> {
  const lock = new DatabaseSync(join(directory, "execution-lock.sqlite"));
  try {
    try {
      lock.exec("BEGIN IMMEDIATE");
    } catch (error) {
      if ((error as { errcode?: number }).errcode === 5) {
        throw new Error("Saved workflow is already executing", { cause: error });
      }
      throw error;
    }
    return await body();
  } finally {
    lock.close();
  }
}

export async function withStore<T>(file: string, body: (store: SqliteWorkflowRunStore) => Promise<T>, existing = false) {
  if (existing) {
    const probe = new DatabaseSync(file, { readOnly: true });
    try {
      if (probe.prepare("PRAGMA quick_check(1)").get()?.quick_check !== "ok") {
        throw new Error("Corrupted workflow database");
      }
    } finally {
      probe.close();
    }
  }
  const store = await SqliteWorkflowRunStore.open(file);
  try {
    return await body(store);
  } finally {
    store.close();
  }
}

function readIdentity(record: WorkflowRunRecord) {
  const input = z.object({ scenarioId: scenario }).strict().safeParse(record.input.input);
  const compatibility = z.object({ revision: z.literal(revision), provider: z.string(), numCtx: z.literal(numCtx) })
    .safeParse(record.input.metadata?.rehearsal);
  if (record.workflowId !== rehearsalWorkflowId || !compatibility.success) {
    throw new Error("Incompatible saved workflow");
  }
  if (!input.success || record.run.checkpoints.length === 0 || record.run.id !== record.id) {
    throw new Error("Invalid saved workflow checkpoint");
  }
  return { scenarioId: input.data.scenarioId, provider: compatibility.data.provider };
}

async function readRecord(store: SqliteWorkflowRunStore, id: string) {
  const records = await store.listByThread(id, { limit: 2 });
  if (records.length !== 1) throw new Error("Missing or ambiguous saved workflow checkpoint");
  return records[0]!;
}

function assertResumable(record: WorkflowRunRecord, scenarioId: string) {
  if (record.status === "succeeded") throw new Error("Saved workflow already succeeded");
  const latest = record.run.checkpoints.at(-1);
  if (latest?.phase !== "after_superstep" || typeof record.metadata?.[WORKFLOW_CHECKPOINT_RUNNING_METADATA_KEY] !== "string") {
    throw new Error("Saved workflow has no interrupted execution to resume");
  }
  const count = latest.superstep + 1;
  if (count === stepIds.length && latest.nextNodeIds.length === 0) {
    throw new Error("All workflow nodes already completed; refusing to replay the report node");
  }
  const expected = stepIds.slice(0, count);
  if (!Number.isInteger(count) || count < 1 || count >= stepIds.length ||
      latest.nextNodeIds.length !== 1 || latest.nextNodeIds[0] !== stepIds[count] ||
      latest.completedNodeIds.length !== count || !expected.every((id) => latest.completedNodeIds.includes(id)) ||
      workflowRunCheckpoint(record, "latest").id !== latest.id) {
    throw new Error("Invalid saved workflow frontier");
  }
  const snapshot = z.object({
    input: z.object({ scenarioId: scenario }),
    nodes: z.record(z.string(), z.unknown()),
    steps: z.array(z.object({ nodeId: z.string(), status: z.literal("succeeded") })),
    toolJournalRunId: z.string().min(1),
  }).safeParse(latest.state);
  if (!snapshot.success || snapshot.data.input.scenarioId !== scenarioId || snapshot.data.steps.length !== count ||
      !expected.every((id, i) => snapshot.data.steps[i]?.nodeId === id && Object.hasOwn(snapshot.data.nodes, id))) {
    throw new Error("Invalid saved workflow state or scenario identity");
  }
}

async function execute(directory: string, store: SqliteWorkflowRunStore, id: string, scenarioId: string,
  options: SavedWorkflowOptions, original?: WorkflowRunRecord) {
  let actualExecutionId: string | undefined;
  const report = await runRehearsalWorkflow(scenarioId, { ...options, numCtx }, {
    threadId: id,
    checkpointer: createWorkflowCheckpointer({ store, durability: "sync", maxCheckpoints: Infinity }),
    metadata: { rehearsal: { revision, provider: options.provider?.id ?? rehearsalModel, numCtx } },
    journal: { store: new FileOmegaDurableTaskJournalStore(join(directory, "tool-journal.json")), runId: id },
    onEvent(event) {
      if (event.kind === "workflow.started") actualExecutionId = event.workflowRunId;
      return options.onEvent?.(event);
    },
  });
  return {
    ...report, checkpointId: id,
    ...(original && { runId: original.id, resumedExecutionId: actualExecutionId }),
  };
}

export async function startSavedWorkflow(scenarioId: string, id = randomUUID() as string, options: SavedWorkflowOptions = {}) {
  scenario.parse(scenarioId);
  const directory = location(id, options);
  await mkdir(options.root ?? workflowRuntimeDirectory, { recursive: true });
  await mkdir(directory); // Never replace an existing execution.
  return exclusively(directory, () => withStore(join(directory, "runs.sqlite"), (store) =>
    execute(directory, store, id, scenarioId, options)));
}

export async function resumeSavedWorkflow(id: string, options: SavedWorkflowOptions = {}) {
  const directory = location(id, options);
  const file = await requireStore(directory);
  return exclusively(directory, () => withStore(file, async (store) => {
    const record = await readRecord(store, id);
    const { scenarioId, provider } = readIdentity(record);
    if (provider !== (options.provider?.id ?? rehearsalModel)) throw new Error("Incompatible saved workflow provider");
    assertResumable(record, scenarioId);
    return execute(directory, store, id, scenarioId, options, record);
  }, true));
}

export async function inspectSavedWorkflow(id: string, options: SavedWorkflowOptions = {}) {
  const file = await requireStore(location(id, options));
  return withStore(file, async (store) => {
    const record = await readRecord(store, id);
    const { scenarioId } = readIdentity(record);
    return {
      checkpointId: id, scenarioId, runId: record.id, workflowStatus: record.status,
      continuations: workflowRunContinuations(record),
      checkpoints: record.run.checkpoints.map(({ id, phase, superstep, completedNodeIds, nextNodeIds }) =>
        ({ id, phase, superstep, completedNodeIds, nextNodeIds })),
    };
  }, true);
}
