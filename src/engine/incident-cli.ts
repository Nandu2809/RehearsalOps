import { readFile, writeFile, readdir, lstat } from "node:fs/promises";
import { regression, reproduce } from "./incident.js";
import { join } from "node:path";

import { createHash } from "node:crypto";
const dir = "runtime";
function filename(record: ReturnType<typeof regression>) {
  const digest = createHash("sha256").update(JSON.stringify(record)).digest("hex");
  return "incident-" + record.evaluation.fingerprint + "-" + digest + ".json";
}
async function load(file: string) {
  const info = await lstat(file);
  if (!info.isFile() || info.nlink !== 1 || info.size > 65536) throw new Error();
  return JSON.parse(await readFile(file, "utf8"));
}
try {
  const [op, arg, ...rest] = process.argv.slice(2);
  if (rest.length || !arg) throw new Error();
  if (!(await lstat(dir)).isDirectory()) throw new Error();
  if (op === "record") {
    const receipt = regression(await load(arg));
    const path = join(dir, filename(receipt));
    if (!(await lstat(dir)).isDirectory()) throw new Error();
    await writeFile(path, JSON.stringify(receipt, null, 2), { flag: "wx" });
    console.log(receipt.evaluation.fingerprint);
  } else if (["reproduce", "explain", "recall"].includes(op)) {
    const files = (await readdir(dir)).filter(n => /^incident-[a-f0-9]{64}(?:-[a-f0-9]{64})?\.json$/.test(n));
    if (files.length > 100) throw new Error();
    const rows = [];
    const included = new Set<string>();
    let skipped = 0;
    for (const file of files.sort()) {
      if (op !== "recall" && file.slice(9,73) !== arg) continue;
      let result;
      try {
        const saved = await load(join(dir, file));
        result = reproduce(saved);
        if (file !== "incident-" + result.fingerprint + ".json" && file !== filename(saved)) throw new Error();
      } catch {
        skipped++;
        continue;
      }
      if (included.has(result.fingerprint)) continue;
      included.add(result.fingerprint);
      if (op === "recall" && result.event.symptom !== arg) continue;
      rows.push(op === "reproduce" ? result : { id: result.fingerprint, ...result.event,
        violations: result.violations, outcomeDifferences: result.outcomeDifferences, review:result.review,
        before: result.original.counts, after: result.corrected.counts, passed: result.passed });
      if (!result.passed) process.exitCode = 1;
    }
    if (skipped) console.error(JSON.stringify({ skipped, reason: "unavailable, stale or invalid records" }));
    if (!rows.length) throw new Error();
    console.log(JSON.stringify(rows));
  } else throw new Error();
} catch {
  console.error("No matching verified incident, invalid input, stale evidence or duplicate destination.");
  process.exitCode = 2;
}
