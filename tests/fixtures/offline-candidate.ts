import { fileURLToPath } from "node:url";
import { startRepairWorkflow } from "../../src/orchestrator/repair-workflow.js";
import { mockProvider, mockProposal } from "./mock-repair.js";

const workspace = fileURLToPath(new URL("../../", import.meta.url));
const report = await startRepairWorkflow({ workspace, provider: mockProvider, propose: mockProposal });
const evidence = report.evidence as { verification: { candidateId: string, repairVerified: boolean } };
if (!evidence.verification.repairVerified) throw new Error("Offline candidate failed verification");
console.log(evidence.verification.candidateId);
