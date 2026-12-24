import { strengthen } from "./challenger.js";
import { z } from "zod";
import { simulate, standard } from "./worlds.js";
import { correctedNotificationWorker, defectiveNotificationWorker, type NotificationWorker } from "./notification-worker.js";

const policy = z.strictObject({
  simulate: z.boolean(), suggest: z.boolean(), allowedProviders: z.array(z.enum(["human","coding-agent","tirion"])),
  maxRequests: z.int().min(0).max(2),
});
export const proposal = z.strictObject({
  provider: z.enum(["human","coding-agent","tirion"]),
  strategy: z.enum(["notification-key","constant-key","attempt-key","suppress-timeout","unchanged"]),
});
const intent = z.strictObject({
  objective: z.literal("prevent-duplicates"),
  preserve: z.array(z.enum(["timeout","distinct","retry-count","normal-delivery"])).min(1),
});
const strategies: Record<z.infer<typeof proposal>["strategy"], NotificationWorker> = {
  "notification-key": correctedNotificationWorker,
  "constant-key": (s,j,t) => s.deliver(j, { idempotencyKey: "constant", timeoutAfterAccept: t }),
  "attempt-key": (s,j,t) => s.deliver(j, { idempotencyKey: j.jobId, timeoutAfterAccept: t }),
  "suppress-timeout": (s,j) => correctedNotificationWorker(s,j,false),
  unchanged: defectiveNotificationWorker,
};

export async function assessProposal(config: unknown, requirements: unknown, source: unknown,
  request?: () => Promise<unknown>) {
  const permissions = policy.parse(config);
  const changeIntent = intent.parse(requirements);
  if (!permissions.simulate) throw new Error("Simulation denied");
  let submitted = source;
  if (request) {
    if (!permissions.suggest || permissions.maxRequests < 1 || !permissions.allowedProviders.includes("coding-agent"))
      throw new Error("Proposal request denied");
    submitted = await request();
  }
  const candidate = proposal.parse(submitted);
  if (!permissions.allowedProviders.includes(candidate.provider) || (request && candidate.provider !== "coding-agent"))
    throw new Error("Provider denied");
  const worlds = simulate(standard, () => strategies[candidate.strategy]);
  const strengthening = strengthen(strategies[candidate.strategy]);
  const baseline = simulate(standard, () => defectiveNotificationWorker);
  const world = (name: string) => worlds.find(w => w.model === name)!;
  const preserved = {
    timeout: world("acknowledgement-timeout").semantics,
    distinct: worlds.every(w => w.counts.every(n => n === 1)),
    "retry-count": worlds.every(w => w.trace.every(t => t.calls === 1)),
    "normal-delivery": world("normal").passed,
  };
  const violations = changeIntent.preserve.filter(key => !preserved[key]);
  // Claims depend only on measured outcomes. A lost acknowledgement is not
  // required for duplication if the no-timeout control already reproduces it.
  const duplicate = baseline.find(w => w.model === "duplicate-delivery")!;
  const stable = simulate(standard, () => correctedNotificationWorker).find(w => w.model === "duplicate-delivery")!;
  const claims = [
    { claim: "acknowledgement loss is necessary", supported: duplicate.counts.some(n => n > 1) ? false : null,
      control: duplicate.counts },
    { claim: "stable notification keys remove duplicates", supported: duplicate.counts.some(n => n > 1) && stable.passed,
      control: duplicate.counts, experiment: stable.counts },
  ];
  return { candidate, changeIntent, strengthening, requests: request ? 1 : 0, claims, violations,
    failed: worlds.filter(w => !w.passed).map(w => w.model), passed: strengthening.passed && !violations.length && worlds.every(w => w.passed) };
}
