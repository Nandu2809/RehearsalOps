import { test, expect, vi } from "vitest";
import { assessProposal } from "../../src/engine/assessment.js";
const policy = { simulate:true, suggest:true, allowedProviders:["coding-agent","human"], maxRequests:1 };
const intent = { objective:"prevent-duplicates", preserve:["timeout","distinct"] };
const candidate = { provider:"coding-agent", strategy:"notification-key" };
test("claims require controls and the author cannot change acceptance", async () => {
  for (const provider of policy.allowedProviders) {
    const result = await assessProposal(policy,intent,{ ...candidate, provider });
    expect(result.passed).toBe(true);
    expect(result.claims.map(c => c.supported)).toEqual([false,true]);
  }
  const changed = await assessProposal(policy,intent,{ ...candidate, strategy:"suppress-timeout" });
  expect(changed.violations).toEqual(["timeout"]);
  expect(changed.passed).toBe(false);
});
test("mandatory checks survive weaker intent", async () => {
  expect((await assessProposal(policy,{...intent,preserve:["timeout"]},{ ...candidate, strategy:"constant-key" })).passed).toBe(false);
});
test("reject unauthorized requests before invocation", async () => {
  const call = vi.fn(async () => candidate);
  for (const edit of [{maxRequests:0},{suggest:false},{simulate:false},{allowedProviders:[]}])
    await expect(assessProposal({...policy,...edit},intent,null,call)).rejects.toThrow("denied");
  expect(call).not.toHaveBeenCalled();
  expect((await assessProposal(policy,intent,null,call)).requests).toBe(1);
  expect(call).toHaveBeenCalledTimes(1);
});
