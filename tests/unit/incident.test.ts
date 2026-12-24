import { test, expect } from "vitest";
import { regression, reproduce } from "../../src/engine/incident.js";
const event = { model: "acknowledgement-timeout", seed: 42, symptom: "duplicate" };
test("only reproducible sanitized incidents enter memory", () => {
  expect(() => regression({ ...event, email: "private" })).toThrow();
  expect(() => regression({ ...event, model: "normal" })).toThrow("not reproduced");
  const receipt = regression(event);
  expect(reproduce(receipt).corrected.counts).toEqual([1,1]);
  receipt.evaluation.original.counts[0] = 1;
  expect(() => reproduce(receipt)).toThrow("differs");
});
test("changed environment invalidates recorded verdict", () => {
  const receipt = regression(event);
  receipt.nodeVersion = "different";
  expect(() => reproduce(receipt)).toThrow("differs");
});

import { reviewedRegression } from "../../src/engine/incident.js";
test("lost delivery reproduces separately and can only be promoted by a matching host decision", () => {
  const receipt = regression({...event,pattern:"constant-key",symptom:"lost-delivery"});
  expect(receipt.evaluation.original.counts).toEqual([1,0]);
  expect(receipt.evaluation.review).toBe("pending");
  const decision = { fingerprint:receipt.evaluation.fingerprint, decision:"accept", reviewerReference:"test-only" };
  expect(reviewedRegression(receipt,decision).contract?.failure_models).toEqual([event.model]);
  expect(reviewedRegression(receipt,{...decision,decision:"reject"}).contract).toBeNull();
  expect(() => reviewedRegression(receipt,{...decision,fingerprint:"wrong"})).toThrow();
  expect(() => regression({...event,decision})).toThrow();
});
test("unexpected acknowledgment requires an observed outcome difference", () => {
  expect(() => regression({...event,symptom:"unexpected-outcome"})).toThrow("not reproduced");
  const record = regression({...event,pattern:"suppressed-timeout",symptom:"unexpected-outcome"});
  expect(record.evaluation.outcomeDifferences).toHaveLength(2);
});
