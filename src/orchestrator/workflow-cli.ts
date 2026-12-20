import { RehearsalWorkflowError, runRehearsalWorkflow } from "./rehearsal-workflow.js";

async function main(): Promise<void> {
  const [scenarioId, ...extra] = process.argv.slice(2);
  if (!scenarioId || extra.length) throw new Error("Usage: npm run omega:workflow -- <S01|S02>");
  const context = process.env.OMEGA_WORKFLOW_NUM_CTX;
  const timeout = process.env.OMEGA_WORKFLOW_TIMEOUT_MS;
  const report = await runRehearsalWorkflow(scenarioId, {
    numCtx: context === undefined ? undefined : Number(context),
    timeoutMs: timeout === undefined ? undefined : Number(timeout),
  });
  console.log(JSON.stringify(report, null, 2));
}

main().catch((error: unknown) => {
  console.error(JSON.stringify({
    error: error instanceof Error ? error.message : String(error),
    ...(error instanceof RehearsalWorkflowError && { execution: error.execution }),
  }, null, 2));
  process.exitCode = 1;
});
