import type { NotificationWorker } from "./notification-worker.js";
import { NotificationService, TimeoutAfterAcceptError } from "./notification-service.js";

const boundaryIds = ["0", "00", "A", "a", "é", "e\u0301", "n:1", "n", "x".repeat(256), "x".repeat(257)];
export function challenge(worker: NotificationWorker, seed: number) {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new Error("Expected uint32 seed");
  let state = seed;
  const draw = () => state = (Math.imul(1664525, state) + 1013904223) >>> 0;
  const service = new NotificationService();
  const schedule = boundaryIds.flatMap((_, identity) => Array(2 + draw() % 4).fill(identity) as number[]);
  for (let i = schedule.length - 1; i > 0; --i) {
    const j = draw() % (i + 1);
    [schedule[i],schedule[j]] = [schedule[j],schedule[i]];
  }
  const seen = new Set<number>();
  const trace = [];
  for (const [step, identity] of schedule.entries()) {
    const job = { notificationId: boundaryIds[identity], orderId: "shared-" + Math.floor(identity / 2), jobId: "retry-" + step };
    const timeout = (draw() >>> 30) === 0 || step === 0;
    const expected = !seen.has(identity) && timeout ? "timeout" : "ack";
    let actual = "ack", calls = 0, preserved = true;
    try {
      worker({ deliver(value, options) {
        calls++;
        preserved &&= value.notificationId === job.notificationId && value.orderId === job.orderId && value.jobId === job.jobId;
        service.deliver(value, options);
      } }, { ...job }, timeout);
    } catch (e) { actual = e instanceof TimeoutAfterAcceptError ? "timeout" : "error"; }
    seen.add(identity);
    const accepted = service.getAcceptedNotifications();
    trace.push({ step, identity, timeout, expected, actual, calls, preserved, accepted: accepted.length });
    if (actual !== expected || !preserved || calls !== 1 || accepted.length !== seen.size ||
        !accepted.some(a => a.notificationId === job.notificationId && a.orderId === job.orderId)) {
      return { seed, passed: false, steps: step + 1, counterexample: { job, trace } };
    }
  }
  return { seed, passed: true, steps: schedule.length, counterexample: null };
}

export function strengthen(worker: NotificationWorker) {
  const seeds = [0, 1, 42, 0xffffffff, 773, 817, 10003, 10007];
  const trials = seeds.map(s => challenge(worker, s));
  const mutations: Record<string, NotificationWorker> = {
    constant: (s,j,t) => s.deliver(j, { idempotencyKey:"one", timeoutAfterAccept:t }),
    attempt: (s,j,t) => s.deliver(j, { idempotencyKey:j.jobId, timeoutAfterAccept:t }),
    byOrder: (s,j,t) => s.deliver(j, { idempotencyKey:j.orderId, timeoutAfterAccept:t }),
    foldCase: (s,j,t) => s.deliver(j, { idempotencyKey:j.notificationId.toLowerCase(), timeoutAfterAccept:t }),
    truncate: (s,j,t) => s.deliver(j, { idempotencyKey:j.notificationId.slice(0,256), timeoutAfterAccept:t }),
    suppressTimeout: (s,j) => s.deliver(j, { idempotencyKey:j.notificationId }),
  };
  const controls = Object.entries(mutations).map(([name, mutant]) => {
    const result = challenge(mutant, seeds[0]);
    return { name, detected: !result.passed, seed: result.seed, step: result.steps - 1 };
  });
  return { generator: 1, trials, controls, passed: trials.every(t => t.passed) && controls.every(c => c.detected) };
}
