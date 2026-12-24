/** Setu compiler — the conformance corpus format (WP-030, PASS-042).
 *
 * The corpus is a directory of cases. One case is two files that share an id:
 *
 *     cases/<id>.setu            the Setu source
 *     cases/<id>.expected.json   the expectation: what that source must do
 *
 * The id is the file stem, and it is the name a failure is reported under. Both files sit in the
 * same directory; there is no nesting and no manifest, so adding a case is adding two files.
 *
 * ## The expectation file
 *
 * One JSON object with these fields (every field except `id` and `kind` has a default):
 *
 *     id                 string, required; must equal the file stem
 *     kind               "run" | "reject", required
 *     targets            string[], default ["js"]; the targets the case is written for. This is
 *                        the target-specific flag: a case that is only meaningful on one target
 *                        lists that target alone, and the runner never runs it on another.
 *     expectStdout       string, default ""; the exact standard output of the run
 *     expectExitCode     integer >= 0, default 0; the process exit code of the run
 *     expectDiagnostics  string[], default []; the diagnostic codes the compile must report
 *
 * A `run` case is compiled and executed: the compile must be clean (no diagnostic of severity
 * "error"), the exit code must equal `expectExitCode`, and the stdout must equal `expectStdout`
 * after one trailing newline is removed from both sides (the last `print` ends its line, and
 * writing `"45\nnegative\n"` in JSON for every case is noise).
 *
 * A `reject` case is compiled only: the compile must report at least one error diagnostic, every
 * code in `expectDiagnostics` must be among the codes reported, and the first code reported must
 * be one of them (the primary diagnostic is named, the cascade behind it is not pinned).
 * `expectStdout` must be empty and `expectExitCode` must be 0 for a reject case, because it is
 * never executed.
 *
 * ## Loading
 *
 * `loadCorpus(directory)` reads the directory once, synchronously, and returns the cases in
 * ascending id order under a code-unit comparison — not a locale comparison, so the order is the
 * same on every machine. The loader never throws: a case it cannot read becomes an issue (a file
 * name and a message) and is left out of `cases`. An issue is a failure of the corpus, not a
 * silent skip: the runner counts it.
 *
 * Every unknown field is an issue, so a typo (`expectStdOut`) is reported instead of ignored.
 * Files in the directory that are neither `.setu` nor `.expected.json` (a README, a note) are
 * ignored.
 *
 * Plan: PASS-042 (conformance runner), T-038 (cross-target stdout parity), T-039 (cross-target
 * error parity), WP-030.
 */

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

/** The suffix of a case's source file. */
export const CASE_SUFFIX = ".setu";

/** The suffix of a case's expectation file. The expectation of `x.setu` is `x.expected.json`. */
export const EXPECTATION_SUFFIX = ".expected.json";

/** The targets a case may name by default: the one backend that exists in this build. */
export const DEFAULT_TARGETS: readonly string[] = ["js"];

/** The two kinds of case. */
export type ConformanceCaseKind = "run" | "reject";

/** Every kind, in the order the documentation lists them. */
export const CASE_KINDS: readonly ConformanceCaseKind[] = ["run", "reject"];

/** The expectation of one case: everything the expectation file says. */
export interface CaseExpectation {
  /** The case id: the file stem, and the name a failure is reported under. */
  readonly id: string;
  /** `run` compiles and executes the case; `reject` expects the compile to fail. */
  readonly kind: ConformanceCaseKind;
  /** The targets the case is written for. Non-empty; `["js"]` by default. */
  readonly targets: readonly string[];
  /** The exact standard output of the run, without the trailing newline. */
  readonly expectStdout: string;
  /** The exit code of the run. 0 for a `reject` case. */
  readonly expectExitCode: number;
  /** The diagnostic codes the compile must report, in the order they are named. */
  readonly expectDiagnostics: readonly string[];
}

