import {
  createOllamaChatProvider,
  runAgent,
  tool,
} from "@future-agi/omega-core";

import { defectiveNotificationWorker } from "../engine/notification-worker.js";
import { runNotificationRehearsal } from "../engine/rehearsal.js";

const toolName = "run_notification_rehearsal";
const timeoutMs = 120_000;

async function main(): Promise<void> {
  const provider = createOllamaChatProvider({
    model: "qwen3:1.7b",
    baseUrl: "http://localhost:11434",
    numCtx: 4096,
    think: false,
    totalTimeoutMs: timeoutMs,
  });

  const rehearsalResults: ReturnType<typeof runNotificationRehearsal>[] = [];
  let toolInvocationCount = 0;
  const rehearsalTool = tool({
    name: toolName,
    description: "Run a simulated notification rehearsal and return structured evidence.",
    inputSchema: {
      type: "object",
      properties: { scenarioId: { type: "string", enum: ["S01", "S02"] } },
      required: ["scenarioId"],
      additionalProperties: false,
    },
    execute: ({ scenarioId }) => {
      toolInvocationCount++;
      if (scenarioId !== "S01" && scenarioId !== "S02") {
        throw new Error("scenarioId must be S01 or S02");
      }
      const result = runNotificationRehearsal(scenarioId, defectiveNotificationWorker);
      rehearsalResults.push(result);
      return { ...result };
    },
  });

  const run = await runAgent(
    {
      name: "Notification rehearsal investigator",
      instructions: `Investigate duplicate notification delivery. Call ${toolName} once with the requested scenarioId. Do not guess the outcome.`,
      model: provider.id,
      tools: [rehearsalTool],
      toolUseBehavior: "stop_on_first_tool",
      memory: false,
    },
    "Execute notification rehearsal S01 using the tool.",
    {
      providers: [provider],
      askAgents: false,
      maxTurns: 2,
      run: { signal: AbortSignal.timeout(timeoutMs) },
    },
  );

  console.log(JSON.stringify({ toolInvocationCount, rehearsalResults }, null, 2));

  // Omega records invalid arguments as failed tool results without invoking execute.
  const failedCall = run.toolResults.find(({ ok }) => !ok);
  if (failedCall) {
    throw new Error(`Tool call failed (${failedCall.name}): ${failedCall.error ?? JSON.stringify(failedCall.content)}`);
  }
  if (toolInvocationCount === 0) {
    throw new Error(`The model did not invoke ${toolName}.`);
  }
  if (!rehearsalResults.some(({ scenarioId }) => scenarioId === "S01")) {
    throw new Error("The model did not execute the requested scenario S01.");
  }
}

main().catch((error: unknown) => {
  console.error("Omega smoke failed:", error);
  process.exitCode = 1;
});
