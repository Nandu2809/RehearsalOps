import { execFileSync } from "node:child_process";
import { mkdir, copyFile, readdir, lstat } from "node:fs/promises";
import { join,dirname } from "node:path";

try {
  await lstat("dist");
  throw new Error("Build requires a clean destination. Use npm run qualify for a fresh isolated build.");
} catch (error) { if (error.code !== "ENOENT") throw error; }
execFileSync(process.execPath,["node_modules/typescript/bin/tsc","-p","tsconfig.build.json"],{stdio:"inherit"});
// The verifier reconstructs the bounded transformation from exact source bytes.
// Preserve these inputs alongside emitted modules, excluding the unit test tree.
async function stage(path) {
  const info = await lstat(path);
  if (info.isDirectory()) {
    for (const name of await readdir(path)) await stage(join(path,name));
  } else if (info.isFile() && info.nlink === 1) {
    const dest = join("dist",path);
    await mkdir(dirname(dest),{recursive:true});
    await copyFile(path,dest,1);
  } else throw new Error("Unexpected packaging input");
}
for (const path of ["src","reliability-contracts","package.json","package-lock.json","tsconfig.json"]) await stage(path);
