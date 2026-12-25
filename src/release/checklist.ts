/** Setu Forge — the release checklist (WP-109, "Release checklist, artifacts and hashes").
 *
 * Plan: `docs/setu-plan/07-engineering/workpackages/WP-109.md` — "Release checklist, artifacts and
 * hashes." `docs/setu-plan/05-agents/release-agent.md` — "Owns the release checklist, version
 * bumps and the artifact hashes." The package ships the checklist; `tools/gen-release-artifacts.mjs`
 * ships the artifacts and the hashes; `tests/release/checklist.test.ts` is the acceptance test.
 *
 * The checklist is seven items, each read from the repository and nothing else — no network, no
 * clock, no git:
 *
 * | id | what has to hold |
 * |---|---|
 * | `gate-green` | the latest verification report under `ops/verifies/` records `VERIFY PASSED` |
 * | `ledger-complete` | every work package in `ops/workpackages.json` has an `ops/ledger.json` entry whose status is one of the nine lane statuses of `tools/ledger.py` |
 * | `changelog-entry` | `CHANGELOG.md` has a version heading for the package version — `## 0.0.1`, `## [0.0.1] - 2026-01-01` or `## v0.0.1` |
 * | `version-match` | the newest released heading of `CHANGELOG.md` names the version in `package.json` |
 * | `docs-check` | the docs checks (`tools/check_docs.py`, `tools/check_docs_extra.py`) are clean |
 * | `license` | `LICENSE` is present, non-empty, and names the license `package.json` declares |
 * | `owner-identity` | `ops/owner.json` carries a name and an email, and the name is the `author` of `package.json` |
 *
 * `changelog-entry` and `version-match` are two questions, not one: a changelog that holds a
 * section for 0.0.1 and a newer section for 0.0.2 answers yes to the first and no to the second.
 * `## Unreleased` is not a version heading; it is where entries are collected before a version
 * is cut, so a changelog that has only `## Unreleased` fails both items.
 *
 * Reading is injected
 * -------------------
 * `runReleaseChecklist` takes a `ReleaseReader` — `readText`, `listFiles` and `runDocsCheck` —
 * so the test drives the checklist over a fixture tree and over its own broken copies of it,
 * and the repository run (`createRepoReader(root)`) reads the real files. Nothing in the
 * checklist touches the filesystem itself.
 *
 * The report
 * ----------
 * `ReleaseChecklistReport` is `{ ok, version, items, failed }`: one `ReleaseCheckItem`
 * (`id`, `title`, `passed`, `detail`) per item in the fixed order above, `failed` the ids that
 * did not pass, and `ok` true when `failed` is empty. `renderChecklistReport` prints it as a
 * `PASS`/`FAIL` line per item; it prints nothing but the items, so the report is the same text
 * on every run.
 */

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** The repository file the checklist reads for the gate result: the reports folder. */
export const VERIFY_REPORTS_DIR = "ops/verifies";

/** The line a verification report carries when the gate was green. */
export const VERIFY_PASSED_MARK = "VERIFY PASSED";

/** The lane statuses of `tools/ledger.py`, in the order the pipeline runs them. */
export const LEDGER_STATUSES = [
  "pending",
  "briefed",
  "in-progress",
  "implemented",
  "verified",
  "reviewed",
  "needs-fix",
  "merged",
  "blocked",
] as const;

/** The docs checks the gate runs, in the order the gate runs them. */
export const DOCS_CHECK_SCRIPTS = ["tools/check_docs.py", "tools/check_docs_extra.py"] as const;

/** The seven items, in the order the report lists them. */
export const RELEASE_CHECK_IDS = [
  "gate-green",
  "ledger-complete",
  "changelog-entry",
  "version-match",
  "docs-check",
  "license",
  "owner-identity",
] as const;

/** The id of one checklist item. */
export type ReleaseCheckId = (typeof RELEASE_CHECK_IDS)[number];

/** What a docs check run reports back: whether it was clean, one line about it, and its findings. */
export interface DocsCheckResult {
  readonly ok: boolean;
  readonly detail: string;
  readonly findings: readonly string[];
}

