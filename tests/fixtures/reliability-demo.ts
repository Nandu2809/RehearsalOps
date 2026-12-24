import { fileURLToPath } from "node:url";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { startRepairWorkflow } from "../../src/orchestrator/repair-workflow.js";
import { certifyCandidate, evidenceStatus, releaseGate } from "../../src/reliability-sdk.js";
import { mockProposal, mockProvider } from "./mock-repair.js";

const root = fileURLToPath(new URL("../../",import.meta.url));
const load = async (path: string) => JSON.parse(await readFile(join(root,path),"utf8"));
const approvedIntent = await load("reliability-contracts/intent-v1.json");
const contract = await load("reliability-contracts/notification-v2.json");
const report = await startRepairWorkflow({ workspace:root, provider:mockProvider, propose:mockProposal, approvedIntent,
  policy:{version:1,advisory:"rules",allowTirion:true,allowVerification:true,allowCandidateWrite:true,maxRequests:2} });
const id = (report.evidence as { verification:{candidateId:string} }).verification.candidateId;
const file = "runtime/" + id + ".json";
const receipt = await certifyCandidate(root,id,contract);
await writeFile(join(root,file),JSON.stringify(receipt,null,2),{flag:"wx"});
const saved = await load(file);
const replay = await certifyCandidate(root,id,contract);
const status = evidenceStatus(saved,replay);
const gate = await releaseGate(root,id,contract,saved);
const e = replay.evaluation;
console.log(JSON.stringify({mode:"offline",file,status,worlds:e.experiments.length,checks:e.checks.length,
  detected:e.strengthening.controls.filter(c => c.detected).length,schedules:e.strengthening.trials.length,
  release:gate.verdict,missing:gate.missing,modelRequests:0}));
if (status.state !== "CURRENT" || !e.passed || !report.repairVerified) process.exitCode = 1;
