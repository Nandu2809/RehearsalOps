import type { ModelProvider, ModelRequest, ModelResponse } from "@future-agi/omega-core";
import { describe, expect, test } from "vitest";

import { correctedNotificationWorker, defectiveNotificationWorker } from "../../src/engine/notification-worker.js";
import { runNotificationRehearsal } from "../../src/engine/rehearsal.js";
import { runRehearsalWorkflow } from "../../src/orchestrator/rehearsal-workflow.js";

const diagnosis = "Duplicate delivery observed; check the idempotency key.";
const falseVerdict = "Baseline passed, reference failed, and I successfully repaired the code.";

function mockModel(answer: (request: ModelRequest) => ModelResponse = ({ agent }) => ({
  content: agent.name === "Diagnosis Agent" ? diagnosis : falseVerdict,
})) {
  const requests: ModelRequest[] = [];
  const provider: ModelProvider = {
    id: "offline-test-model",
    supports: ["text"],
    async generate(request) {
      requests.push(request);
      return answer(request);
    },
  };
  return { provider, requests };
}

function userInput(request: ModelRequest): unknown {
  const content = [...request.messages].reverse().find(({ role }) => role === "user")?.content;
  const text = typeof content === "string" ? content : content?.map((part) => part.type === "text" ? part.text : "").join("");
  return JSON.parse(text ?? "");
}

describe("Omega notification rehearsal workflow", () => {
  test.each(["S01", "S02"] as const)("%s runs the native graph and hands actual evidence to both agents", async (scenarioId) => {
    const { provider, requests } = mockModel();
    const report = await runRehearsalWorkflow(scenarioId, { provider });
    const baseline = runNotificationRehearsal(scenarioId, defectiveNotificationWorker);
    const reference = runNotificationRehearsal(scenarioId, correctedNotificationWorker);

    expect(report).toMatchObject({
      workflowStatus: "succeeded", scenarioId,
      executedStepIds: ["input", "validate", "baseline", "diagnosis", "reference", "verification", "report"],
      agentNames: { diagnosis: "Diagnosis Agent", verification: "Verification Agent" },
      baselineEvidence: baseline, referenceEvidence: reference,
      reliabilityVerdict: { baseline: "FAIL", reference: "PASS" },
      invariantViolations: { baseline: baseline.invariantViolations, reference: [] },
      modelRecommendations: { diagnosis, verification: falseVerdict },
      repairPerformed: false,
      checkpoints: { count: expect.any(Number), latest: { id: expect.any(String), phase: "finished" } },
    });
    expect(requests.map(({ agent, tools }) => [agent.name, tools])).toEqual([
      ["Diagnosis Agent", []], ["Verification Agent", []],
    ]);
    expect(userInput(requests[0]!)).toEqual(baseline);
    expect(userInput(requests[1]!)).toEqual({ scenarioId, baselineEvidence: baseline, referenceEvidence: reference, diagnosis });
  });

  test("rejects an invalid scenario in the graph before calling the model", async () => {
    const { provider, requests } = mockModel();
    await expect(runRehearsalWorkflow("S03", { provider })).rejects.toMatchObject({
      message: expect.stringContaining("validate"),
      execution: { workflowStatus: "failed", executedStepIds: ["input", "validate"] },
    });
    expect(requests).toHaveLength(0);
  });

  test("reports a provider failure and does not run subsequent steps", async () => {
    const { provider, requests } = mockModel(() => { throw new Error("offline model failure"); });
    await expect(runRehearsalWorkflow("S01", { provider })).rejects.toMatchObject({
      message: expect.stringContaining("diagnosis"),
      execution: { workflowStatus: "failed", executedStepIds: ["input", "validate", "baseline", "diagnosis"] },
    });
    expect(requests).toHaveLength(1);
  });

  test("rejects a graph that lacks a usable verification answer", async () => {
    const { provider } = mockModel(({ agent }) => ({ content: agent.name === "Diagnosis Agent" ? diagnosis : " " }));
    await expect(runRehearsalWorkflow("S02", { provider })).rejects.toThrow(/invalid or incomplete|verification/i);
  });
});