/** Where the checklist reads the repository from. The test injects a reader over a fixture; the
 *  repository run is `createRepoReader(root)`. Every path is repo-relative with `/` separators. */
export interface ReleaseReader {
  /** The text of `path`, or `null` when the file does not exist or cannot be read. */
  readText(path: string): string | null;
  /** Every file under `folder`, recursively, repo-relative and sorted, or `[]` when it is absent. */
  listFiles(folder: string): readonly string[];
  /** Run the docs checks and report whether they were clean. */
  runDocsCheck(): DocsCheckResult;
}

/** The result of one item. `detail` is one line saying what the check read and what it found. */
export interface ReleaseCheckItem {
  readonly id: ReleaseCheckId;
  readonly title: string;
  readonly passed: boolean;
  readonly detail: string;
}

/** The checklist report: one item per check, the ids that failed, and the overall verdict. */
export interface ReleaseChecklistReport {
  readonly ok: boolean;
  /** The version the checklist was run for: the `version` of `package.json` unless one was given. */
  readonly version: string;
  readonly items: readonly ReleaseCheckItem[];
  readonly failed: readonly ReleaseCheckId[];
}

/** Options for the repository reader. `runDocsCheck` replaces the python docs checks — the test
 *  uses it to drive the item without running python, and a fixture has no docs to check. */
export interface RepoReaderOptions {
  readonly runDocsCheck?: () => DocsCheckResult;
}

/** Walk `folder` under `root` and return every file, repo-relative, sorted by path. A folder that
 *  does not exist has no files. */
function walkFiles(root: string, folder: string): readonly string[] {
  const start = join(root, folder);
  if (!existsSync(start)) return [];
  const out: string[] = [];
  const walk = (relative: string): void => {
    const entries = readdirSync(join(start, relative), { withFileTypes: true });
    for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      const next = relative === "" ? entry.name : `${relative}/${entry.name}`;
      if (entry.isDirectory()) walk(next);
      else if (entry.isFile()) out.push(`${folder}/${next}`);
    }
  };
  walk("");
  return out.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/** Run one docs check script from the repository root and report its exit code and last line. */
function runDocsScript(root: string, script: string): DocsCheckResult {
  const path = join(root, script);
  if (!existsSync(path)) {
    return { ok: false, detail: `${script} is not in the repository`, findings: [`${script}: missing`] };
  }
  const run = spawnSync("python3", [path], { cwd: root, encoding: "utf8" });
  if (run.error !== undefined) {
    return {
      ok: false,
      detail: `${script} did not run: ${run.error.message}`,
      findings: [`${script}: ${run.error.message}`],
    };
  }
  const output = `${run.stdout ?? ""}${run.stderr ?? ""}`.trimEnd();
  const lines = output === "" ? [] : output.split("\n");
  const last = lines[lines.length - 1] ?? "";
  if (run.status === 0) return { ok: true, detail: `${script}: ${last}`, findings: [] };
  return {
    ok: false,
    detail: `${script} exited ${String(run.status)}: ${last}`,
    findings: lines.filter((line) => line !== ""),
  };
}

/** Run both docs checks of the gate, in order, and stop at the first one that is not clean. */
export function runDocsChecks(root: string): DocsCheckResult {
  const findings: string[] = [];
  const details: string[] = [];
  for (const script of DOCS_CHECK_SCRIPTS) {
    const result = runDocsScript(root, script);
    details.push(result.detail);
    findings.push(...result.findings);
    if (!result.ok) return { ok: false, detail: details.join("; "), findings };
  }
  return { ok: true, detail: details.join("; "), findings: [] };
}

/** A reader over the repository at `root`. `readText` returns `null` for a missing file rather
 *  than throwing, so an item reports a missing file instead of the checklist crashing. */
export function createRepoReader(root: string, options: RepoReaderOptions = {}): ReleaseReader {
  return {
    readText(path: string): string | null {
      const file = join(root, path);
      if (!existsSync(file)) return null;
      try {
        return readFileSync(file, "utf8");
      } catch {
        return null;
      }
    },
    listFiles(folder: string): readonly string[] {
      return walkFiles(root, folder);
    },
    runDocsCheck(): DocsCheckResult {
      if (options.runDocsCheck !== undefined) return options.runDocsCheck();
      return runDocsChecks(root);
    },
  };
}

