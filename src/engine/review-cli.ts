import { execFileSync } from "node:child_process";
import { discover, review } from "./discovery.js";

try {
  const [mode, base] = process.argv.slice(2);
  if (mode === "discover") {
    console.log(JSON.stringify(await discover(base ?? ".")));
  } else if (mode === "review" && (!base || /^[0-9a-f]{40}$/.test(base))) {
    const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 512000 }).split("\0").filter(Boolean);
    const paths = git("diff", "--no-ext-diff", "--no-renames", "--name-only", "-z", base ?? "HEAD", "--");
    paths.push(...git("ls-files", "-oz", "--exclude-standard"));
    const result = review(await discover("."), paths);
    console.log(JSON.stringify(result));
    if (result.required.includes("security-review")) process.exitCode = 1;
  } else throw new Error("Invalid mode");
} catch {
  console.error("Discovery failed. Use discover [directory] or review [base SHA] within the scan limits.");
  process.exitCode = 2;
}
