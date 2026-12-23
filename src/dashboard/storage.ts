import { constants } from 'node:fs';
import { lstat, open, opendir, realpath } from 'node:fs/promises';
import { isAbsolute, join, relative } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import { shiftSchema } from '../scheduler/state.js';

export const uuid = z.uuid().refine((id) => id === id.toLowerCase());
export const sha = z.string().regex(/^[a-f0-9]{64}$/);
export const maxJson = 4 * 1024 * 1024;
export class EvidenceError extends Error {
  constructor(readonly status: number, readonly code: string) { super(code); }
}
export const invalid = () => new EvidenceError(422, 'invalid_evidence');
export const missing = (e: unknown) => e instanceof EvidenceError && e.status === 404;
export async function optional<T>(load: () => Promise<T>): Promise<T | null> {
  try { return await load(); } catch (e) { if (missing(e)) return null; throw e; }
}

export class EvidenceStorage {
  private constructor(private readonly root: string) {}

  static async open(workspace: string) {
    if (!isAbsolute(workspace)) throw new Error('Evidence workspace must be an absolute path');
    const root = await realpath(workspace);
    if (!(await lstat(root)).isDirectory()) throw new Error('Evidence workspace must be a directory');
    return new EvidenceStorage(root);
  }

  async path(parts: string[], file: boolean, limit = maxJson) {
    let path = this.root;
    for (const [i, part] of parts.entries()) {
      if (!/^[a-zA-Z0-9_.-]+$/.test(part) || part === '.' || part === '..') throw new EvidenceError(400, 'invalid_path');
      path = join(path, part);
      try {
        const info = await lstat(path);
        const leaf = file && i === parts.length - 1;
        if (info.isSymbolicLink() || relative(path, await realpath(path)) ||
            !(leaf ? info.isFile() && info.nlink === 1 : info.isDirectory())) throw new EvidenceError(422, 'unsafe_evidence_path');
        if (leaf && info.size > limit) throw new EvidenceError(413, 'evidence_too_large');
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'ENOENT') throw new EvidenceError(404, 'evidence_not_found');
        throw e;
      }
    }
    return path;
  }

  async bytes(parts: string[], limit = maxJson) {
    const path = await this.path(parts, true, limit);
    const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    try {
      const stat = await handle.stat();
      const named = await lstat(path);
      if (!stat.isFile() || stat.nlink !== 1 || stat.ino !== named.ino || stat.dev !== named.dev ||
          path !== await this.path(parts, true, limit)) throw new EvidenceError(422, 'unsafe_evidence_path');
      const buffer = Buffer.alloc(limit + 1);
      let offset = 0;
      while (offset <= limit) {
        const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset);
        if (!bytesRead) break;
        offset += bytesRead;
      }
      if (offset > limit) throw new EvidenceError(413, 'evidence_too_large');
      return buffer.subarray(0, offset);
    } finally { await handle.close(); }
  }

  async db<T>(parts: string[], query: (db: DatabaseSync) => T) {
    const dbLimit = 64 * 1024 * 1024;
    const file = await this.path(parts, true, dbLimit);
    const check = (suffix: string) => optional(() => this.path([...parts.slice(0, -1), parts.at(-1)! + suffix], true, dbLimit));
    await check('-journal');
    const initial = await lstat(file);
    const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    const header = Buffer.alloc(100);
    try { await handle.read(header, 0, header.length, 0); } finally { await handle.close(); }
    const wal = await check('-wal');
    const shm = await check('-shm');
    const unavailable = () => new EvidenceError(503, 'evidence_temporarily_unavailable');
    if (!!wal !== !!shm) throw unavailable();
    // A closed WAL database has no sidecars. Opening it normally can create them even with
    // SQLITE_OPEN_READONLY. Read the checkpointed file without sidecars and reject a writer race.
    const closedWal = header[18] === 2 && header[19] === 2 && !wal;
    const uri = pathToFileURL(file);
    uri.searchParams.set('immutable', '1');
    let db: DatabaseSync | undefined;
    try {
      db = new DatabaseSync(closedWal ? uri.href : file, { readOnly: true, enableDoubleQuotedStringLiterals: false });
      db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF');
      const result = query(db);
      if (closedWal) {
        const after = await lstat(file);
        if (after.ino !== initial.ino || after.dev !== initial.dev || after.size !== initial.size ||
            after.mtimeMs !== initial.mtimeMs || await check('-wal') || await check('-shm')) throw unavailable();
      }
      return result;
    } catch (e) {
      const code = (e as { errcode?: number }).errcode;
      if (code !== undefined && [5, 6, 8].includes(code & 255)) throw new EvidenceError(503, 'evidence_temporarily_unavailable');
      if (code !== undefined) throw invalid();
      throw e;
    } finally { db?.close(); }
  }

  async shift(id: string) {
    const state = await this.db(['runtime', 'night-shifts', id, 'shift.sqlite'], (db) => {
      const row = db.prepare('SELECT CASE WHEN length(CAST(snapshot AS BLOB)) <= ? THEN snapshot END AS snapshot FROM state WHERE key=1').get(maxJson);
      if (!row) throw new EvidenceError(404, 'evidence_not_found');
      if (row.snapshot === null) throw new EvidenceError(413, 'evidence_too_large');
      return shiftSchema.parse(parseJson(row.snapshot));
    });
    if (state.id !== id) throw invalid();
    return state;
  }

  async shifts() {
    const directory = await optional(() => this.path(['runtime', 'night-shifts'], false));
    if (!directory) return [];
    const names: string[] = [];
    let entries = 0;
    for await (const entry of await opendir(directory)) {
      if (uuid.safeParse(entry.name).success) names.push(entry.name);
      if (++entries > 512 || names.length > 128) throw new EvidenceError(413, 'too_many_shifts');
    }
    const shifts = [];
    for (const name of names) {
      const shift = await optional(() => this.shift(name));
      if (shift) shifts.push({ id: shift.id, status: shift.status, startedAt: shift.startedAt, mode: shift.mode });
    }
    return shifts.sort((a, b) => b.startedAt - a.startedAt);
  }
}

export function parseJson(json: unknown): unknown {
  if (typeof json !== 'string') throw invalid();
  try { return JSON.parse(json); } catch { throw invalid(); }
}

export const parseBytes = (bytes: Buffer) => parseJson(bytes.toString('utf8'));
