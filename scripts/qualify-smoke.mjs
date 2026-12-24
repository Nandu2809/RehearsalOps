import assert from "node:assert/strict";
import { once } from "node:events";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { createEvidenceServer } from "../dist/src/dashboard/api.js";
import { EvidenceStorage } from "../dist/src/dashboard/storage.js";

const cwd = resolve("dist");
function run(...args) {
  return JSON.parse(execFileSync(process.execPath,args,{cwd,encoding:"utf8",timeout:90000,stdio:"pipe"}));
}
const doctor = run("src/reliability-cli.js","doctor");
assert.equal(doctor.passed,true);
assert.equal(doctor.health.length,16);
const shift = run("src/scheduler/cli.js","start","--offline","--duration-ms","2000","--interval-ms","500");
assert.equal(shift.status,"completed");
assert.equal(shift.mode,"offline");
assert.ok(shift.cycles.length > 0 && shift.cycles.every(c=>!c.repair));
const restored = run("src/scheduler/cli.js","inspect",shift.id);
assert.deepEqual(restored,shift);
const server = createEvidenceServer(await EvidenceStorage.open(cwd));
server.listen(0,"127.0.0.1");
await once(server,"listening");
try {
  const get = (path,method="GET") => fetch("http://127.0.0.1:"+server.address().port+"/api/"+path,
    {method,signal:AbortSignal.timeout(5000)});
  assert.deepEqual(await (await get("health")).json(),{status:"ok",readOnly:true});
  assert.ok((await (await get("shifts")).json()).shifts.some(s=>s.id===shift.id));
  assert.equal((await get("shifts","POST")).status,405);
  for (const suffix of ["","/report","/report-markdown","/report-log"]) {
    const response=await get("shifts/"+shift.id+suffix);
    assert.equal(response.status,200);
    const body=await response.text();
    assert.ok(body.length>0);
    if (suffix==="/report") assert.equal(JSON.parse(body).shiftId,shift.id);
  }
} finally {
  server.close();
  server.closeAllConnections();
}
const demo = run("src/reliability-cli.js","demo");
assert.equal(demo.status.state,"CURRENT");
assert.equal(demo.status.passed,true);
assert.equal(demo.modelRequests,0);
assert.equal(demo.release,"BLOCKED");
assert.equal(demo.detected,6);
assert.equal(demo.worlds,11);
const saved = JSON.parse(await readFile(resolve(cwd,demo.file),"utf8"));
assert.equal(saved.evaluation.passed,true);
console.log("SMOKE "+JSON.stringify({health:doctor.health.length,cycles:shift.cycles.length,restored:true,
  readOnly:true,reportExports:3,fixture:demo.status.state,modelRequests:demo.modelRequests}));
