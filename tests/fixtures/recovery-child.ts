import { registerHooks } from "node:module";
import type { ModelProvider } from "@future-agi/omega-core";

// Run this dedicated child with Node's TypeScript support, without a transpiler subprocess
// that could outlive the worker when the parent forcibly terminates it.
const source = new URL("../../src/", import.meta.url).href;
registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL && specifier.startsWith(".") && specifier.endsWith(".js")) {
      const target = new URL(specifier, context.parentURL);
      if (target.href.startsWith(source)) return next(target.href.replace(/\.js$/, ".ts"), context);
    }
    return next(specifier, context);
  },
});
const { resumeSavedWorkflow, startSavedWorkflow } = await import("../../src/orchestrator/durable-workflow.js");

const [mode, root, id, scenario] = process.argv.slice(2);
const provider: ModelProvider = {
  id: "mock-recovery-provider", supports: ["text"],
  async generate({ agent }) {
    process.send?.({ model: agent.name });
    return { content: `${agent.name}: deterministic mock answer` };
  },
};

try {
  const options = {
    root, provider,
    async onEvent(event: { kind: string; nodeId?: string }) {
      if (event.kind !== "workflow.step.started") return;
      process.send?.({ node: event.nodeId });
      if (mode === "crash" && event.nodeId === "verification") {
        process.send?.({ ready: true });
        // The parent sends SIGKILL after independently reading the committed checkpoint.
        const keepAlive = setInterval(() => {}, 1_000);
        try { await new Promise(() => {}); } finally { clearInterval(keepAlive); }
      }
    },
  };
  const result = mode === "resume" ? await resumeSavedWorkflow(id!, options) :
    await startSavedWorkflow(scenario!, id!, options);
  process.send?.({ result }, () => process.exit(0));
} catch (error) {
  process.send?.({ error: error instanceof Error ? error.message : String(error) }, () => process.exit(1));
}
