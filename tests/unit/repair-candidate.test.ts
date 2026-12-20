import { createHash } from "node:crypto";
import { lstat, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { applySavedRepairProposal } from "../../src/repair/candidate.js";

vi.mock("node:fs/promises", { spy: true });
const realLstat = (await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises")).lstat;

const id = "d81bcd4b-19c7-4012-9c2d-5cf2a58d8b4d";
const fixture = "notification-worker.ts";
const original = await readFile(new URL(`../../src/engine/${fixture}`, import.meta.url), "utf8");
const hash = (content: string) => createHash("sha256").update(content).digest("hex");
const oldLine = "  service.deliver(job, { timeoutAfterAccept });";
const newLine = "  service.deliver(job, { idempotencyKey: createNotificationKey(job), timeoutAfterAccept });";
let root: string;
let source: string;
let saved: string;
let output: string;

function proposal() {
  return {
    proposalId: id, sourceContentSha256: hash(original),
    targetFixture: { path: `src/engine/${fixture}`, symbol: "defectiveNotificationWorker" },
    scenarioIds: ["S01", "S02"],
    observedDefect: "S01 and S02 both accept two notifications instead of one",
    rootCauseExplanation: "The worker omits the idempotency key, so the service treats each retry as a new acceptance",
    proposedBoundedChange: { operation: "supply-delivery-idempotency-key", keyStrategy: "existing-notification-key-helper", timeoutBehavior: "preserve" },
    expectedReliabilityImprovement: "Expect one acceptance over two attempts in both scenarios without changing timeout counts",
    suggestedRegressionChecks: ["S01: two attempts, one acceptance, zero timeouts", "S02: two attempts, one acceptance, one timeout"],
  };
}

async function save(override: Record<string, unknown> = {}) {
  await writeFile(saved, JSON.stringify({ proposal: { ...proposal(), ...override }, repairPerformed: false,
    execution: { sessionId: "sess_0123456789abcdef", exitCode: 0, exitClassification: "success" } }));
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "rehearsal-candidate-"));
  source = join(root, "src", "engine", fixture);
  saved = join(root, "runtime", "repair-proposals", `${id}.json`);
  output = join(root, "runtime", "repair-candidates", id);
  await mkdir(join(root, "src", "engine"), { recursive: true });
  await mkdir(join(root, "runtime", "repair-proposals"), { recursive: true });
  await writeFile(source, original);
  await save();
});
afterEach(async () => {
  vi.mocked(lstat).mockReset();
  await rm(root, { recursive: true, force: true });
});

describe("controlled candidate application (saved synthetic proposals, no model requests)", () => {
  test.each(["LF", "CRLF"])("generates an auditable %s candidate, preserving timeout behavior and original bytes", async (ending) => {
    const eol = ending === "LF" ? "\n" : "\r\n";
    const input = original.replace(/\r?\n/g, eol);
    await writeFile(source, input);
    await save({ sourceContentSha256: hash(input) });
    const manifest = await applySavedRepairProposal(root, id);
    const candidate = await readFile(join(output, fixture), "utf8");
    expect(candidate).toBe(input.replace(oldLine, newLine));
    expect(await readFile(source, "utf8")).toBe(input);
    const diff = await readFile(join(output, "candidate.diff"), "utf8");
    expect(diff).toBe(`--- a/src/engine/${fixture}\n+++ b/src/engine/${fixture}\n@@ -16,7 +16,7 @@\n` +
      ["   job,", "   timeoutAfterAccept", " ) => {", `-${oldLine}`, `+${newLine}`, " };", " ",
        " export const correctedNotificationWorker: NotificationWorker = (", ""].join(eol));
    expect(JSON.parse(await readFile(join(output, "manifest.json"), "utf8"))).toEqual(manifest);
    expect(manifest).toMatchObject({ candidateId: id, originalProposalId: id, tirionSessionId: "sess_0123456789abcdef",
      originalSourceSha256: hash(input), candidateSourceSha256: hash(candidate),
      changedLines: [{ originalLine: 19, candidateLine: 19, before: oldLine, after: newLine }],
      applicationStatus: "applied", verificationStatus: "pending", candidateApplied: true,
      repairVerified: false, repairPerformed: false });
  });

  test.each([
    [{ sourceContentSha256: "0".repeat(64) }, "stale-source"],
    [{ proposedBoundedChange: { ...proposal().proposedBoundedChange, operation: "replace-worker" } }, "invalid-proposal"],
    [{ scenarioIds: ["S01"] }, "invalid-proposal"],
    [{ targetFixture: { ...proposal().targetFixture, path: "../outside.ts" } }, "invalid-proposal"],
  ] as const)("rejects invalid or stale proposal fields (%j)", async (override, code) => {
    await save(override);
    await expect(applySavedRepairProposal(root, id)).rejects.toMatchObject({ code });
  });

  test.each([
    original.replace(oldLine, "  service.deliver(job);") ,
    original + "\nexport const defectiveNotificationWorker = () => {};\n",
    original + `\n${oldLine}\n`,
  ])("fails closed on a missing or ambiguous target %#", async (changed) => {
    await writeFile(source, changed);
    await save({ sourceContentSha256: hash(changed) });
    await expect(applySavedRepairProposal(root, id)).rejects.toMatchObject({ code: "unexpected-source" });
  });

  test("rejects traversal and malformed JSON", async () => {
    await expect(applySavedRepairProposal(root, "../outside")).rejects.toMatchObject({ code: "invalid-id" });
    await writeFile(saved, "not-json");
    await expect(applySavedRepairProposal(root, id)).rejects.toMatchObject({ code: "invalid-proposal" });
  });

  test("does not overwrite candidate artifacts when applied twice", async () => {
    const first = await applySavedRepairProposal(root, id);
    await expect(applySavedRepairProposal(root, id)).rejects.toMatchObject({ code: "candidate-exists" });
    expect(JSON.parse(await readFile(join(output, "manifest.json"), "utf8"))).toEqual(first);
  });

  test("rejects a regular file in place of the candidate parent directory", async () => {
    await writeFile(join(root, "runtime", "repair-candidates"), "must be preserved");
    await expect(applySavedRepairProposal(root, id)).rejects.toMatchObject({ code: "unsafe-path" });
  });

  test.each(["symlink", "hard link"])("rejects %s metadata on a proposal file without creating links", async (kind) => {
    vi.mocked(lstat).mockImplementation(async (path) => {
      const info = await realLstat(path);
      if (path === saved) {
        if (kind === "symlink") info.isSymbolicLink = () => true;
        else info.nlink = 2;
      }
      return info;
    });
    await expect(applySavedRepairProposal(root, id)).rejects.toMatchObject({ code: "unsafe-path" });
  });
});
