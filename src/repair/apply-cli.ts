import { fileURLToPath } from "node:url";
import { applySavedRepairProposal, CandidateApplicationError } from "./candidate.js";

async function main() {
  const [id, ...extra] = process.argv.slice(2);
  if (!id || extra.length) {
    console.error("Usage: npm run repair:apply -- <proposal-id>");
    process.exitCode = 1;
    return;
  }
  const workspace = fileURLToPath(new URL("../../", import.meta.url));
  console.log(JSON.stringify(await applySavedRepairProposal(workspace, id), null, 2));
}

await main().catch((error: unknown) => {
  console.error(error instanceof CandidateApplicationError ? error.message : "Unable to read or write candidate artifacts");
  process.exitCode = 1;
});
