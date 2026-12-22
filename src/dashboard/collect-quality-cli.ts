import { randomUUID } from 'node:crypto';
import { mkdir, open, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { collectQuality } from './collect-quality.js';
import { assessQuality, identity, qualityFile } from './quality.js';
import { EvidenceStorage } from './storage.js';

async function run() {
  const workspace = process.cwd();
  const storage = await EvidenceStorage.open(workspace);
  const root = await storage.path([], false);
  await mkdir(join(root, qualityFile[0]), { recursive: true });
  const directory = await storage.path([qualityFile[0]], false);
  const output = join(directory, qualityFile[1]);
  const lockPath = `${output}.lock`;
  const lock = await open(lockPath, 'wx');
  const temp = `${output}.${randomUUID()}.tmp`;
  async function record(value: object) {
    try {
      await writeFile(temp, `${JSON.stringify(value, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
      await rename(temp, output);
    } finally { await rm(temp, { force: true }); }
  }
  try {
    // Invalidate first so a failed or interrupted refresh cannot silently retain an old pass.
    await record({ ...identity, status: 'unavailable' });
    const expected = process.env.DASHBOARD_QUALITY_COMMIT ?? '';
    const evidence = await collectQuality(expected, process.env.SONAR_TOKEN ?? '');
    await record(evidence);
    const { readiness } = assessQuality(evidence, expected);
    if (readiness.status === 'ready') console.log('Repository SonarQube evidence recorded; quality requirements satisfied.');
    else { console.error(`Repository SonarQube evidence recorded; blocked: ${readiness.reason}.`); process.exitCode = 1; }
  } finally {
    await lock.close();
    await rm(lockPath, { force: true });
  }
}

try { await run(); }
catch {
  // Do not print exceptions, response bodies, request headers, or environment variables.
  console.error('SonarQube evidence collection failed. Check workspace access, collector lock, token permissions, service availability, and expected commit.');
  process.exitCode = 1;
}
