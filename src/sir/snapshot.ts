/** Setu SIR - the snapshot helper: canonical text, a golden file, and the update switch.
 *
 * `text.ts` (WP-023) is the printer and parser. This module is the test-facing layer on top of it:
 * it renders a module or a function to its canonical text, compares that text with a golden file
 * on disk, and refreshes the golden when `UPDATE_SIR_SNAPSHOTS=1` is set.
 *
 * ## The golden
 *
 * A golden file sits beside the corpus it pins, one per snapshot name:
 *
 *     tests/fixtures/sir-snapshots/<name>.golden.txt
 *
 * Its content is exactly the canonical text `printModule` produces, trailing newline included, so
 * a golden is a plain `.sir` file under another extension and can be read with `parseModule` as
 * well as compared as bytes. For a fixture that already round-trips the golden and the fixture are
 * the same bytes; the golden is the copy the test is allowed to refresh, the fixture is the input
 * nobody edits by accident.
 *
 * ## The comparison
 *
 * `checkSnapshot(text, { dir, name })` never throws on a difference: it reads the golden (or notes
 * that it is absent), compares byte for byte, and returns a `SnapshotResult` whose `status` is one
 * of `match`, `mismatch`, `missing`, `created`, `updated`. On a mismatch it also names the first
 * line that differs, which is what a failure message should print - `snapshotMessage(result)` is
 * that message, and the test asserts on the status.
 *
 * ## The update switch
 *
 * `UPDATE_SIR_SNAPSHOTS=1` turns the comparison into a write: `checkSnapshot` creates a missing
 * golden and rewrites a stale one, reporting `created` or `updated`. Any other value of the
 * variable (unset, `0`, `true`, ...) leaves the comparison read-only - only the exact string `1`
 * refreshes, because a refresh must be something a person asked for. `snapshotUpdateRequested(env)`
 * answers the question without touching the disk, so a test can prove the switch works on a
 * temporary copy rather than on the real goldens.
 *
 * ## Round trip
 *
 * `roundTripFixture(path)` reads a `.sir` fixture, parses it, prints it back and reports whether
 * the result is byte-identical to the file. `roundTripText(text)` is the same without a file.
 *
 * Plan: IR-001..IR-084, WP-025.
 */

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

import { parseModule, printFunction, printModule, type SirFunction, type SirModule } from "./text.js";

/** The environment variable that refreshes the goldens: set it to `1` to rewrite them. */
export const SNAPSHOT_UPDATE_ENV = "UPDATE_SIR_SNAPSHOTS";

/** The extension of a golden file: `arith.sir` has the golden `arith.golden.txt`. */
export const GOLDEN_SUFFIX = ".golden.txt";

/** The extension of a SIR fixture. */
export const FIXTURE_SUFFIX = ".sir";

/** Whether the environment asks for the goldens to be refreshed.
 *
 * Only the exact value `1` does; anything else (`undefined`, `0`, `true`, `yes`) leaves the
 * comparison read-only.
 */
export function snapshotUpdateRequested(
  env: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  return env[SNAPSHOT_UPDATE_ENV] === "1";
}

/** The snapshot name of a fixture file name: `arith.sir` is the snapshot `arith`. */
export function snapshotNameOf(file: string): string {
  const name = basename(file);
  return name.endsWith(FIXTURE_SUFFIX) ? name.slice(0, -FIXTURE_SUFFIX.length) : name;
}

/** The path of a snapshot's golden file: `<dir>/<name>.golden.txt`. */
export function goldenFile(dir: string, name: string): string {
  return join(dir, `${name}${GOLDEN_SUFFIX}`);
}

/** The canonical text of a module: what `printModule` writes, and what a golden holds. */
export function snapshotModule(module: SirModule): string {
  return printModule(module);
}

/** The canonical text of one function, header and body. */
export function snapshotFunction(fn: SirFunction): string {
  return printFunction(fn);
}

/** The first line at which two texts differ, or `null` when they are byte-identical.
 *
 * Lines are compared as `printModule` writes them: split on `\n`, so a trailing newline is a
 * difference like any other. `expected` is `null` when the golden ends before the actual text,
 * `actual` is `null` when the actual text ends before the golden.
 */
export interface TextDifference {
  /** The 1-based line number of the first difference. */
  line: number;
  /** The golden's line, or `null` when the golden has no such line. */
  expected: string | null;
  /** The actual text's line, or `null` when the actual text has no such line. */
  actual: string | null;
}

/** The first line at which two texts differ, or `null` when they are byte-identical. */
export function firstDifference(expected: string, actual: string): TextDifference | null {
  if (expected === actual) return null;
  const want = expected.split("\n");
  const got = actual.split("\n");
  const shared = Math.min(want.length, got.length);
  for (let i = 0; i < shared; i += 1) {
    if (want[i] !== got[i]) return { line: i + 1, expected: want[i] ?? null, actual: got[i] ?? null };
  }
  return { line: shared + 1, expected: want[shared] ?? null, actual: got[shared] ?? null };
}

/** What comparing a text with its golden found. */
export type SnapshotStatus =
  /** The golden exists and holds exactly the text. */
  | "match"
  /** The golden exists and holds something else. */
  | "mismatch"
  /** There is no golden for this name. */
  | "missing"
  /** The update switch was on and there was no golden; it was written. */
  | "created"
  /** The update switch was on and the golden was stale; it was rewritten. */
  | "updated";

