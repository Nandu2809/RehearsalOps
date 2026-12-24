import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { lstat, mkdir, mkdtemp, readdir, readFile, writeFile, realpath } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../",import.meta.url));
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const inputDirs = ["src","tests","frontend/src","reliability-contracts","scripts",".github/workflows"];
const config = ["tsconfig.build.json","vitest.config.ts","package.json","package-lock.json","tsconfig.json","frontend/tsconfig.json","frontend/package.json",
  "frontend/package-lock.json","frontend/vite.config.ts","frontend/index.html","sonar-project.properties"];
async function snapshot(dir, copyTo) {
  const files = [...config];
  for (const folder of inputDirs) {
    const walk = async name => {
      const full = join(dir,name);
      if (relative(full,await realpath(full)) || (await lstat(full)).isSymbolicLink()) throw new Error("unsafe directory");
      for (const e of await readdir(full,{withFileTypes:true})) {
        const path = name + "/" + e.name;
        if (e.isDirectory()) await walk(path);
        else if (e.isFile() && !e.name.startsWith(".env") && !/\.(pem|key)$/.test(e.name)) files.push(path);
        else throw new Error("unexpected source input");
      }
    };
    await walk(folder);
  }
  const manifest = {};
  for (const path of files.sort()) {
    const full = join(dir,path), info = await lstat(full);
    if (!info.isFile() || info.nlink !== 1 || relative(full,await realpath(full))) throw new Error("unsafe source input");
    const bytes = await readFile(full);
    manifest[path] = hash(bytes);
    if (copyTo) {
      await mkdir(dirname(join(copyTo,path)),{recursive:true});
      await writeFile(join(copyTo,path),bytes,{flag:"wx"});
    }
  }
  return { manifest, digest:hash(JSON.stringify(manifest)) };
}
const runtime = join(root,"runtime");
await mkdir(runtime,{recursive:true});
if (relative(runtime,await realpath(runtime))) throw new Error("unsafe runtime");
const run = await mkdtemp(join(runtime,"qualification-"));
const source = join(run,"source");
const revision = () => execFileSync("git",["rev-parse","--verify","HEAD"],{cwd:root,encoding:"utf8"}).trim();
const head = revision();
const initial = await snapshot(root,source);
const report = { scope:"RehearsalOps V2 application", revision:head, snapshot:initial.digest,
  node:process.version, platform:process.platform, arch:process.arch, started:new Date().toISOString(), checks:[],
  external:{sonar:"UNAVAILABLE", humanReview:"PENDING", liveProviders:"UNVERIFIED"},release:"BLOCKED" };
await writeFile(join(run,"manifest.json"),JSON.stringify(initial,null,2),{flag:"wx"});
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) =>
  /^(PATH|PATHEXT|SYSTEMROOT|COMSPEC|TEMP|TMP|USERPROFILE|LOCALAPPDATA|APPDATA|HOME|WINDIR|PROCESSOR_ARCHITECTURE|NUMBER_OF_PROCESSORS|PROGRAMFILES|PROGRAMFILES\(X86\))$/i.test(k)));
const npm = process.env.npm_execpath;
if (!npm || !npm.endsWith("npm-cli.js")) throw new Error("Use npm run qualify");
function check(name,args,cwd=source) {
  let result="PASS", output;
  try {
    output = execFileSync(process.execPath,args,{cwd,env:{...env, CI:"true",NO_COLOR:"1"},timeout:360000,
      maxBuffer:8*1024*1024,windowsHide:true,encoding:"utf8",stdio:"pipe"});
  } catch (error) {
    result="FAIL";
    output = String(error.stdout ?? "")+"\n"+String(error.stderr ?? "");
  }
  const lines = output.split(/\r?\n/).filter(x=>/Test Files|SMOKE |Tests +[0-9]|All files|Duration |error TS|FAIL |npm error code|built in|^Error:/.test(x)).slice(0,10);
  report.checks.push({name,result,outputDigest:hash(output),summary:lines});
  console.log(name,result,...lines);
  return result === "PASS";
}
const front = join(source,"frontend");
const install = [npm,"ci","--offline","--ignore-scripts","--no-audit","--no-fund"];
if (check("backend-lockfile-install",install)) {
  check("backend-typecheck",["node_modules/typescript/bin/tsc","--noEmit"]);
  check("backend-package",["scripts/build.mjs"]);
  check("compiled-smoke",["scripts/qualify-smoke.mjs"]);
  check("regression", [npm,"run","test:coverage:ci","--","--maxWorkers=2"]);
  check("offline-demo",[npm,"run","reliability","--","demo"]);
}
if (check("frontend-lockfile-install",install,front)) {
  check("frontend-typecheck",["node_modules/typescript/bin/tsc","--noEmit"],front);
  check("frontend-build",["node_modules/vite/bin/vite.js","build"],front);
}
report.unchanged = head === revision() && (await snapshot(source)).digest === initial.digest && (await snapshot(root)).digest === initial.digest;
report.local = report.unchanged && report.checks.length === 9 && report.checks.every(c=>c.result==="PASS") ? "PASS" : "FAIL";
report.finished = new Date().toISOString();
await writeFile(join(run,"report.json"),JSON.stringify(report,null,2),{flag:"wx"});
console.log(JSON.stringify({run,local:report.local,release:report.release,snapshot:initial.digest}));
process.exitCode = report.local === "PASS" ? 0 : 1;
