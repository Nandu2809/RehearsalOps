import { assessProposal } from "./assessment.js";
import { readFile } from "node:fs/promises";
import { z } from "zod";
try {
  const data = z.strictObject({ policy: z.unknown(), intent: z.unknown(), proposals: z.array(z.unknown()).min(1).max(10) })
    .parse(JSON.parse(await readFile(process.argv[2], "utf8")));
  const results = [];
  for (const proposal of data.proposals) results.push(await assessProposal(data.policy, data.intent, proposal));
  console.log(JSON.stringify(results));
  if (results.some(r => !r.passed)) process.exitCode = 1;
} catch {
  console.error("Invalid or unauthorized proposal assessment");
  process.exitCode = 2;
}
