import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createTirionAdapter, TirionAdapterError } from "../integrations/tirion/index.js";
import { generateRepairProposal, RepairProposalError, repairProposalOutputSchema } from "./proposal.js";

async function main() {
  const executablePath = process.env.REHEARSALOPS_TIRION_EXECUTABLE;
  if (!executablePath) {
    console.error("Set REHEARSALOPS_TIRION_EXECUTABLE to the trusted absolute path of the installed Tirion executable.");
    process.exitCode = 1;
    return;
  }
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const adapter = createTirionAdapter({ executablePath, workingDirectory: root, outputSchema: repairProposalOutputSchema });
  const controller = new AbortController();
  const cancel = () => controller.abort();
  process.once("SIGINT", cancel);
  process.once("SIGTERM", cancel);
  try {
    const result = await generateRepairProposal(adapter.run, controller.signal);
    const relativePath = join("runtime", "repair-proposals", `${result.proposal.proposalId}.json`);
    await mkdir(join(root, "runtime", "repair-proposals"), { recursive: true });
    await writeFile(join(root, relativePath), `${JSON.stringify(result, null, 2)}\n`, { flag: "wx" });
    console.log(JSON.stringify({ ...result, evidenceFile: relativePath }, null, 2));
  } finally {
    process.off("SIGINT", cancel);
    process.off("SIGTERM", cancel);
  }
}

await main().catch((error: unknown) => {
  console.error(error instanceof TirionAdapterError || error instanceof RepairProposalError ? error.message : "Repair proposal failed");
  process.exitCode = 1;
});
