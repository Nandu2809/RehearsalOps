import { parse } from "@babel/parser";
import { lstat, readdir, readFile, realpath } from "node:fs/promises";
import { join, posix } from "node:path";


const patterns = {
  worker: /Worker|Consumer|processor|enqueue|subscribe/i,
  retry: /retry|backoff|redeliver/i,
  timeout: /timeout|deadline/i,
  persistence: /sqlite|database|transaction|checkpoint/i,
  external: /fetch\(|axios|spawn\(|execFile/i,
  scheduler: /cron|scheduler|setInterval/i,
  idempotency: /idempoten|dedup/i,
};
export async function discover(root: string) {
  const base = await realpath(root);
  const manifests: { path: string; frameworks: string[]; queues: string[]; stores: string[]; tests: string[]; manager: string }[] = [];
  const managers = new Set<string>();
  const unknown: string[] = [];
  const nodes: { path: string, signals: string[], language: string, role: string }[] = [];
  const edges: { from: string, to: string, kind: string }[] = [];
  let remaining = 8_000_000, entries = 4000;
  async function walk(dir: string, depth: number) {
    if (depth > 12) throw new Error("Discovery depth limit");
    for (const entry of (await readdir(join(base, dir), { withFileTypes: true })).sort((a,b) => a.name.localeCompare(b.name))) {
      if (--entries < 0) throw new Error("Discovery entry limit");
      if (entry.name.startsWith(".") || entry.isSymbolicLink() ||
          ["runtime","node_modules","coverage","dist","build","vendor"].includes(entry.name)) continue;
      const path = posix.join(dir, entry.name);
      if (entry.isDirectory()) { await walk(path, depth + 1); continue; }
      if (!entry.isFile()) continue;
      const manager = new Map([["package-lock.json","npm"],["pnpm-lock.yaml","pnpm"],["yarn.lock","yarn"],["bun.lock","bun"]]).get(entry.name);
      if (manager) managers.add(manager);
      if (entry.name !== "package.json" && !/\.[cm]?[jt]sx?$/.test(path)) continue;
      const full = join(base, path);
      const stat = await lstat(full);
      if (stat.nlink !== 1 || stat.isSymbolicLink() || stat.size > 512000 || (remaining -= stat.size) < 0)
        throw new Error("Unsupported file or discovery budget exceeded");
      const text = await readFile(full, "utf8");
      if (entry.name === "package.json") {
        try {
          const manifest = JSON.parse(text);
          const deps = new Set([...Object.keys(manifest.dependencies ?? {}), ...Object.keys(manifest.devDependencies ?? {})]);
          const known = (names: string[]) => names.filter(n => deps.has(n));
          const tests = Object.keys(manifest.scripts ?? {}).filter(k => /^(test|check|typecheck)(:[a-z0-9-]+)*$/.test(k));
          const label = /^(npm|pnpm|yarn|bun)@/.exec(String(manifest.packageManager))?.[1] ?? "unknown";
          if (label !== "unknown") managers.add(label);
          manifests.push({ path, manager: label, tests, frameworks: known(["express","@nestjs/core","fastify","react","next","koa","vitest","jest"]),
            queues: known(["bullmq","bull","amqplib","kafkajs","@aws-sdk/client-sqs"]),
            stores: known(["pg","redis","mongodb","better-sqlite3","@prisma/client","mysql2","ioredis"]) });
        } catch { unknown.push(path); }
        continue;
      }
      const isTS = /\.[cm]?tsx?$/.test(path);
      const signals = new Set<string>();
      const role = /(?:^|\/)(?:tests?|__tests__)\/|\.(?:test|spec)\./.test(path) ? "test" :
        /(?:^|\/)contracts?\//.test(path) ? "contract" : "source";
      try {
        const tree = parse(text, { sourceType:"unambiguous", plugins: isTS ?
          (path.endsWith("tsx") ? ["typescript","jsx"] : ["typescript"]) : ["jsx"], attachComment:false });
        const stack: unknown[] = [tree.program];
        while (stack.length) {
          const value = stack.pop();
          if (!value || typeof value !== "object") continue;
          if (Array.isArray(value)) { for (const item of value) stack.push(item); continue; }
          const node = value as Record<string, any>;
          if (node.type === "Identifier") {
            for (const [signal, pattern] of Object.entries(patterns)) if (pattern.test(node.name)) signals.add(signal);
            if (["fetch","spawn","execFile"].includes(node.name)) signals.add("external");
          }
          const module = ["ImportDeclaration","ExportNamedDeclaration","ExportAllDeclaration","ImportExpression"].includes(node.type)
            ? node.source : node.type === "CallExpression" && (node.callee?.name === "require" || node.callee?.type === "Import")
              ? node.arguments[0] : undefined;
          if (module?.type === "StringLiteral" && /^\.{1,2}\//.test(module.value)) {
            const target = posix.normalize(posix.join(posix.dirname(path), module.value));
            edges.push({ from:path, to:target, kind:"static" });
          }
          for (const key of Object.keys(node)) if (!["loc","extra","leadingComments","trailingComments","innerComments"].includes(key)) stack.push(node[key]);
        }
      } catch { unknown.push(path); }
      nodes.push({ path, signals:[...signals].sort(), language: isTS ? "TypeScript" : "JavaScript", role });
    }
  }
  await walk("", 0);
  const files = new Set(nodes.map(n => n.path));
  return { observed: { manifests, packageManagers:[...managers].sort() }, unknown, nodes, edges: edges.flatMap(e => {
    const to = [e.to, e.to.replace(/\.([mc]?)js$/, ".$1ts"), e.to.replace(/\.js$/, ".tsx"), e.to + ".ts", e.to + ".tsx", e.to + ".js", e.to + "/index.ts"].find(p => files.has(p));
    return to ? [{ ...e, to }] : [];
  }) };
}

export function review(graph: Awaited<ReturnType<typeof discover>>, paths: string[]) {
  const affected = new Set(paths);
  for (let size = -1; size !== affected.size;) {
    size = affected.size;
    for (const e of graph.edges) if (affected.has(e.to)) affected.add(e.from);
  }
  const checks = new Set<string>();
  for (const path of affected) {
    if (/^docs\/.*\.md$|^README\.md$/.test(path)) continue;
    if (path.startsWith("frontend/")) { checks.add("frontend"); continue; }
    checks.add("typecheck");
    checks.add("regression");
    const signals = graph.nodes.find(n => n.path === path)?.signals ?? [];
    if (signals.length || /lock|package|contract|config|retry/.test(path)) checks.add("replay");
    if (/auth|permission|security/i.test(path)) checks.add("security-review");
  }
  const suggestedTests = graph.nodes.filter(n => n.role === "test" && affected.has(n.path)).map(n => n.path);
  if (graph.unknown.length) checks.add("manual-discovery-review");
  return { suggestedTests, affected: [...affected].sort(), required: [...checks].sort() };
}
