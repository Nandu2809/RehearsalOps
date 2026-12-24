import { test, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { regression } from "../../src/reliability-sdk.js";

test("recording a new incident revision preserves stale history and ignores unrelated invalid data", async () => {
  const dir = await mkdtemp(join(tmpdir(), "incident-test-"));
  try {
    await mkdir(join(dir,"runtime"));
    const fixture = resolve("tests/fixtures/incident.json");
    const receipt = regression({model:"acknowledgement-timeout",seed:42,symptom:"duplicate"});
    const id = receipt.evaluation.fingerprint;
    const run = (...args: string[]) => execFileSync(process.execPath, ["--import", import.meta.resolve("tsx"),
      resolve("src/engine/incident-cli.ts"), ...args], { cwd:dir, encoding:"utf8", stdio:"pipe" });
    await writeFile(join(dir,"runtime","incident-" + id + ".json"), JSON.stringify({...receipt, nodeVersion:"old"}));
    expect(() => run("explain",id)).toThrow();
    expect(run("record",fixture).trim()).toBe(id);
    expect(JSON.parse(run("recall","duplicate"))).toMatchObject([{id,passed:true}]);
    expect(() => run("record",fixture)).toThrow();
  } finally { await rm(dir,{recursive:true,force:true}); }
}, 15000);
