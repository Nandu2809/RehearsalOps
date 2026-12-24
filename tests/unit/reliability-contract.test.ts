import { expect, test } from "vitest";
import { compileReliabilityContract } from "../../src/contracts/reliability.js";
import { runNotificationRehearsal } from "../../src/engine/rehearsal.js";
import { defectiveNotificationWorker, correctedNotificationWorker } from "../../src/engine/notification-worker.js";

const specification = { version: 1, job: "notification-delivery", scenarios: ["S02"], invariants: ["no-duplicate-acceptance"] };
test("the same contract distinguishes duplicate acceptance under acknowledgement loss", () => {
  const contract = compileReliabilityContract(specification);
  expect(contract.evaluate(runNotificationRehearsal("S02", defectiveNotificationWorker))[0]?.passed).toBe(false);
  expect(contract.evaluate(runNotificationRehearsal("S02", correctedNotificationWorker))[0]?.passed).toBe(true);
  expect(() => contract.evaluate(runNotificationRehearsal("S01", correctedNotificationWorker))).toThrow("outside contract");
});
test.each([{ version: 2 }, { extra: true }, { invariants: ["arbitrary"] }, { scenarios: ["S02", "S02"] }])("rejects unsupported specification %o", change => {
  expect(() => compileReliabilityContract({ ...specification, ...change })).toThrow();
});