/** One case of the corpus: its expectation and its source text. */
export interface ConformanceCase extends CaseExpectation {
  /** The Setu source of the case, verbatim. */
  readonly source: string;
}

/** Something wrong with the corpus itself: a file that could not be read or does not parse. */
export interface CorpusIssue {
  /** The file the issue is about, relative to the corpus directory. */
  readonly file: string;
  /** What is wrong, as one sentence. */
  readonly message: string;
}

/** The result of loading a corpus directory. */
export interface LoadedCorpus {
  /** The directory the corpus was read from. */
  readonly directory: string;
  /** The cases, in ascending id order. */
  readonly cases: readonly ConformanceCase[];
  /** The files the loader could not turn into a case, in file-name order. */
  readonly issues: readonly CorpusIssue[];
}

/** The result of parsing one expectation file. */
export interface ExpectationParseResult {
  /** The expectation, or `null` when the file has an issue. */
  readonly expectation: CaseExpectation | null;
  /** What is wrong with the file, in the order the fields are checked. */
  readonly issues: readonly string[];
}

/** The fields an expectation object may carry. Anything else is an issue. */
const EXPECTATION_FIELDS: readonly string[] = [
  "id",
  "kind",
  "targets",
  "expectStdout",
  "expectExitCode",
  "expectDiagnostics",
];

/** A message for a thrown value. */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** A JSON object, as opposed to a JSON array or a primitive. */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The code-unit order the corpus is sorted in: no locale, the same on every machine. */
export function compareIds(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/** Parse one expectation file for the case `id`. Never throws: a bad file is an issue. */
export function parseExpectation(text: string, id: string): ExpectationParseResult {
  const issues: string[] = [];

  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (error) {
    return { expectation: null, issues: [`not valid JSON: ${messageOf(error)}`] };
  }
  if (!isPlainObject(data)) {
    return { expectation: null, issues: ["the expectation must be a JSON object"] };
  }

  for (const key of Object.keys(data).sort(compareIds)) {
    if (!EXPECTATION_FIELDS.includes(key)) issues.push(`unknown field '${key}'`);
  }

  const rawId = data["id"];
  if (typeof rawId !== "string") {
    issues.push("'id' is required and must be a string");
  } else if (rawId !== id) {
    issues.push(`'id' is '${rawId}' but the case file is '${id}${CASE_SUFFIX}'`);
  }

  const rawKind = data["kind"];
  let kind: ConformanceCaseKind = "run";
  if (rawKind !== "run" && rawKind !== "reject") {
    issues.push(`'kind' is required and must be one of ${CASE_KINDS.join(", ")}`);
  } else {
    kind = rawKind;
  }

  const targets = readStringList(data, "targets", issues);
  const expectDiagnostics = readStringList(data, "expectDiagnostics", issues);
  const expectStdout = readString(data, "expectStdout", issues);
  const expectExitCode = readExitCode(data, issues);

  if (targets !== null && targets.length === 0) {
    issues.push("'targets' must name at least one target");
  }

  const effectiveTargets = targets ?? DEFAULT_TARGETS;
  const effectiveStdout = expectStdout ?? "";
  const effectiveExitCode = expectExitCode ?? 0;
  const effectiveDiagnostics = expectDiagnostics ?? [];

  if (kind === "reject") {
    if (effectiveStdout !== "") {
      issues.push("a 'reject' case is never executed, so 'expectStdout' must be empty");
    }
    if (effectiveExitCode !== 0) {
      issues.push("a 'reject' case is never executed, so 'expectExitCode' must be 0");
    }
  }
  if (kind === "run" && effectiveDiagnostics.length > 0) {
    issues.push("a 'run' case must compile clean, so 'expectDiagnostics' must be empty");
  }

  if (issues.length > 0) return { expectation: null, issues };

  return {
    expectation: {
      id,
      kind,
      targets: effectiveTargets,
      expectStdout: effectiveStdout,
      expectExitCode: effectiveExitCode,
      expectDiagnostics: effectiveDiagnostics,
    },
    issues: [],
  };
}

/** A string field: `null` when absent or wrong (an issue is recorded), the default applies. */
function readString(data: Record<string, unknown>, field: string, issues: string[]): string | null {
  if (!(field in data)) return null;
  const value = data[field];
  if (typeof value !== "string") {
    issues.push(`'${field}' must be a string`);
    return null;
  }
  return value;
}

/** A string-list field: `null` when absent or wrong (an issue is recorded). */
function readStringList(
  data: Record<string, unknown>,
  field: string,
  issues: string[],
): readonly string[] | null {
  if (!(field in data)) return null;
  const value = data[field];
  if (!Array.isArray(value) || !value.every((item) => typeof item === "string")) {
    issues.push(`'${field}' must be an array of strings`);
    return null;
  }
  return value as string[];
}

/** The exit code: a non-negative integer, or `null` when absent or wrong (issue recorded). */
function readExitCode(data: Record<string, unknown>, issues: string[]): number | null {
  if (!("expectExitCode" in data)) return null;
  const value = data["expectExitCode"];
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    issues.push("'expectExitCode' must be a non-negative integer");
    return null;
  }
  return value;
}

