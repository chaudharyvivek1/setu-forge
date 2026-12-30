#!/usr/bin/env node
// The owner check, as a step of the verification gate (WP-136).
//
// Runs `runOwnerCheck` from the built `dist/process/fleet/owner-check.js` over the repository root:
// every document under `docs/setu-plan` must have exactly one owner, and every agent's `doc`
// path must exist. Prints the counts on one line and one line per finding, then exits 0 when the
// check is ok and 1 when it is not.
//
// Usage: node tools/check-fleet-owners.mjs [--json]

import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const built = join(root, "dist", "process", "fleet", "owner-check.js");

if (!existsSync(built)) {
  console.error(`fleet owner check: ${built} is not built — run npm run build first`);
  process.exit(1);
}

const { ownerCheckSummary, renderOwnerCheckReport, runOwnerCheck } = await import(pathToFileURL(built).href);

let report;
try {
  report = runOwnerCheck(root);
} catch (error) {
  console.error(`fleet owner check: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}

if (process.argv.includes("--json")) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log(ownerCheckSummary(report));
  const findings = renderOwnerCheckReport(report);
  if (findings !== "") console.error(findings);
}

process.exit(report.ok ? 0 : 1);
