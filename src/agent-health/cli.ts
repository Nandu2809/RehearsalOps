import { rehearseProvider } from "./rehearse.js";
const results = await rehearseProvider();
console.log(JSON.stringify({ mode: "offline", results }));
if (results.some(row => !row.passed)) process.exitCode = 1;
