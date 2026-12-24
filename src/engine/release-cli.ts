import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { releaseGate } from "./release.js";
try {
  const [id, contract, receipt, ...rest] = process.argv.slice(2);
  if (!receipt || rest.length) throw new Error();
  const read = async (path: string) => JSON.parse(await readFile(path,"utf8"));
  const result = await releaseGate(fileURLToPath(new URL("../../",import.meta.url)),id,await read(contract),await read(receipt));
  console.log(JSON.stringify(result));
  process.exitCode = result.verdict === "PASS" ? 0 : 1;
} catch {
  console.error(JSON.stringify({verdict:"BLOCKED", reason:"Candidate, contract or receipt unavailable or invalid"}));
  process.exitCode = 2;
}