/** A parsed JSON object, or the reason it could not be read. */
type JsonRead =
  | { readonly ok: true; readonly value: Record<string, unknown> }
  | { readonly ok: false; readonly error: string };

/** Read `path` through the reader and parse it as a JSON object. */
function readJsonObject(reader: ReleaseReader, path: string): JsonRead {
  const text = reader.readText(path);
  if (text === null) return { ok: false, error: `${path} is missing` };
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, error: `${path} is not JSON: ${message}` };
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { ok: false, error: `${path} is not a JSON object` };
  }
  return { ok: true, value: value as Record<string, unknown> };
}

/** A non-empty string field of a JSON object, trimmed, or `""` when it is absent or not a string. */
function stringField(object: Record<string, unknown>, name: string): string {
  const value = object[name];
  return typeof value === "string" ? value.trim() : "";
}

/** The `author` of a `package.json` as a name: `"Vivek Chaudhary"` or `{ "name": "…" }`. */
function packageAuthor(pkg: Record<string, unknown>): string {
  const author = pkg["author"];
  if (typeof author === "string") return author.trim();
  if (typeof author === "object" && author !== null && !Array.isArray(author)) {
    return stringField(author as Record<string, unknown>, "name");
  }
  return "";
}

/** A version heading of the changelog: the version it names and the line it was read from. */
export interface ChangelogHeading {
  readonly line: string;
  readonly version: string;
}

/** The `## ` headings of `CHANGELOG.md` that name a version, in file order. `## Unreleased` names
 *  none and is not listed. `## 0.0.1`, `## [0.0.1] - 2026-01-01` and `## v0.0.1` all do. */
export function changelogVersionHeadings(text: string): readonly ChangelogHeading[] {
  const headings: ChangelogHeading[] = [];
  for (const line of text.split("\n")) {
    if (!line.startsWith("## ")) continue;
    const title = line.slice(3).trim();
    const match = /^\[?v?(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?)\]?(?:\s|$)/.exec(title);
    const version = match?.[1];
    if (version !== undefined) headings.push({ line: line.trimEnd(), version });
  }
  return headings;
}

/** The item: the gate is green. The latest report under `ops/verifies/`, by file name, has to
 *  record `VERIFY PASSED`; a repository with no report at all has no green gate on record. */
function checkGateGreen(reader: ReleaseReader): ReleaseCheckItem {
  const id: ReleaseCheckId = "gate-green";
  const title = "The verification gate is green";
  const reports = reader.listFiles(VERIFY_REPORTS_DIR).filter((path) => path.endsWith(".md"));
  const latest = reports[reports.length - 1];
  if (latest === undefined) {
    return { id, title, passed: false, detail: `no verification report under ${VERIFY_REPORTS_DIR}/` };
  }
  const text = reader.readText(latest) ?? "";
  if (!text.includes(VERIFY_PASSED_MARK)) {
    return { id, title, passed: false, detail: `${latest} does not record ${VERIFY_PASSED_MARK}` };
  }
  return { id, title, passed: true, detail: `${latest} records ${VERIFY_PASSED_MARK}` };
}

/** The item: the ledger is complete. Every work package the index lists has an entry in
 *  `ops/ledger.json`, its status is one of the nine lane statuses, and the ledger names no work
 *  package the index does not have. */
