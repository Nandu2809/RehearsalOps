import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { inspectSavedWorkflow, resumeSavedWorkflow, startSavedWorkflow } from "./durable-workflow.js";
import { RehearsalWorkflowError } from "./rehearsal-workflow.js";

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const [command, value, flag, ...extra] = args;
  const usage = "Usage: npm run omega:workflow -- <S01|S02> | start <S01|S02> [--hold-before-verification] | inspect <checkpoint-id> | resume <checkpoint-id>";
  const timeout = process.env.OMEGA_WORKFLOW_TIMEOUT_MS;
  const options = { timeoutMs: timeout === undefined ? undefined : Number(timeout) };
  let result: unknown;
  if ((command === "inspect" || command === "resume") && value && args.length === 2) {
    result = command === "inspect" ? await inspectSavedWorkflow(value) : await resumeSavedWorkflow(value, options);
  } else {
    const scenarioId = command === "start" ? value : args.length === 1 ? command : undefined;
    const hold = flag === "--hold-before-verification";
    if ((scenarioId !== "S01" && scenarioId !== "S02") || extra.length || (flag !== undefined && !hold)) {
      throw new Error(usage);
    }
    const checkpointId = randomUUID();
    console.error(`checkpointId=${checkpointId}`);
    result = await startSavedWorkflow(scenarioId, checkpointId, {
      ...options,
      onEvent: hold ? async (event) => {
        if (event.kind === "workflow.step.started" && event.nodeId === "verification") {
          console.error("Recovery hold: reference checkpoint persisted; terminate this Node process now.");
          await delay(300_000);
          throw new Error("Recovery hold expired");
        }
      } : undefined,
    });
  }
  console.log(JSON.stringify(result, null, 2));
}

await main().catch((error: unknown) => {
  console.error(JSON.stringify({
    error: error instanceof Error ? error.message : String(error),
    ...(error instanceof RehearsalWorkflowError && { execution: error.execution }),
  }, null, 2));
  process.exitCode = 1;
});