/** The expectation file name of a case id. */
export function expectationFileName(id: string): string {
  return `${id}${EXPECTATION_SUFFIX}`;
}

/** The source file name of a case id. */
export function caseFileName(id: string): string {
  return `${id}${CASE_SUFFIX}`;
}

/** Load one corpus directory: every `<id>.setu` with its `<id>.expected.json`, in id order.
 *
 * Never throws. A directory that cannot be read, a case with no expectation, an expectation with
 * no case, an expectation that does not parse or that disagrees with its file name all become an
 * issue, and the case is left out of `cases`.
 */
export function loadCorpus(directory: string): LoadedCorpus {
  let names: string[];
  try {
    names = readdirSync(directory, { withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => entry.name);
  } catch (error) {
    return {
      directory,
      cases: [],
      issues: [{ file: directory, message: `cannot read the corpus directory: ${messageOf(error)}` }],
    };
  }

  const caseFiles = names.filter((name) => name.endsWith(CASE_SUFFIX)).sort(compareIds);
  const expectationFiles = new Set(
    names.filter((name) => name.endsWith(EXPECTATION_SUFFIX)).sort(compareIds),
  );

  const cases: ConformanceCase[] = [];
  const issues: CorpusIssue[] = [];

  for (const name of caseFiles) {
    const id = name.slice(0, name.length - CASE_SUFFIX.length);
    const expectationName = expectationFileName(id);
    if (!expectationFiles.has(expectationName)) {
      issues.push({ file: name, message: `no expectation file '${expectationName}'` });
      continue;
    }
    expectationFiles.delete(expectationName);

    let source: string;
    try {
      source = readFileSync(join(directory, name), "utf8");
    } catch (error) {
      issues.push({ file: name, message: `cannot read the source: ${messageOf(error)}` });
      continue;
    }

    let expectationText: string;
    try {
      expectationText = readFileSync(join(directory, expectationName), "utf8");
    } catch (error) {
      issues.push({ file: expectationName, message: `cannot read the expectation: ${messageOf(error)}` });
      continue;
    }

    const parsed = parseExpectation(expectationText, id);
    for (const issue of parsed.issues) {
      issues.push({ file: expectationName, message: issue });
    }
    if (parsed.expectation === null) continue;
    cases.push({ ...parsed.expectation, source });
  }

  for (const orphan of [...expectationFiles].sort(compareIds)) {
    issues.push({ file: orphan, message: `no case file '${orphan.slice(0, orphan.length - EXPECTATION_SUFFIX.length)}${CASE_SUFFIX}'` });
  }

  cases.sort((a, b) => compareIds(a.id, b.id));
  issues.sort((a, b) => compareIds(a.file, b.file));
  return { directory, cases, issues };
}