/** The outcome of one snapshot comparison. */
export interface SnapshotResult {
  /** The snapshot name: the fixture stem, or whatever the caller named it. */
  name: string;
  /** The path of the golden file that was compared. */
  golden: string;
  /** The text the caller asked to snapshot. */
  actual: string;
  /** What the golden held before this call, or `null` when it did not exist. */
  expected: string | null;
  /** What happened. */
  status: SnapshotStatus;
  /** The first differing line, or `null` when the two texts are identical. */
  difference: TextDifference | null;
}

/** Where a snapshot's golden lives, and whether this call may refresh it. */
export interface SnapshotOptions {
  /** The directory that holds the golden files. */
  dir: string;
  /** The snapshot name; `arith` means `<dir>/arith.golden.txt`. */
  name: string;
  /** Force the refresh on (`true`) or off (`false`); when omitted the environment decides. */
  update?: boolean;
  /** The environment read for `UPDATE_SIR_SNAPSHOTS`; defaults to `process.env`. */
  env?: Readonly<Record<string, string | undefined>>;
}

/** Compare `text` with the golden of `options.name`, refreshing the golden when asked.
 *
 * With the update switch on, a missing golden is created (`created`) and a stale one rewritten
 * (`updated`); a golden that already matches is left alone and reported `match`. With the switch
 * off nothing is written: the result is `match`, `mismatch` or `missing`.
 */
export function checkSnapshot(text: string, options: SnapshotOptions): SnapshotResult {
  const golden = goldenFile(options.dir, options.name);
  const expected = existsSync(golden) ? readFileSync(golden, "utf8") : null;
  const update = options.update ?? snapshotUpdateRequested(options.env);
  const difference = expected === null ? null : firstDifference(expected, text);

  if (!update) {
    const status: SnapshotStatus = expected === null ? "missing" : expected === text ? "match" : "mismatch";
    return { name: options.name, golden, actual: text, expected, status, difference };
  }

  if (expected === text) {
    return { name: options.name, golden, actual: text, expected, status: "match", difference: null };
  }
  mkdirSync(dirname(golden), { recursive: true });
  writeFileSync(golden, text, "utf8");
  return {
    name: options.name,
    golden,
    actual: text,
    expected,
    status: expected === null ? "created" : "updated",
    difference,
  };
}

/** The failure message for a snapshot result: `""` when it matched, else the golden, the line
 *  number and both sides of the first difference.
 *
 * A test asserts on the status and passes this string to the assertion, so the message names the
 * file a reader has to open:
 *
 *     assert.equal(result.status, "match", snapshotMessage(result));
 */
export function snapshotMessage(result: SnapshotResult): string {
  if (result.status === "match") return "";
  if (result.status === "missing") {
    return `${result.name}: no golden at ${result.golden} (run with ${SNAPSHOT_UPDATE_ENV}=1 to write it)`;
  }
  const at = result.difference;
  if (at === null) return `${result.name}: the golden ${result.golden} was ${result.status}`;
  const want = at.expected === null ? "<end of golden>" : JSON.stringify(at.expected);
  const got = at.actual === null ? "<end of text>" : JSON.stringify(at.actual);
  return (
    `${result.name}: ${result.golden} line ${at.line}: golden ${want}, text ${got} ` +
    `(run with ${SNAPSHOT_UPDATE_ENV}=1 to refresh the golden)`
  );
}

/** The `.sir` fixture file names in `dir`, sorted, top level only. */
export function listFixtures(dir: string): string[] {
  return readdirSync(dir)
    .filter((name) => name.endsWith(FIXTURE_SUFFIX))
    .sort();
}

/** The golden file names in `dir`, sorted. */
export function listGoldens(dir: string): string[] {
  return readdirSync(dir)
    .filter((name) => name.endsWith(GOLDEN_SUFFIX))
    .sort();
}

/** Snapshot every `.sir` fixture in `fixtureDir` against its golden in `goldenDir`.
 *
 * The snapshot name of a fixture is its stem, so `arith.sir` is compared with
 * `<goldenDir>/arith.golden.txt`. Results come back in fixture-name order.
 */
export function snapshotFixtures(
  fixtureDir: string,
  goldenDir: string,
  update = false,
): SnapshotResult[] {
  return listFixtures(fixtureDir).map((file) => {
    const text = readFileSync(join(fixtureDir, file), "utf8");
    const module = parseModule(text);
    return checkSnapshot(printModule(module), {
      dir: goldenDir,
      name: snapshotNameOf(file),
      update,
    });
  });
}

/** A fixture parsed and printed back: the round trip the snapshot test checks. */
export interface RoundTrip {
  /** The file that was read, or `null` when the text came from memory. */
  path: string | null;
  /** The text as it was read. */
  text: string;
  /** The module the text parsed to. */
  module: SirModule;
  /** The canonical text of that module. */
  printed: string;
  /** Whether `printed` is byte-identical to `text`. */
  identical: boolean;
  /** The first differing line, or `null` when the round trip is exact. */
  difference: TextDifference | null;
}

/** Parse a SIR text, print it back and report whether the round trip is byte-identical. */
export function roundTripText(text: string): RoundTrip {
  const module = parseModule(text);
  const printed = printModule(module);
  const difference = firstDifference(text, printed);
  return { path: null, text, module, printed, identical: difference === null, difference };
}

/** Read a `.sir` fixture file, parse it, print it back and report whether the round trip is exact.
 *
 * A file that does not parse throws the `SirTextError` of `text.ts`: a fixture in the snapshot
 * corpus is expected to be a readable module, and the malformed ones live in their own folder.
 */
export function roundTripFixture(path: string): RoundTrip {
  const text = readFileSync(path, "utf8");
  const module = parseModule(text);
  const printed = printModule(module);
  const difference = firstDifference(text, printed);
  return { path, text, module, printed, identical: difference === null, difference };
}
