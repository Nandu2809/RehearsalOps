import {test, expect} from "vitest";
import {benchmark} from "../../src/engine/benchmark.js";
test.each(["development","evaluation"] as const)("offline %s benchmark reports actual classification counts",group => {
  const result = benchmark(group);
  expect(result.repeatable).toBe(true);
  expect(result.samples).toBe(group === "development" ? 6 : 5);
  expect(result.metrics[2]).toMatchObject({falseAccepts:0,falseRejects:0});
  expect(result.metrics[0].falseAccepts).toBeGreaterThan(0);
});
