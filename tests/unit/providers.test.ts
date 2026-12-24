import { expect, test, vi } from "vitest";
import { assessmentSession, notificationIntent, type StrategyProvider } from "../../src/reliability-sdk.js";
const config = {maxRequests:1, timeoutMs:1000,maxOutputBytes:512,permitted:["human","coding-agent","tirion"]};
const create = (origin:StrategyProvider["origin"]):StrategyProvider => ({
  version:1,origin,async submit({intentDigest}) {
    return JSON.stringify({version:1,intentDigest,proposal:{provider:origin,strategy:"notification-key"}});
  },
});
test.each(config.permitted)("same mandatory checks for %s",async name => {
  const session = assessmentSession(config,notificationIntent().intent);
  const provider = create(name as StrategyProvider["origin"]);
  const first = session.run(provider);
  await expect(session.run(provider)).rejects.toThrow("budget");
  expect((await first).result.strengthening.passed).toBe(true);
  expect(session.history()).toEqual([{origin:name,attempt:1,outcome:"accepted"}]);
});
test("invalid, misleading and oversize returns cannot authorize a proposal",async () => {
  for (const raw of ["sensitive text","x".repeat(513),JSON.stringify({version:1,intentDigest:"mismatch"})]) {
    const session = assessmentSession(config,notificationIntent().intent);
    await expect(session.run({...create("human"),submit:async()=>raw})).rejects.toThrow("invalid-result");
    expect(session.history()[0].outcome).toBe("invalid-result");
  }
});
test("timeout is uncertain and consumes the reservation",async () => {
  vi.useFakeTimers();
  try {
    const session = assessmentSession(config,notificationIntent().intent);
    const check = expect(session.run({...create("human"),submit:()=>new Promise(()=>{})})).rejects.toThrow("uncertain");
    await vi.advanceTimersByTimeAsync(1001);
    await check;
    await expect(session.run(create("human"))).rejects.toThrow("budget");
  } finally { vi.useRealTimers(); }
});
