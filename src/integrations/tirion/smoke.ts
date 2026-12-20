import { fileURLToPath } from "node:url";
import { createTirionAdapter, TirionAdapterError } from "./index.js";

const marker = "REHEARSALOPS_TIRION_ADAPTER_READY";

async function main() {
  const executablePath = process.env.REHEARSALOPS_TIRION_EXECUTABLE;
  if (!executablePath) {
    console.error("Set REHEARSALOPS_TIRION_EXECUTABLE to the trusted absolute path of the installed Tirion executable.");
    process.exitCode = 1;
    return;
  }
  const adapter = createTirionAdapter({
    executablePath,
    workingDirectory: fileURLToPath(new URL("../../../", import.meta.url)),
  });
  const controller = new AbortController();
  const cancel = () => controller.abort();
  process.once("SIGINT", cancel);
  process.once("SIGTERM", cancel);
  try {
    const { evidence } = await adapter.run(`Reply with exactly ${marker} and nothing else.`, {
      expectedAnswer: marker,
      signal: controller.signal,
    });
    console.log(JSON.stringify({ status: marker, evidence }, null, 2));
  } finally {
    process.off("SIGINT", cancel);
    process.off("SIGTERM", cancel);
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof TirionAdapterError ? error.message : "Tirion smoke failed");
  process.exitCode = 1;
});