function checkLedgerComplete(reader: ReleaseReader): ReleaseCheckItem {
  const id: ReleaseCheckId = "ledger-complete";
  const title = "The ledger covers every work package";
  const index = readJsonObject(reader, "ops/workpackages.json");
  if (!index.ok) return { id, title, passed: false, detail: index.error };
  const ledger = readJsonObject(reader, "ops/ledger.json");
  if (!ledger.ok) return { id, title, passed: false, detail: ledger.error };

  const listed = index.value["workpackages"];
  if (!Array.isArray(listed)) {
    return { id, title, passed: false, detail: "ops/workpackages.json has no workpackages array" };
  }
  const ids: string[] = [];
  for (const entry of listed) {
    if (typeof entry === "object" && entry !== null && !Array.isArray(entry)) {
      const entryId = stringField(entry as Record<string, unknown>, "id");
      if (entryId !== "") ids.push(entryId);
    }
  }

  const entries = ledger.value["workpackages"];
  if (typeof entries !== "object" || entries === null || Array.isArray(entries)) {
    return { id, title, passed: false, detail: "ops/ledger.json has no workpackages object" };
  }
  const record = entries as Record<string, unknown>;
  const known = new Set<string>(LEDGER_STATUSES);

  const missing: string[] = [];
  const invalid: string[] = [];
  const notMerged: string[] = [];
  for (const workPackage of ids) {
    const entry = record[workPackage];
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      missing.push(workPackage);
      continue;
    }
    const status = stringField(entry as Record<string, unknown>, "status");
    if (!known.has(status)) invalid.push(`${workPackage}: ${status === "" ? "no status" : status}`);
    else if (status !== "merged") notMerged.push(workPackage);
  }
  const listedSet = new Set<string>(ids);
  const extra = Object.keys(record).filter((key) => !listedSet.has(key)).sort();

  const findings: string[] = [];
  if (missing.length > 0) findings.push(`${missing.length} missing from ops/ledger.json (${missing.join(", ")})`);
  if (invalid.length > 0) findings.push(`${invalid.length} with a status not in tools/ledger.py (${invalid.join(", ")})`);
  if (extra.length > 0) findings.push(`${extra.length} in the ledger that the index does not list (${extra.join(", ")})`);
  if (findings.length > 0) return { id, title, passed: false, detail: findings.join("; ") };
  return {
    id,
    title,
    passed: true,
    detail: `${ids.length} of ${ids.length} work packages have a ledger entry with a lane status; ${notMerged.length} not merged yet`,
  };
}

/** The item: the changelog has an entry for the version — a version heading that names it. */
function checkChangelogEntry(reader: ReleaseReader, version: string): ReleaseCheckItem {
  const id: ReleaseCheckId = "changelog-entry";
  const title = "The changelog has an entry for the version";
  if (version === "") return { id, title, passed: false, detail: "no version to look for (package.json has none)" };
  const text = reader.readText("CHANGELOG.md");
  if (text === null) return { id, title, passed: false, detail: "CHANGELOG.md is missing" };
  const headings = changelogVersionHeadings(text);
  const found = headings.find((heading) => heading.version === version);
  if (found === undefined) {
    return {
      id,
      title,
      passed: false,
      detail: `CHANGELOG.md has no heading for ${version} (${headings.length} version headings)`,
    };
  }
  return { id, title, passed: true, detail: `CHANGELOG.md has "${found.line}"` };
}

/** The item: the version in `package.json` is the newest released heading of `CHANGELOG.md`. */
function checkVersionMatch(reader: ReleaseReader, version: string, pkg: JsonRead): ReleaseCheckItem {
  const id: ReleaseCheckId = "version-match";
  const title = "The package version is the newest changelog version";
  if (!pkg.ok) return { id, title, passed: false, detail: pkg.error };
  if (version === "") return { id, title, passed: false, detail: "package.json has no version" };
  const text = reader.readText("CHANGELOG.md");
  if (text === null) return { id, title, passed: false, detail: "CHANGELOG.md is missing" };
  const headings = changelogVersionHeadings(text);
  const newest = headings[0];
  if (newest === undefined) {
    return { id, title, passed: false, detail: "CHANGELOG.md has no version heading" };
  }
  if (newest.version !== version) {
    return {
      id,
      title,
      passed: false,
      detail: `package.json is ${version}, the newest changelog heading is ${newest.version}`,
    };
  }
  return { id, title, passed: true, detail: `package.json ${version} is the newest changelog heading` };
}

