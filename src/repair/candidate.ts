import { createHash } from "node:crypto";
import { lstat, mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { z } from "zod";
import { repairProposalSchema } from "./proposal.js";

const filename = "notification-worker.ts";
const sourcePath = `src/engine/${filename}`;
const before = "  service.deliver(job, { timeoutAfterAccept });";
const after = "  service.deliver(job, { idempotencyKey: createNotificationKey(job), timeoutAfterAccept });";
// Pin the import, type, and entire defective declaration. No search-and-replace of an
// arbitrary call, inferred binding, or selection of the reference implementation.
const prefix = [
  "import {",
  "  createNotificationKey,",
  "  type NotificationJob,",
  '} from "../contracts/notification.js";',
  'import type { NotificationService } from "./notification-service.js";',
  "",
  "export type NotificationWorker = (",
  '  service: Pick<NotificationService, "deliver">,',
  "  job: NotificationJob,",
  "  timeoutAfterAccept: boolean",
  ") => void;",
  "",
  "// Intentionally defective fixture for rehearsals; not for production use.",
  "export const defectiveNotificationWorker: NotificationWorker = (",
  "  service,",
  "  job,",
  "  timeoutAfterAccept",
  ") => {",
  before,
  "};",
  "",
];
const lineIndex = prefix.indexOf(before);
const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const savedSchema = z.object({
  proposal: repairProposalSchema,
  execution: z.object({
    sessionId: z.string().regex(/^sess_[a-f0-9]{4,64}$/),
    exitCode: z.literal(0),
    exitClassification: z.literal("success"),
  }),
  repairPerformed: z.literal(false),
});

export class CandidateApplicationError extends Error {
  readonly code: "invalid-id" | "invalid-proposal" | "stale-source" | "unexpected-source" |
    "unsafe-path" | "candidate-exists";

  constructor(code: CandidateApplicationError["code"]) {
    super(`Candidate application rejected: ${code}`);
    this.code = code;
    this.name = "CandidateApplicationError";
  }
}

async function checkedPath(root: string, parts: string[], kind: "file" | "directory") {
  const path = join(root, ...parts);
  const info = await lstat(path);
  if (info.isSymbolicLink() || !(kind === "file" ? info.isFile() && info.nlink === 1 : info.isDirectory()) ||
      relative(path, await realpath(path)) !== "") {
    throw new CandidateApplicationError("unsafe-path");
  }
  return path;
}

function transform(bytes: Buffer) {
  const source = bytes.toString("utf8");
  const eol = source.includes("\r\n") ? "\r\n" : "\n";
  const lines = source.split(eol);
  if (!Buffer.from(source, "utf8").equals(bytes) || !source.startsWith(prefix.join(eol)) ||
      source.match(/\bdefectiveNotificationWorker\b/g)?.length !== 1 ||
      lines.filter((line) => line === before).length !== 1 || !source.endsWith(eol)) {
    throw new CandidateApplicationError("unexpected-source");
  }
  const context = 3;
  const trailing = lines.slice(lineIndex + 1, Math.min(lineIndex + 1 + context, lines.length - 1));
  const hunk = [
    ...lines.slice(lineIndex - context, lineIndex).map((line) => ` ${line}${eol}`),
    `-${before}${eol}`, `+${after}${eol}`,
    ...trailing.map((line) => ` ${line}${eol}`),
  ];
  const count = trailing.length + context + 1;
  const start = lineIndex + 1 - context;
  const diff = `--- a/${sourcePath}\n+++ b/${sourcePath}\n@@ -${start},${count} +${start},${count} @@\n${hunk.join("")}`;
  lines[lineIndex] = after;
  return { candidate: Buffer.from(lines.join(eol), "utf8"), diff };
}

/** `workspace` is a trusted host path, never taken from a proposal. */
export async function applySavedRepairProposal(workspace: string, proposalId: string) {
  if (!z.uuid().safeParse(proposalId).success || proposalId !== proposalId.toLowerCase()) {
    throw new CandidateApplicationError("invalid-id");
  }
  const root = await realpath(workspace);
  const runtime = await checkedPath(root, ["runtime"], "directory");
  const proposals = await checkedPath(runtime, ["repair-proposals"], "directory");
  const proposalFile = await checkedPath(proposals, [`${proposalId}.json`], "file");
  let payload: unknown;
  const contents = await readFile(proposalFile, "utf8");
  try { payload = JSON.parse(contents); } catch { throw new CandidateApplicationError("invalid-proposal"); }
  const saved = savedSchema.safeParse(payload);
  if (!saved.success || saved.data.proposal.proposalId !== proposalId) {
    throw new CandidateApplicationError("invalid-proposal");
  }
  const src = await checkedPath(root, ["src"], "directory");
  const engine = await checkedPath(src, ["engine"], "directory");
  const original = await checkedPath(engine, [filename], "file");
  const bytes = await readFile(original);
  const originalSourceSha256 = sha256(bytes);
  if (originalSourceSha256 !== saved.data.proposal.sourceContentSha256) throw new CandidateApplicationError("stale-source");
  const { candidate, diff } = transform(bytes);

  const candidates = join(runtime, "repair-candidates");
  await mkdir(candidates).catch((error: NodeJS.ErrnoException) => { if (error.code !== "EEXIST") throw error; });
  await checkedPath(runtime, ["repair-candidates"], "directory");
  const directory = join(candidates, proposalId);
  await mkdir(directory).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "EEXIST") throw new CandidateApplicationError("candidate-exists");
    throw error;
  });
  await checkedPath(candidates, [proposalId], "directory");
  const manifest = {
    candidateId: proposalId, originalProposalId: proposalId, tirionSessionId: saved.data.execution.sessionId,
    originalSourceSha256, candidateSourceSha256: sha256(candidate),
    appliedOperation: saved.data.proposal.proposedBoundedChange,
    changedLines: [{ originalLine: lineIndex + 1, candidateLine: lineIndex + 1, before, after }],
    createdAt: new Date().toISOString(), applicationStatus: "applied" as const,
    verificationStatus: "pending" as const, candidateApplied: true as const, repairVerified: false as const,
    repairPerformed: false as const,
  };
  await writeFile(join(directory, filename), candidate, { flag: "wx" });
  await writeFile(join(directory, "candidate.diff"), diff, { flag: "wx" });
  // Manifest is the completion marker; an interrupted write is not an accepted candidate.
  await writeFile(join(directory, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, { flag: "wx" });
  return manifest;
}
