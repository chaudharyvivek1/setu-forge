/** Setu compiler — the conformance runner's command line (WP-030).
 *
 * `setuc` has no `conformance` subcommand yet (the CLI contract is WP-047), so this is a small
 * standalone entry point over the same runner the tests use:
 *
 *     node dist/src/conformance/cli.js <corpus-directory> [--json]
 *
 * It prints the report from `formatReport`, or the report as JSON with `--json`, and exits 0
 * when the report is ok and 1 when it is not (2 for a usage error). `runConformanceCli(argv)` is
 * the pure part: it takes argv and returns `{ code, stdout, stderr }` without touching the
 * process, so a test can drive it.
 *
 * Plan: PASS-042 (conformance runner), WP-030.
 */

import { pathToFileURL } from "node:url";

import { formatReport, runCorpusDirectory } from "./runner.js";

export const CONFORMANCE_USAGE = `setuc-conformance — run a conformance corpus

Usage:
  node dist/src/conformance/cli.js <corpus-directory> [--json]

The directory holds one <id>.setu and one <id>.expected.json per case.
`;

/** The result of one command line invocation. */
export interface ConformanceCliResult {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

/** Run the conformance command line over argv (without the node binary and script name). */
export function runConformanceCli(argv: readonly string[]): ConformanceCliResult {
  const json = argv.includes("--json");
  const positional = argv.filter((arg) => !arg.startsWith("--"));
  const directory = positional[0];

  if (directory === undefined || argv.includes("--help") || argv.includes("-h")) {
    return { code: 2, stdout: CONFORMANCE_USAGE, stderr: "" };
  }
  const unknown = argv.filter((arg) => arg.startsWith("--") && arg !== "--json" && arg !== "--help");
  if (unknown.length > 0) {
    return {
      code: 2,
      stdout: "",
      stderr: `conformance: unknown option '${unknown[0] ?? ""}'\n${CONFORMANCE_USAGE}`,
    };
  }

  const report = runCorpusDirectory(directory);
  return {
    code: report.ok ? 0 : 1,
    stdout: json ? `${JSON.stringify(report, null, 2)}\n` : formatReport(report),
    stderr: "",
  };
}

/** True when this module is the script node was started with. */
function invokedDirectly(): boolean {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  return pathToFileURL(entry).href === import.meta.url;
}

if (invokedDirectly()) {
  const result = runConformanceCli(process.argv.slice(2));
  process.stdout.write(result.stdout);
  process.stderr.write(result.stderr);
  process.exitCode = result.code;
}
