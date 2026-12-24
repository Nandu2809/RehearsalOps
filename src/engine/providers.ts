import { z } from "zod";
import { assessProposal, proposal } from "./assessment.js";
import { compileIntent } from "./intent.js";

const settings = z.strictObject({
  maxRequests:z.int().min(0).max(10), timeoutMs:z.int().min(1).max(90000),
  maxOutputBytes:z.int().min(32).max(8192),
  permitted:z.array(z.enum(["human","tirion","coding-agent"])).max(3),
});
export interface StrategyProvider {
  version:1;
  origin:"human"|"tirion"|"coding-agent";
  submit(input:{intentDigest:string, signal:AbortSignal}):Promise<string>;
}
export function assessmentSession(configuration:unknown, approvedIntent:unknown) {
  const limits = settings.parse(configuration);
  const { digest } = compileIntent(approvedIntent);
  let calls = 0;
  const history: { origin:string, attempt:number, outcome:string }[] = [];
  return {
    history: () => history.map(r => ({ ...r })),
    async run(provider:StrategyProvider, signal?:AbortSignal) {
      const { version, origin } = provider;
      if (version !== 1 || !limits.permitted.includes(origin)) throw new Error("Provider not authorized");
      signal?.throwIfAborted();
      if (calls >= limits.maxRequests) throw new Error("Session budget exhausted");
      const entry = { origin, attempt: ++calls, outcome:"uncertain" };
      history.push(entry);
      const controller = new AbortController();
      const bounded = signal ? AbortSignal.any([controller.signal,signal]) : controller.signal;
      const timer = setTimeout(() => controller.abort(),limits.timeoutMs);
      let abort!: () => void;
      try {
        const cancelled = new Promise<never>((_,reject) => {
          abort = () => reject(new Error("Provider interrupted"));
          bounded.addEventListener("abort",abort,{once:true});
        });
        const raw = await Promise.race([provider.submit({intentDigest:digest, signal:bounded}),cancelled]);
        bounded.throwIfAborted();
        entry.outcome = "invalid-result";
        if (typeof raw !== "string" || Buffer.byteLength(raw) > limits.maxOutputBytes) throw new Error();
        const response = z.strictObject({version:z.literal(1),intentDigest:z.literal(digest),proposal}).parse(JSON.parse(raw));
        if (response.proposal.provider !== origin) throw new Error();
        const result = await assessProposal({simulate:true,suggest:false,allowedProviders:[origin],maxRequests:0},
          {objective:"prevent-duplicates",preserve:["normal-delivery","distinct","timeout","retry-count"]},response.proposal);
        entry.outcome = result.passed ? "accepted" : "rejected";
        return { intentDigest:digest, attempt:entry.attempt, result };
      } catch {
        throw new Error("Strategy provider: " + entry.outcome);
      } finally {
        clearTimeout(timer);
        bounded.removeEventListener("abort",abort);
      }
    },
  };
}
