import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { schedulerHost } from "./host.js";
import { inspectShift, runShift } from "./scheduler.js";
import { configSchema } from "./state.js";

function parseStart(args: string[]) {
  const { values } = parseArgs({ args, options: {
    offline: { type: "boolean" }, "duration-ms": { type: "string" }, "interval-ms": { type: "string" },
    "max-repair-attempts": { type: "string" }, "max-model-requests": { type: "string" },
  }, strict: true });
  const number = (value: string | undefined, fallback?: number) => value === undefined ? fallback : /^\d+$/.test(value) ? Number(value) : NaN;
  const config = configSchema.parse({
    durationMs: number(values["duration-ms"], values.offline ? 2_000 : undefined),
    intervalMs: number(values["interval-ms"], values.offline ? 500 : undefined),
    maxRepairAttempts: number(values["max-repair-attempts"], values.offline ? 0 : undefined),
    maxModelRequests: number(values["max-model-requests"], values.offline ? 0 : undefined),
  });
  if (values.offline && (config.maxRepairAttempts || config.maxModelRequests)) throw new Error("Offline mode requires zero repair and model budgets");
  return { start: config, mode: values.offline ? "offline" as const : "live" as const };
}

async function main(args: string[]) {
  const [action, id, ...extra] = args;
  const workspace = fileURLToPath(new URL("../../", import.meta.url));
  if (action === "inspect" && id && !extra.length) {
    console.log(JSON.stringify(await inspectShift(workspace, id), null, 2));
    return;
  }
  if (action !== "start" && !(action === "resume" && id && !extra.length)) {
    throw new Error("Usage: npm run nightshift -- start [--offline] [--duration-ms N] [--interval-ms N] [--max-repair-attempts N] [--max-model-requests N] | inspect <shift-id> | resume <shift-id>");
  }
  const command = action === "start" ? parseStart(args.slice(1)) : { resume: id!, mode: (await inspectShift(workspace, id!)).mode };
  const executable = command.mode === "live" ? process.env.REHEARSALOPS_TIRION_EXECUTABLE : undefined;
  if (command.mode === "live" && !executable) throw new Error("Set REHEARSALOPS_TIRION_EXECUTABLE to the trusted installed executable");
  const stop = new AbortController();
  const abort = () => stop.abort();
  process.once("SIGINT", abort);
  process.once("SIGTERM", abort);
  try {
    const shift = await runShift(workspace, schedulerHost(workspace, executable), command, stop.signal,
      (shiftId) => console.error(`shiftId=${shiftId}`));
    console.log(JSON.stringify(shift, null, 2));
    if (shift.status === "needs-inspection") process.exitCode = 1;
    else if (shift.status === "paused") process.exitCode = 130;
  } finally {
    process.off("SIGINT", abort);
    process.off("SIGTERM", abort);
  }
}

await main(process.argv.slice(2)).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Unable to run night shift");
  process.exitCode = 1;
});
