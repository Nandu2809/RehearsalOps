import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { createTirionAdapter } from "../integrations/tirion/index.js";
import { repairProposalOutputSchema } from "../repair/proposal.js";
import { inspectRepairWorkflow, resumeRepairWorkflow, startRepairWorkflow } from "./repair-workflow.js";

async function main() {
  const args = process.argv.slice(2);
  const [command, id] = args;
  const workspace = fileURLToPath(new URL("../../", import.meta.url));
  if (command === "inspect" && id && args.length === 2) {
    console.log(JSON.stringify(await inspectRepairWorkflow(workspace, id), null, 2));
    return;
  }
  if (!(command === "start" && args.length === 1) && !(command === "resume" && id && args.length === 2)) {
    throw new Error("Usage: npm run omega:repair -- start | inspect <id> | resume <id>");
  }
  const executablePath = process.env.REHEARSALOPS_TIRION_EXECUTABLE;
  if (!executablePath) throw new Error("Set REHEARSALOPS_TIRION_EXECUTABLE to the trusted installed executable");
  const adapter = createTirionAdapter({ executablePath, workingDirectory: workspace, outputSchema: repairProposalOutputSchema });
  const runId = id ?? randomUUID();
  console.error(`repairRunId=${runId}`);
  const host = { workspace, propose: adapter.run };
  const report = command === "start" ? await startRepairWorkflow(host, runId) : await resumeRepairWorkflow(host, runId);
  console.log(JSON.stringify(report, null, 2));
  if (!report.repairVerified) process.exitCode = 1;
}

await main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Repair workflow failed");
  process.exitCode = 1;
});
