/** setuc — the Setu compiler.
 *
 * This is the scaffold the work packages grow into. It owns the CLI contract only:
 * `--version`, `check`, `build`, `explain` (plan: WP-047, "CLI: check, build, run, doc").
 */

export const SETUC_VERSION = "0.0.1";

export const USAGE = `setuc — the Setu compiler

Usage:
  setuc --version
  setuc check <file.setu>
  setuc build <file.setu> --target js,py
  setuc explain <file.setu>

Commands are implemented by the work packages in docs/setu-plan/07-engineering/workpackages.
`;

export interface CliResult {
  code: number;
  stdout: string;
  stderr: string;
}

/** Run the CLI over argv (without the node binary and script name). Pure: no process exit. */
export function run(argv: string[]): CliResult {
  const [command, ...rest] = argv;

  if (command === undefined || command === "--help" || command === "-h") {
    return { code: 0, stdout: USAGE, stderr: "" };
  }
  if (command === "--version" || command === "-v") {
    return { code: 0, stdout: `setuc ${SETUC_VERSION}\n`, stderr: "" };
  }
  if (command === "check" || command === "build" || command === "explain") {
    if (rest.length === 0) {
      return { code: 2, stdout: "", stderr: `setuc ${command}: missing <file>\n` };
    }
    return {
      code: 2,
      stdout: "",
      stderr: `setuc ${command}: not implemented yet (see the work package ledger)\n`,
    };
  }
  return { code: 2, stdout: "", stderr: `setuc: unknown command '${command}'\n` };
}
