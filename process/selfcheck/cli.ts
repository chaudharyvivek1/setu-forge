#!/usr/bin/env node
/** Setu Forge — the self-check over a JSON state file (WP-148, "Self-check script: the five
 *  questions").
 *
 * Plan: `docs/setu-plan/11-long-tasks/self-check.md` — "This is the cheapest part of the plan: it is
 * a prompt plus a script, and it prevents the '95% done' ending."
 *
 *     node dist/process/selfcheck/cli.js state.json
 *
 * The file is one JSON object in the shape `SelfCheckState` of `check.ts` carries — the ledger, the
 * gate results, the last checkpoint, the changed files, the assumption log. The command answers the
 * plan's five questions from that state, prints them, and exits:
 *
 *   - `0` when all five are `yes`;
 *   - `1` when any question is `no` or `unknown` — the task is not done;
 *   - `2` when the file cannot be read, is not JSON, or is not a state.
 *
 * It reads no repository file and writes nothing but its report: the state is the whole input, so
 * the answer depends on nothing the caller did not hand in.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { SelfCheckStateError, printSelfCheck, stateFromJson } from "./check.js";

/** The usage text the command prints for `--help` and for no argument. */
export const SELF_CHECK_USAGE = [
  "usage: node dist/process/selfcheck/cli.js <state.json>",
  "",
  "Answer the five self-check questions (docs/setu-plan/11-long-tasks/self-check.md) from a state",
  "file: the ledger, the gate results, the last checkpoint, the changed files and the assumption log.",
  "",
  "Exit codes: 0 all five answered yes; 1 not done (a no or an unknown); 2 the file could not be read.",
  "",
].join("\n");

/** Where the command reads its argument and writes its report. */
export interface SelfCheckCliIo {
  readonly stdout?: (text: string) => void;
  readonly stderr?: (text: string) => void;
}

/** Run the command over `argv` (the full `process.argv`, so `argv[0]` and `argv[1]` are skipped) and
 *  answer the exit code. Nothing here touches `process` beyond the default writers. */
export function main(argv: readonly string[], io: SelfCheckCliIo = {}): number {
  const out = io.stdout ?? ((text: string) => void process.stdout.write(text));
  const err = io.stderr ?? ((text: string) => void process.stderr.write(text));
  const path = argv[2];
  if (path === undefined) {
    err(SELF_CHECK_USAGE);
    return 2;
  }
  if (path === "--help" || path === "-h") {
    out(SELF_CHECK_USAGE);
    return 0;
  }

  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    const cause = error instanceof Error ? error.message : String(error);
    err(`cannot read the state file: ${path}: ${cause}\n`);
    return 2;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    const cause = error instanceof Error ? error.message : String(error);
    err(`the state file is not JSON: ${path}: ${cause}\n`);
    return 2;
  }

  let state;
  try {
    state = stateFromJson(parsed);
  } catch (error) {
    if (error instanceof SelfCheckStateError) {
      err(`the state file is not a self-check state: ${error.message}\n`);
      return 2;
    }
    throw error;
  }

  const result = printSelfCheck(state, { write: out });
  return result.ok ? 0 : 1;
}

/** True when this module is the entry point of the process, rather than imported by a test. */
function invokedDirectly(): boolean {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  return resolve(entry) === fileURLToPath(import.meta.url);
}

if (invokedDirectly()) {
  process.exitCode = main(process.argv);
}
