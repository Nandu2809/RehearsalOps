import { readFile } from "node:fs/promises";
import { writeFile } from "node:fs/promises";
import { createReceipt, verifyReceipt } from "./replay.js";
import { compileReliabilityContract } from "./reliability.js";
import { runNotificationRehearsal } from "../engine/rehearsal.js";
import { exploreNotificationWorld } from "../engine/explore.js";
import { correctedNotificationWorker, defectiveNotificationWorker } from "../engine/notification-worker.js";

try {
  const [path, fixture, seed = "1", operation, artifact, ...extra] = process.argv.slice(2);
  if (!path || extra.length || (fixture !== "defective" && fixture !== "corrected") ||
      (operation !== undefined && (!(operation === "save" || operation === "verify") || !artifact))) {
    throw new Error("Usage: contracts:rehearse <contract.json> defective|corrected [seed [save|verify receipt.json]]");
  }
  const contract = compileReliabilityContract(JSON.parse(await readFile(path, "utf8")));
  const worker = fixture === "corrected" ? correctedNotificationWorker : defectiveNotificationWorker;
  const results = contract.scenarios.map(scenario => runNotificationRehearsal(scenario, worker));
  const checks = results.flatMap(result => contract.evaluate(result));
  if (!/^\d{1,10}$/.test(seed)) throw new Error("Expected a uint32 seed");
  const challenge = exploreNotificationWorld(Number(seed), worker);
  const passed = challenge.passed && results.every(result => result.result === "PASS") && checks.every(check => check.passed);
  const evaluation = { fixture, contractDigest: contract.digest, checks, passed, results, challenge };
  if (artifact) {
    const receipt = createReceipt(evaluation);
    if (operation === "save") await writeFile(artifact, JSON.stringify(receipt, null, 2), { flag: "wx" });
    else verifyReceipt(JSON.parse(await readFile(artifact, "utf8")), receipt);
  }
  console.log(JSON.stringify(evaluation, null, 2));
  process.exitCode = passed ? 0 : 1;
} catch (error) {
  console.error(error instanceof Error ? error.message : "Contract rehearsal failed");
  process.exitCode = 2;
}
