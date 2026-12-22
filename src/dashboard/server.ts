import { createEvidenceServer } from './api.js';
import { commitSchema } from './quality.js';
import { EvidenceStorage } from './storage.js';

const workspace = process.env.DASHBOARD_EVIDENCE_WORKSPACE ?? process.cwd();
const commit = commitSchema.optional().parse(process.env.DASHBOARD_QUALITY_COMMIT || undefined);
const storage = await EvidenceStorage.open(workspace);
const server = createEvidenceServer(storage, commit);
server.listen(4318, '127.0.0.1', () => console.log('RehearsalOps read-only evidence API listening on 127.0.0.1:4318'));
