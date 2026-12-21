import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { verifyCandidate } from "./verify.js";

async function main() {
  const [id, ...extra] = process.argv.slice(2);
  if (!id || extra.length) throw new Error("Usage: npm run repair:verify -- <candidate-id>");
  const workspace = fileURLToPath(new URL("../../", import.meta.url));
  const report = await verifyCandidate(workspace, id);
  const reportFile = join("runtime", "repair-candidates", report.candidateId, `verification-${randomUUID()}.json`);
  await writeFile(join(workspace, reportFile), `${JSON.stringify(report, null, 2)}\n`, { flag: "wx" });
  console.log(JSON.stringify({ ...report, reportFile }, null, 2));
  if (!report.repairVerified) process.exitCode = 1;
}

await main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Candidate verification failed");
  process.exitCode = 1;
});
