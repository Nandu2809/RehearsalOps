import { rehearseAdvisory } from "./agent-health/advisory.js";
import { readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { standard, experimentSchema, simulate } from "./engine/worlds.js";
import { correctedNotificationWorker, defectiveNotificationWorker } from "./engine/notification-worker.js";
import { benchmark } from "./engine/benchmark.js";
import { strengthen } from "./engine/challenger.js";
import { rehearseProvider } from "./agent-health/rehearse.js";

const [command,...args] = process.argv.slice(2);
const usage = "demo | init <file> | validate <file> | rehearse <file> defective|corrected | discover [root] | review [sha] | record <incident> | reproduce|explain <id> | recall <symptom> | assess <file> | certificate save|verify|status|reverify <id> <contract> <receipt> [new-file] | release <id> <contract> <receipt> | benchmark development|evaluation | doctor";
async function main() {
  if (!command || command === "--help") return console.log(usage);
  process.argv.splice(2,1);
  if (command === "demo" && !args.length) return import("../tests/fixtures/reliability-demo.js");
  if (["discover","review","record","reproduce","recall","explain"].includes(command)) {
    process.argv.splice(2,0,command);
    if (["discover","review"].includes(command)) await import("./engine/review-cli.js");
    else await import("./engine/incident-cli.js");
    return;
  }
  if (command === "certificate") return import("./contracts/certificate-cli.js");
  if (command === "release") return import("./engine/release-cli.js");
  if (command === "assess" && args.length === 1) return import("./engine/assessment-cli.js");
  if (command === "benchmark" && args.length === 1 && (args[0] === "development" || args[0] === "evaluation")) {
    const result = benchmark(args[0]);
    console.log(JSON.stringify(result));
    if (!result.passed) process.exitCode = 1;
    return;
  }
  if (command === "doctor" && !args.length) {
    const health = [...await rehearseProvider(), ...await rehearseAdvisory()];
    const passed = health.every(r => r.passed) && Number(process.versions.node.split(".")[0]) >= 24;
    console.log(JSON.stringify({node:process.version,mode:"offline",health,passed}));
    if (!passed) process.exitCode = 1;
    return;
  }
  if (command === "init" && args.length === 1) {
    await writeFile(args[0],JSON.stringify(standard,null,2)+"\n",{flag:"wx"});
    return;
  }
  if ((command === "validate" && args.length === 1) ||
      (command === "rehearse" && args.length === 2 && ["corrected","defective"].includes(args[1]))) {
    const spec = experimentSchema.parse(JSON.parse(await readFile(args[0],"utf8")));
    const digest = createHash("sha256").update(JSON.stringify(spec)).digest("hex");
    if (command === "validate") return console.log(JSON.stringify({version:spec.version,digest,models:spec.failure_models}));
    const worker = args[1] === "corrected" ? correctedNotificationWorker : defectiveNotificationWorker;
    const requested = simulate(spec, () => worker);
    const mandatory = simulate(standard, () => worker);
    const challenge = strengthen(worker);
    const passed = [...mandatory,...requested].every(r => r.passed) && challenge.passed;
    console.log(JSON.stringify({digest,requested,mandatory,challenge,passed}));
    if (!passed) process.exitCode = 1;
    return;
  }
  throw new Error();
}
await main().catch(() => { console.error("Invalid input or destination. " + usage); process.exitCode = 2; });
