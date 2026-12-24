import { correctedNotificationWorker as fixed, defectiveNotificationWorker as broken, type NotificationWorker } from "./notification-worker.js";
import { runNotificationRehearsal } from "./rehearsal.js";
import { simulate, standard } from "./worlds.js";
import { strengthen } from "./challenger.js";
import { isDeepStrictEqual } from "node:util";

type Case = { name:string, valid:boolean, worker:NotificationWorker };
const development: Case[] = [
  { name:"known-good",valid:true,worker:fixed },
  { name:"duplicate",valid:false,worker:broken },
  { name:"false-ack",valid:false,worker:() => {} },
  { name:"swallowed-timeout",valid:false,worker:(s,j) => fixed(s,j,false) },
  { name:"constant-key",valid:false,worker:(s,j,t) => s.deliver(j,{idempotencyKey:"one",timeoutAfterAccept:t}) },
  { name:"attempt-key",valid:false,worker:(s,j,t) => s.deliver(j,{idempotencyKey:j.jobId,timeoutAfterAccept:t}) },
];
const evaluation: Case[] = [
  { name:"scoped-key",valid:true,worker:(s,j,t) => s.deliver(j,{idempotencyKey:"v3/"+j.notificationId,timeoutAfterAccept:t}) },
  { name:"normalized-key",valid:false,worker:(s,j,t) => s.deliver(j,{idempotencyKey:j.notificationId.normalize(),timeoutAfterAccept:t}) },
  { name:"suffix-only",valid:false,worker:(s,j,t) => s.deliver(j,{idempotencyKey:j.notificationId.slice(-8),timeoutAfterAccept:t}) },
  { name:"job-rewrite",valid:false,worker:(s,j,t) => fixed(s,{...j,jobId:"always"},t) },
  { name:"zero-id-dropped",valid:false,worker:(s,j,t) => { if (j.notificationId !== "0") fixed(s,j,t); } },
];
export function benchmark(group: "development" | "evaluation") {
  const cases = group === "development" ? development : evaluation;
  const start = performance.now();
  function execute() {
    return cases.map(({name,valid,worker}) => {
      const single = runNotificationRehearsal("S01",worker).result === "PASS";
      const pair = single && runNotificationRehearsal("S02",worker).result === "PASS";
      const independent = pair && simulate(standard, () => worker).every(w => w.passed) && strengthen(worker).passed;
      return {name,valid,single,pair,independent};
    });
  }
  const rows = execute();
  const repeatable = isDeepStrictEqual(rows,execute());
  const bad = rows.filter(r => !r.valid).length;
  const metrics = (["single","pair","independent"] as const).map(method => {
    const falseAccepts = rows.filter(r => !r.valid && r[method]).length;
    const falseRejects = rows.filter(r => r.valid && !r[method]).length;
    return { method, falseAccepts, falseRejects, falseAcceptanceRate:falseAccepts/bad,
      falseRejectionRate:falseRejects/(rows.length-bad) };
  });
  return {group, samples:rows.length, bad, rows, metrics, repeatable, modelRequests:0,
    elapsedMs:Math.round(performance.now()-start), passed:repeatable && rows.every(r => r.independent === r.valid)};
}
