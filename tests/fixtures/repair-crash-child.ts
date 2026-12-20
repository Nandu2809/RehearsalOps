import { registerHooks } from "node:module";
const root = new URL("../../", import.meta.url).href;
registerHooks({ resolve(specifier, context, next) {
  if (context.parentURL && specifier.startsWith(".") && specifier.endsWith(".js")) {
    const url = new URL(specifier, context.parentURL).href;
    if (url.startsWith(`${root}src/`) || url === `${root}tests/fixtures/mock-repair.js`) return next(url.replace(/\.js$/, ".ts"), context);
  }
  return next(specifier, context);
} });
const { startRepairWorkflow } = await import("../../src/orchestrator/repair-workflow.js");
const { mockProvider, mockProposal } = await import("./mock-repair.js");
const [workspace, id, mode] = process.argv.slice(2);
async function hold(): Promise<never> {
  process.send?.("ready");
  const timer = setInterval(() => {}, 1_000);
  try { await new Promise<never>(() => {}); } finally { clearInterval(timer); }
  throw new Error("unreachable");
}
try {
  await startRepairWorkflow({ workspace: workspace!, provider: mockProvider,
    propose: mode === "uncertain" ? hold : mockProposal,
    async onEvent(event) {
      if (mode === "recover" && event.kind === "workflow.step.started" && event.nodeId === "apply") await hold();
    },
  }, id);
  process.exit(0);
} catch (error) {
  process.send?.(error instanceof Error ? error.message : "child failure", () => process.exit(1));
}
