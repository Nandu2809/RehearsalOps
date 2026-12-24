import { test, expect } from "vitest";
import { discover, review } from "../../src/engine/discovery.js";
test("repository discovery observes only static references and propagates impact", async () => {
  const graph = await discover("src");
  expect(graph.edges).toContainEqual({ from: "engine/notification-worker.ts", to: "contracts/notification.ts", kind: "static" });
  const result = review(graph, ["contracts/notification.ts"]);
  expect(result.affected).toContain("engine/notification-worker.ts");
  expect(result.required).toContain("replay");
  expect(review(graph, ["README.md"]).required).toEqual([]);
  expect(review(graph, ["src/auth.ts"]).required).toContain("security-review");
});

import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
test("structured discovery ignores false imports, reports scripts by name and never executes repository code", async () => {
  const dir = await mkdtemp(join(tmpdir(), "discovery-"));
  try {
    await writeFile(join(dir,"package.json"),JSON.stringify({ packageManager:"pnpm@9", dependencies:{bullmq:"1",pg:"2",express:"3"},
      scripts:{test:"private-script-value"} }));
    await writeFile(join(dir,"worker.ts"),"throw new Error('must not execute')");
    await writeFile(join(dir,"fake.js"),"// import './worker.js'");
    await writeFile(join(dir,"job.test.ts"),"import './worker.js'");
    await writeFile(join(dir,"invalid.ts"),"const = ");
    const graph = await discover(dir);
    expect(graph.observed.manifests[0]).toMatchObject({manager:"pnpm",queues:["bullmq"],stores:["pg"],frameworks:["express"],tests:["test"]});
    expect(JSON.stringify(graph)).not.toContain("private-script-value");
    expect(graph.unknown).toEqual(["invalid.ts"]);
    expect(graph.edges).toEqual([{from:"job.test.ts",to:"worker.ts",kind:"static"}]);
    expect(review(graph,["worker.ts"]).suggestedTests).toEqual(["job.test.ts"]);
  } finally { await rm(dir,{recursive:true,force:true}); }
});