/** The item: the docs checks are clean. */
function checkDocsClean(reader: ReleaseReader): ReleaseCheckItem {
  const id: ReleaseCheckId = "docs-check";
  const title = "The docs checks are clean";
  const result = reader.runDocsCheck();
  if (!result.ok) {
    const findings = result.findings.length === 0 ? "" : ` (${result.findings.slice(0, 3).join("; ")})`;
    return { id, title, passed: false, detail: `${result.detail}${findings}` };
  }
  return { id, title, passed: true, detail: result.detail === "" ? "clean" : result.detail };
}

/** The item: the license is present and is the one `package.json` declares. */
function checkLicense(reader: ReleaseReader, pkg: JsonRead): ReleaseCheckItem {
  const id: ReleaseCheckId = "license";
  const title = "The license is present";
  if (!pkg.ok) return { id, title, passed: false, detail: pkg.error };
  const declared = stringField(pkg.value, "license");
  if (declared === "") return { id, title, passed: false, detail: "package.json declares no license" };
  const text = reader.readText("LICENSE");
  if (text === null) return { id, title, passed: false, detail: "LICENSE is missing" };
  if (text.trim() === "") return { id, title, passed: false, detail: "LICENSE is empty" };
  if (!text.toLowerCase().includes(declared.toLowerCase())) {
    return { id, title, passed: false, detail: `LICENSE does not name ${declared}` };
  }
  return { id, title, passed: true, detail: `LICENSE names ${declared} (${text.length} bytes)` };
}

/** The item: the owner identity. `ops/owner.json` carries a name and an email, and the name is
 *  the `author` of `package.json` — the checklist is run for the owner's release, not a lane's. */
function checkOwnerIdentity(reader: ReleaseReader, pkg: JsonRead): ReleaseCheckItem {
  const id: ReleaseCheckId = "owner-identity";
  const title = "The owner identity is set";
  const owner = readJsonObject(reader, "ops/owner.json");
  if (!owner.ok) return { id, title, passed: false, detail: owner.error };
  const name = stringField(owner.value, "name");
  const email = stringField(owner.value, "email");
  if (name === "") return { id, title, passed: false, detail: "ops/owner.json has no name" };
  if (email === "" || !email.includes("@")) {
    return { id, title, passed: false, detail: "ops/owner.json has no email address" };
  }
  if (!pkg.ok) return { id, title, passed: false, detail: pkg.error };
  const author = packageAuthor(pkg.value);
  if (author !== name) {
    return {
      id,
      title,
      passed: false,
      detail: `package.json author is "${author}", ops/owner.json name is "${name}"`,
    };
  }
  return { id, title, passed: true, detail: `${name} <${email}> is the package author` };
}

/** Run the checklist against the repository the reader reads. `version` defaults to the `version`
 *  of `package.json`. The items are always all seven, in the order of `RELEASE_CHECK_IDS`. */
export function runReleaseChecklist(reader: ReleaseReader, version?: string): ReleaseChecklistReport {
  const pkg = readJsonObject(reader, "package.json");
  const resolved = version ?? (pkg.ok ? stringField(pkg.value, "version") : "");

  const items: readonly ReleaseCheckItem[] = [
    checkGateGreen(reader),
    checkLedgerComplete(reader),
    checkChangelogEntry(reader, resolved),
    checkVersionMatch(reader, resolved, pkg),
    checkDocsClean(reader),
    checkLicense(reader, pkg),
    checkOwnerIdentity(reader, pkg),
  ];
  const failed = items.filter((item) => !item.passed).map((item) => item.id);
  return { ok: failed.length === 0, version: resolved, items, failed };
}

/** The report as text: a heading line with the version and the verdict, then one `PASS` or `FAIL`
 *  line per item with its detail. Nothing else — no path, no clock — so two runs are the same
 *  text. */
export function renderChecklistReport(report: ReleaseChecklistReport): string {
  const lines: string[] = [
    `release checklist ${report.version === "" ? "(no version)" : report.version}: ${report.ok ? "PASS" : `FAIL (${report.failed.length} of ${report.items.length})`}`,
  ];
  for (const item of report.items) {
    lines.push(`${item.passed ? "PASS" : "FAIL"} ${item.id} — ${item.title}: ${item.detail}`);
  }
  return lines.join("\n");
}
