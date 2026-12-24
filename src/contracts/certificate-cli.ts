import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { certifyCandidate } from "./certificate.js";
import { evidenceStatus } from "./status.js";

async function main() {
  const [operation, id, contract, file, ...extra] = process.argv.slice(2);
  if (!file || extra.length !== (operation === "reverify" ? 1 : 0) ||
      !["save", "verify", "status", "reverify"].includes(operation))
    throw new Error("Usage: save|verify|status|reverify candidateId contract.json receipt.json [new-receipt.json]");
  let saved: unknown;
  if (operation !== "save") {
    saved = JSON.parse(await readFile(file, "utf8"));
    if (operation === "reverify" && (saved as any)?.evaluation?.candidateId !== id)
      throw new Error("Identity mismatch");
  }
  const receipt = await certifyCandidate(fileURLToPath(new URL("../../", import.meta.url)), id,
    JSON.parse(await readFile(contract, "utf8")));
  const previous = evidenceStatus(saved, receipt);
  if (operation === "save" || operation === "reverify") {
    await writeFile(extra[0] ?? file, JSON.stringify(receipt, null, 2), { flag: "wx" });
  } else if (previous.state !== "CURRENT" || operation === "status") {
    console.log(JSON.stringify(previous));
    process.exitCode = previous.state === "CURRENT" ? (receipt.evaluation.passed ? 0 : 1) : 2;
    return;
  }
  const { passed, checks, health, challenges } = receipt.evaluation;
  console.log(JSON.stringify({ operation, passed, checks: checks.length, faults: health.length,
    seeds: challenges.map(r => r.seed), previous: operation === "reverify" ? previous.state : undefined }));
  process.exitCode = passed ? 0 : 1;
}
await main().catch((error: NodeJS.ErrnoException) => {
  const unavailable = ["ENOENT","EPERM","EACCES"].includes(error.code ?? "");
  console.error(error.message?.startsWith("Usage:") ? error.message : JSON.stringify({
    state: unavailable ? "UNAVAILABLE" : "INVALID",
    reasons: [error.code === "EEXIST" ? "destination exists" : "check contract, candidate, receipt and destination"] }));
  process.exitCode = 2;
});
