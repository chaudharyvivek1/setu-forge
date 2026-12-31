/** WP-109 acceptance test — "release: checklist and artifact hashes".
 *
 * Plan: `docs/setu-plan/07-engineering/workpackages/WP-109.md` — "Release checklist, artifacts and
 * hashes." `docs/setu-plan/05-agents/release-agent.md` — "Owns the release checklist, version
 * bumps and the artifact hashes."
 *
 * The package is two pieces and this file is the test of both:
 *
 *   `process/release/checklist.ts`      the seven-item release checklist, read through an injected
 *                                   `ReleaseReader` so a fixture tree can stand in for the repo;
 *   `tools/gen-release-artifacts.mjs` the release file set, its sha256 manifest, `SHA256SUMS` and
 *                                   the deterministic tarball.
 *
 * Sections:
 *
 *   1. "release: checklist and artifact hashes" — the acceptance test. The checklist passes on
 *      the good fixture `tests/fixtures/release/good` (seven of seven items, verdict PASS); it
 *      fails when the changelog has no entry for the version; the manifest hashes are stable
 *      across runs and equal the test's own sha256 of the files; and one changed file changes
 *      its hash — and only its hash — in the manifest.
 *   2. "release: the checklist fails on each broken item" — one broken copy of the fixture per
 *      item: a gate that is not green, a ledger that is short or holds an unknown status, a
 *      version the changelog does not have, a newer changelog version than the package, a docs
 *      check that is not clean, a missing or mismatched license, an owner with no email or a
 *      different name than the package author.
 *   3. "release: the checklist reads the repository's own release facts" — the same checklist
 *      over the real repository: the version it reads is `package.json`'s, the gate, the ledger,
 *      the license and the owner identity hold, and `ok` is true exactly when nothing failed.
 *   4. "release: the changelog headings" — `## 0.0.1`, `## [0.0.1] - 2026-01-01`, `## v0.0.1`
 *      are version headings; `## Unreleased` is not.
 *   5. "release: the artifact generator" — the manifest's file set and order, `SHA256SUMS` is
 *      what `sha256sum -c` reads, the tarball is a real ustar archive of the same files at
 *      `<name>-<version>/<path>` with checksummed headers and no clock, `--check` is a gate, and
 *      a bad version or an unbuilt tree exits 2 without writing anything.
 *
 * The compiled test runs from `dist/tests/release`, so the repository root is three levels up.
 * Every copy of the fixture is made in a scratch directory under the system temp folder and
 * removed when the test finishes; the fixture in the repository is never written to.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

import {
  RELEASE_CHECK_IDS,
  changelogVersionHeadings,
  createRepoReader,
  renderChecklistReport,
  runReleaseChecklist,
  type DocsCheckResult,
  type ReleaseChecklistReport,
} from "../../process/release/checklist.js";

/** The compiled test runs from dist/tests/release, so the repository root is three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(here, "..", "..", "..");

const FIXTURE = join(ROOT, "tests", "fixtures", "release", "good");
const GENERATOR = join(ROOT, "tools", "gen-release-artifacts.mjs");

/** The file set of the fixture's manifest, sorted by path. */
const FIXTURE_FILES = [
  "CHANGELOG.md",
  "LICENSE",
  "README.md",
  "dist/process/release/checklist.js",
  "dist/src/cli.js",
  "dist/src/main.js",
  "package.json",
];

/** The docs check a fixture run uses: a fixture has no docs for the python checkers to read. */
function cleanDocs(): DocsCheckResult {
  return { ok: true, detail: "stubbed clean docs check", findings: [] };
}

/** A reader over the tree at `dir`. `docsCheck` defaults to the stub above; the repository run
 *  passes the real check when the test asks for it. */
function readerFor(dir: string, docsCheck: () => DocsCheckResult = cleanDocs) {
  return createRepoReader(dir, { runDocsCheck: docsCheck });
}

/** A scratch directory removed when the test finishes. */
function scratch(t: { after: (fn: () => void) => void }, prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** A scratch copy of the good fixture, so a test can break one thing in it. */
function brokenFixture(t: { after: (fn: () => void) => void }, prefix: string): string {
  const dir = join(scratch(t, prefix), "repo");
  cpSync(FIXTURE, dir, { recursive: true });
  return dir;
}

/** Replace the whole text of `path` inside `dir` with `edit(text)`. */
function editFile(dir: string, path: string, edit: (text: string) => string): void {
  const file = join(dir, path);
  writeFileSync(file, edit(readFileSync(file, "utf8")));
}

/** The sha256 the test computes itself, not one the generator reported. */
function ownSha256(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** The result of one run of the generator. */
interface Run {
  readonly status: number;
  readonly out: string;
}

/** Run the generator from the repository root, the way a person would. */
function run(...args: readonly string[]): Run {
  const r = spawnSync(process.execPath, [GENERATOR, ...args], { cwd: ROOT, encoding: "utf8" });
  assert.equal(r.error, undefined, `node could not start the generator: ${String(r.error)}`);
  return { status: r.status ?? -1, out: `${r.stdout ?? ""}${r.stderr ?? ""}` };
}

/** One file record of a manifest. */
interface ManifestFile {
  readonly path: string;
  readonly size: number;
  readonly sha256: string;
}

/** The manifest as the generator writes it. */
interface Manifest {
  readonly schemaVersion: number;
  readonly name: string;
  readonly version: string;
  readonly generatedBy: string;
  readonly fileCount: number;
  readonly totalBytes: number;
  readonly files: readonly ManifestFile[];
}

/** Read `manifest.json` from an output folder. */
function readManifest(outDir: string): Manifest {
  return JSON.parse(readFileSync(join(outDir, "manifest.json"), "utf8")) as Manifest;
}

/** The manifest record for `path`, failing the test when the manifest has none. */
function recordOf(manifest: Manifest, path: string): ManifestFile {
  const record = manifest.files.find((file) => file.path === path);
  assert.notEqual(record, undefined, `the manifest has no record for ${path}`);
  return record as ManifestFile;
}

/** A NUL-terminated string from a tar header field. */
function cstring(field: Buffer): string {
  const end = field.indexOf(0);
  return (end === -1 ? field : field.subarray(0, end)).toString("utf8");
}

/** One entry of the tarball. */
interface TarEntry {
  readonly name: string;
  readonly size: number;
  readonly bytes: Buffer;
}

/** Read the tarball back: its entries in order, with their bytes, checking every header
 *  checksum on the way. The test's own reading of the archive, not a copy of the writer. */
function readTarGz(path: string): readonly TarEntry[] {
  const tar = gunzipSync(readFileSync(path));
  const entries: TarEntry[] = [];
  let offset = 0;
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    if ([...header].every((byte) => byte === 0)) break;
    // The checksum: the sum of the header bytes with the checksum field itself read as spaces.
    const stored = parseInt(cstring(header.subarray(148, 156)).trim(), 8);
    let sum = 0;
    for (let index = 0; index < 512; index += 1) {
      const byte = index >= 148 && index < 156 ? 32 : (header[index] ?? 0);
      sum += byte;
    }
    assert.equal(sum, stored, `tar header checksum at offset ${offset}`);
    assert.equal(cstring(header.subarray(257, 263)), "ustar", "tar magic");
    const name = cstring(header.subarray(0, 100));
    const prefix = cstring(header.subarray(345, 500));
    const size = parseInt(cstring(header.subarray(124, 136)).trim(), 8);
    const start = offset + 512;
    entries.push({
      name: prefix === "" ? name : `${prefix}/${name}`,
      size,
      bytes: tar.subarray(start, start + size),
    });
    offset = start + Math.ceil(size / 512) * 512;
  }
  return entries;
}

/** The ids of the items that failed, in report order. */
function failedIds(report: ReleaseChecklistReport): readonly string[] {
  return report.failed;
}

test("release: checklist and artifact hashes", async (t) => {
  await t.test("the checklist passes on the good fixture", () => {
    const report = runReleaseChecklist(readerFor(FIXTURE));

    assert.equal(report.version, "0.0.1");
    assert.deepEqual(
      report.items.map((item) => item.id),
      [...RELEASE_CHECK_IDS],
      "the report lists the seven items in their fixed order",
    );
    assert.equal(report.items.length, 7);
    for (const item of report.items) {
      assert.equal(item.passed, true, `${item.id} failed: ${item.detail}`);
      assert.notEqual(item.detail.trim(), "", `${item.id} has no detail line`);
    }
    assert.deepEqual(report.failed, []);
    assert.equal(report.ok, true, renderChecklistReport(report));

    // The rendered report: one heading line and one line per item, and the same text twice.
    const text = renderChecklistReport(report);
    const lines = text.split("\n");
    assert.equal(lines.length, 8);
    assert.equal(lines[0], "release checklist 0.0.1: PASS");
    assert.equal(text, renderChecklistReport(runReleaseChecklist(readerFor(FIXTURE))));

    // Each item says what it read.
    const detail = (id: string): string => report.items.find((item) => item.id === id)?.detail ?? "";
    assert.match(detail("gate-green"), /ops\/verifies\/WP-109\.md/);
    assert.match(detail("ledger-complete"), /2 of 2 work packages/);
    assert.match(detail("changelog-entry"), /## 0\.0\.1/);
    assert.match(detail("license"), /MIT/);
    assert.match(detail("owner-identity"), /Vivek Chaudhary/);
  });

  await t.test("a missing changelog entry fails the checklist", (t2) => {
    // The changelog loses its 0.0.1 heading: only `## Unreleased` is left.
    const dir = brokenFixture(t2, "wp109-changelog-");
    editFile(dir, "CHANGELOG.md", (text) =>
      text.replace("## 0.0.1 - 2026-01-01\n", "## 0.0.2 - 2026-02-01\n"),
    );

    const report = runReleaseChecklist(readerFor(dir));
    assert.equal(report.ok, false);
    assert.deepEqual(failedIds(report), ["changelog-entry", "version-match"]);
    const entry = report.items.find((item) => item.id === "changelog-entry");
    assert.equal(entry?.passed, false);
    assert.match(entry?.detail ?? "", /no heading for 0\.0\.1/);
    assert.match(renderChecklistReport(report), /^release checklist 0\.0\.1: FAIL \(2 of 7\)$/m);

    // A changelog with no version heading at all — only `## Unreleased` — fails the same two.
    const unreleased = brokenFixture(t2, "wp109-unreleased-");
    editFile(unreleased, "CHANGELOG.md", (text) =>
      text.replace("## 0.0.1 - 2026-01-01\n", "").replace("- WP-109: release checklist, artifacts and hashes\n", ""),
    );
    assert.deepEqual(failedIds(runReleaseChecklist(readerFor(unreleased))), ["changelog-entry", "version-match"]);
  });

  await t.test("the manifest hashes are stable", (t2) => {
    const first = scratch(t2, "wp109-out-a-");
    const second = scratch(t2, "wp109-out-b-");
    assert.equal(run("--root", FIXTURE, "--out", first).status, 0);
    assert.equal(run("--root", FIXTURE, "--out", second).status, 0);

    // Two runs over the same tree are the same bytes: no clock, no directory order.
    for (const name of ["manifest.json", "SHA256SUMS", "setuc-0.0.1.tar.gz"]) {
      assert.deepEqual(
        readFileSync(join(first, name)),
        readFileSync(join(second, name)),
        `${name} differs between two runs`,
      );
    }

    const manifest = readManifest(first);
    assert.equal(manifest.schemaVersion, 1);
    assert.equal(manifest.name, "setuc");
    assert.equal(manifest.version, "0.0.1");
    assert.equal(manifest.generatedBy, "tools/gen-release-artifacts.mjs");

    // The file set: the built compiler and the four root files, sorted by path.
    assert.deepEqual(
      manifest.files.map((file) => file.path),
      FIXTURE_FILES,
    );
    assert.equal(manifest.fileCount, FIXTURE_FILES.length);
    assert.equal(
      manifest.totalBytes,
      manifest.files.reduce((sum, file) => sum + file.size, 0),
    );

    // Every hash is the test's own sha256 of the file, and every size its byte length.
    for (const record of manifest.files) {
      const bytes = readFileSync(join(FIXTURE, record.path));
      assert.equal(record.sha256, ownSha256(bytes), `sha256 of ${record.path}`);
      assert.equal(record.size, bytes.length, `size of ${record.path}`);
      assert.match(record.sha256, /^[0-9a-f]{64}$/);
    }

    // SHA256SUMS is the manifest in `sha256sum -c` form, same order.
    const sums = readFileSync(join(first, "SHA256SUMS"), "utf8").split("\n");
    assert.equal(sums[sums.length - 1], "", "SHA256SUMS ends with a newline");
    assert.deepEqual(
      sums.slice(0, -1),
      manifest.files.map((file) => `${file.sha256}  ${file.path}`),
    );

    // `--check` says the artifacts on disk are current; a fresh output folder has none.
    assert.equal(run("--root", FIXTURE, "--out", first, "--check").status, 0);
    assert.equal(run("--root", FIXTURE, "--out", scratch(t2, "wp109-empty-"), "--check").status, 1);
  });

  await t.test("a changed file changes its hash and nothing else", (t2) => {
    const dir = brokenFixture(t2, "wp109-changed-");
    const before = scratch(t2, "wp109-before-");
    const after = scratch(t2, "wp109-after-");
    assert.equal(run("--root", dir, "--out", before).status, 0);

    // Change one built file.
    editFile(dir, "dist/src/main.js", (text) => `${text}export const version = "0.0.1";\n`);

    assert.equal(run("--root", dir, "--out", after).status, 0);
    const first = readManifest(before);
    const second = readManifest(after);

    const changed = recordOf(second, "dist/src/main.js");
    const unchanged = recordOf(first, "dist/src/main.js");
    assert.notEqual(changed.sha256, unchanged.sha256, "the changed file keeps its old hash");
    assert.equal(
      changed.sha256,
      ownSha256(readFileSync(join(dir, "dist/src/main.js"))),
      "the new hash is the new file's sha256",
    );
    assert.equal(changed.size, unchanged.size + 'export const version = "0.0.1";\n'.length);

    // Every other file keeps its record, and the totals follow.
    for (const path of FIXTURE_FILES.filter((file) => file !== "dist/src/main.js")) {
      assert.deepEqual(recordOf(second, path), recordOf(first, path), `${path} changed with another file`);
    }
    assert.equal(second.totalBytes, first.totalBytes + (changed.size - unchanged.size));

    // The tarball changes with it, and `--check` against the old folder is stale.
    assert.notDeepEqual(
      readFileSync(join(after, "setuc-0.0.1.tar.gz")),
      readFileSync(join(before, "setuc-0.0.1.tar.gz")),
    );
    assert.equal(run("--root", dir, "--out", before, "--check").status, 1);
  });
});

test("release: the checklist fails on each broken item", async (t) => {
  /** Run the checklist over a broken copy of the fixture, with the edit applied first. */
  function runBroken(
    t2: { after: (fn: () => void) => void },
    prefix: string,
    breakIt: (dir: string) => void,
    docsCheck: () => DocsCheckResult = cleanDocs,
  ): ReleaseChecklistReport {
    const dir = brokenFixture(t2, prefix);
    breakIt(dir);
    return runReleaseChecklist(readerFor(dir, docsCheck));
  }

  await t.test("the gate is not green", (t2) => {
    const report = runBroken(t2, "wp109-gate-", (dir) =>
      editFile(dir, "ops/verifies/WP-109.md", (text) => text.replace("VERIFY PASSED", "VERIFY FAILED")),
    );
    assert.deepEqual(failedIds(report), ["gate-green"]);
    assert.match(report.items[0]?.detail ?? "", /does not record VERIFY PASSED/);

    // No verification report at all: there is no green gate on record.
    const none = runBroken(t2, "wp109-gate-none-", (dir) => rmSync(join(dir, "ops", "verifies"), { recursive: true }));
    assert.deepEqual(failedIds(none), ["gate-green"]);
    assert.match(none.items[0]?.detail ?? "", /no verification report/);
  });

  await t.test("the ledger is short, unknown or extra", (t2) => {
    const short = runBroken(t2, "wp109-ledger-short-", (dir) =>
      editFile(dir, "ops/ledger.json", (text) => {
        const ledger = JSON.parse(text) as { workpackages: Record<string, unknown> };
        delete ledger.workpackages["WP-109"];
        return `${JSON.stringify(ledger, null, 2)}\n`;
      }),
    );
    assert.deepEqual(failedIds(short), ["ledger-complete"]);
    assert.match(short.items[1]?.detail ?? "", /1 missing from ops\/ledger\.json \(WP-109\)/);

    const unknown = runBroken(t2, "wp109-ledger-status-", (dir) =>
      editFile(dir, "ops/ledger.json", (text) => text.replace('"status": "merged"', '"status": "done"')),
    );
    assert.deepEqual(failedIds(unknown), ["ledger-complete"]);
    assert.match(unknown.items[1]?.detail ?? "", /status not in tools\/ledger\.py/);

    const extra = runBroken(t2, "wp109-ledger-extra-", (dir) =>
      editFile(dir, "ops/ledger.json", (text) => {
        const ledger = JSON.parse(text) as { workpackages: Record<string, unknown> };
        ledger.workpackages["WP-999"] = { status: "merged" };
        return `${JSON.stringify(ledger, null, 2)}\n`;
      }),
    );
    assert.deepEqual(failedIds(extra), ["ledger-complete"]);
    assert.match(extra.items[1]?.detail ?? "", /the index does not list \(WP-999\)/);

    // A ledger that is not there, and one that is not JSON, both fail the item rather than crash.
    const missing = runBroken(t2, "wp109-ledger-missing-", (dir) => rmSync(join(dir, "ops", "ledger.json")));
    assert.deepEqual(failedIds(missing), ["ledger-complete"]);
    assert.match(missing.items[1]?.detail ?? "", /ops\/ledger\.json is missing/);

    const garbage = runBroken(t2, "wp109-ledger-garbage-", (dir) =>
      editFile(dir, "ops/ledger.json", () => "{ not json\n"),
    );
    assert.deepEqual(failedIds(garbage), ["ledger-complete"]);
    assert.match(garbage.items[1]?.detail ?? "", /is not JSON/);
  });

  await t.test("the package version is not the changelog version", (t2) => {
    // A newer release heading above the package version: the entry for 0.0.1 is still there, so
    // only the match fails.
    const newer = runBroken(t2, "wp109-newer-", (dir) =>
      editFile(dir, "CHANGELOG.md", (text) =>
        text.replace("## Unreleased\n", "## 0.0.2 - 2026-02-01\n\n- WP-110: the next work package\n\n## Unreleased\n"),
      ),
    );
    assert.deepEqual(failedIds(newer), ["version-match"]);
    assert.match(newer.items[3]?.detail ?? "", /package\.json is 0\.0\.1, the newest changelog heading is 0\.0\.2/);

    // A version bump in package.json alone.
    const bumped = runBroken(t2, "wp109-bumped-", (dir) =>
      editFile(dir, "package.json", (text) => text.replace('"version": "0.0.1"', '"version": "0.0.2"')),
    );
    assert.equal(bumped.version, "0.0.2");
    assert.deepEqual(failedIds(bumped), ["changelog-entry", "version-match"]);
  });

  await t.test("the docs check is not clean", (t2) => {
    const report = runBroken(
      t2,
      "wp109-docs-",
      () => {
        // nothing to break in the tree: the docs check is the reader's answer
      },
      () => ({ ok: false, detail: "tools/check_docs.py exited 1: 2 broken links", findings: ["docs/a.md -> missing.md"] }),
    );
    assert.deepEqual(failedIds(report), ["docs-check"]);
    const detail = report.items.find((item) => item.id === "docs-check")?.detail ?? "";
    assert.match(detail, /exited 1/);
    assert.match(detail, /docs\/a\.md -> missing\.md/);
  });

  await t.test("the license is missing or is not the declared one", (t2) => {
    const missing = runBroken(t2, "wp109-license-missing-", (dir) => rmSync(join(dir, "LICENSE")));
    assert.deepEqual(failedIds(missing), ["license"]);
    assert.match(missing.items[5]?.detail ?? "", /LICENSE is missing/);

    const wrong = runBroken(t2, "wp109-license-wrong-", (dir) =>
      editFile(dir, "LICENSE", () => "Apache License 2.0\n"),
    );
    assert.deepEqual(failedIds(wrong), ["license"]);
    assert.match(wrong.items[5]?.detail ?? "", /does not name MIT/);

    const undeclared = runBroken(t2, "wp109-license-undeclared-", (dir) =>
      editFile(dir, "package.json", (text) => text.replace('  "license": "MIT",\n', "")),
    );
    assert.deepEqual(failedIds(undeclared), ["license"]);
    assert.match(undeclared.items[5]?.detail ?? "", /declares no license/);
  });

  await t.test("the owner identity is missing or is not the package author", (t2) => {
    const noEmail = runBroken(t2, "wp109-owner-email-", (dir) =>
      editFile(dir, "ops/owner.json", (text) => text.replace('"email": "vivekchaudhary.b@gmail.com",\n', "")),
    );
    assert.deepEqual(failedIds(noEmail), ["owner-identity"]);
    assert.match(noEmail.items[6]?.detail ?? "", /no email address/);

    const otherAuthor = runBroken(t2, "wp109-owner-author-", (dir) =>
      editFile(dir, "package.json", (text) => text.replace('"author": "Vivek Chaudhary"', '"author": "a lane"')),
    );
    assert.deepEqual(failedIds(otherAuthor), ["owner-identity"]);
    assert.match(otherAuthor.items[6]?.detail ?? "", /author is "a lane"/);

    const missing = runBroken(t2, "wp109-owner-missing-", (dir) => rmSync(join(dir, "ops", "owner.json")));
    assert.deepEqual(failedIds(missing), ["owner-identity"]);
    assert.match(missing.items[6]?.detail ?? "", /ops\/owner\.json is missing/);
  });

  await t.test("several items fail at once and the verdict names them", (t2) => {
    const report = runBroken(t2, "wp109-many-", (dir) => {
      rmSync(join(dir, "LICENSE"));
      editFile(dir, "ops/verifies/WP-109.md", () => "no gate line here\n");
    });
    assert.equal(report.ok, false);
    assert.deepEqual(failedIds(report), ["gate-green", "license"]);
    assert.match(renderChecklistReport(report), /^release checklist 0\.0\.1: FAIL \(2 of 7\)$/m);
  });
});

test("release: the checklist reads the repository's own release facts", () => {
  const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as { version: string };
  // The docs check is the python pair of the gate; it is stubbed here so the test suite does not
  // need python, and `runDocsChecks` is exercised by the gate itself.
  const report = runReleaseChecklist(readerFor(ROOT));

  assert.equal(report.version, pkg.version, "the checklist reads package.json's version");
  assert.deepEqual(
    report.items.map((item) => item.id),
    [...RELEASE_CHECK_IDS],
  );
  assert.equal(report.ok, report.failed.length === 0);
  assert.equal(
    report.ok,
    report.items.every((item) => item.passed),
  );
  assert.equal(
    report.failed.length,
    report.items.filter((item) => !item.passed).length,
  );

  // The four items the repository holds today, whatever version it is at.
  const passed = (id: string): boolean => report.items.find((item) => item.id === id)?.passed === true;
  assert.equal(passed("gate-green"), true, `gate-green: ${renderChecklistReport(report)}`);
  assert.equal(passed("ledger-complete"), true, `ledger-complete: ${renderChecklistReport(report)}`);
  assert.equal(passed("docs-check"), true, "docs-check");
  assert.equal(passed("license"), true, `license: ${renderChecklistReport(report)}`);
  assert.equal(passed("owner-identity"), true, `owner-identity: ${renderChecklistReport(report)}`);
});

test("release: the changelog headings", () => {
  const text = [
    "# Changelog",
    "",
    "## Unreleased",
    "",
    "- something",
    "",
    "## 0.1.0 - 2026-03-01",
    "",
    "## [0.0.2] - 2026-02-01",
    "",
    "## v0.0.1",
    "",
    "### 9.9.9 — a subsection, not a heading of the changelog",
    "",
    "## Not a version",
  ].join("\n");

  const headings = changelogVersionHeadings(text);
  assert.deepEqual(
    headings.map((heading) => heading.version),
    ["0.1.0", "0.0.2", "0.0.1"],
    "three version headings, in file order; Unreleased, a subsection and a title are not",
  );
  assert.equal(headings[0]?.line, "## 0.1.0 - 2026-03-01");
  assert.equal(headings[2]?.line, "## v0.0.1");
  assert.deepEqual(changelogVersionHeadings("## Unreleased\n\n- nothing\n"), []);
  assert.deepEqual(changelogVersionHeadings(""), []);
});

test("release: the artifact generator", async (t) => {
  await t.test("the tarball is a ustar archive of the same files", (t2) => {
    const out = scratch(t2, "wp109-tar-");
    assert.equal(run("--root", FIXTURE, "--out", out).status, 0);

    const entries = readTarGz(join(out, "setuc-0.0.1.tar.gz"));
    assert.deepEqual(
      entries.map((entry) => entry.name),
      FIXTURE_FILES.map((path) => `setuc-0.0.1/${path}`),
      "the tarball holds the manifest's files, in manifest order, under one folder",
    );
    for (const entry of entries) {
      const path = entry.name.slice("setuc-0.0.1/".length);
      const bytes = readFileSync(join(FIXTURE, path));
      assert.equal(entry.size, bytes.length, `tar size of ${path}`);
      assert.deepEqual(entry.bytes, bytes, `tar bytes of ${path}`);
    }
    // No clock: every entry's mtime is 0 (1970-01-01T00:00:00Z).
    const tar = gunzipSync(readFileSync(join(out, "setuc-0.0.1.tar.gz")));
    assert.equal(tar.subarray(136, 148).toString("ascii"), "00000000000\0", "the first entry's mtime is 0");
  });

  await t.test("--version builds for the version it is given", (t2) => {
    const out = scratch(t2, "wp109-version-");
    assert.equal(run("--root", FIXTURE, "--out", out, "--version", "1.2.3-rc.1").status, 0);
    const manifest = readManifest(out);
    assert.equal(manifest.version, "1.2.3-rc.1");
    assert.equal(existsSync(join(out, "setuc-1.2.3-rc.1.tar.gz")), true);
    assert.equal(readTarGz(join(out, "setuc-1.2.3-rc.1.tar.gz"))[0]?.name, "setuc-1.2.3-rc.1/CHANGELOG.md");
  });

  await t.test("a bad version or an unbuilt tree exits 2 and writes nothing", (t2) => {
    const out = scratch(t2, "wp109-bad-");
    const bad = run("--root", FIXTURE, "--out", out, "--version", "not-a-version");
    assert.equal(bad.status, 2, bad.out);
    assert.match(bad.out, /not a version: not-a-version/);
    assert.equal(existsSync(join(out, "manifest.json")), false);

    // A tree with no dist/src is not built: the generator says so instead of hashing nothing.
    const unbuilt = brokenFixture(t2, "wp109-unbuilt-");
    rmSync(join(unbuilt, "dist"), { recursive: true });
    const result = run("--root", unbuilt, "--out", out);
    assert.equal(result.status, 2, result.out);
    assert.match(result.out, /dist\/src is not built/);
    assert.equal(existsSync(join(out, "manifest.json")), false);

    // A missing LICENSE, a missing package.json, an unknown argument.
    const noLicense = brokenFixture(t2, "wp109-nolicense-");
    rmSync(join(noLicense, "LICENSE"));
    const licenseRun = run("--root", noLicense, "--out", out);
    assert.equal(licenseRun.status, 2, licenseRun.out);
    assert.match(licenseRun.out, /LICENSE is missing/);

    const noPackage = brokenFixture(t2, "wp109-nopackage-");
    rmSync(join(noPackage, "package.json"));
    assert.equal(run("--root", noPackage, "--out", out).status, 2);

    assert.equal(run("--root", FIXTURE, "--out", out, "--nonsense").status, 2);
    assert.equal(run("--out").status, 2);
    assert.equal(run("--help").status, 0);
  });

  await t.test("the artifacts of the repository's own build", (t2) => {
    // The repository's dist/ is built by the gate before the tests run, so the generator has the
    // built compiler to hash. `--check` against a fresh folder is stale, and a write is current.
    const out = scratch(t2, "wp109-repo-");
    const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as { version: string };
    assert.equal(run("--root", ROOT, "--out", out).status, 0);
    const manifest = readManifest(out);
    assert.equal(manifest.version, pkg.version);
    const paths = manifest.files.map((file) => file.path);
    assert.deepEqual([...paths].sort(), [...paths], "the manifest is in path order");
    assert.equal(paths.includes("package.json"), true);
    assert.equal(paths.includes("dist/src/cli.js"), true);
    assert.equal(paths.includes("CHANGELOG.md"), true);
    assert.equal(
      paths.every((path) => path === "package.json" || path === "LICENSE" || path === "README.md" || path === "CHANGELOG.md" || path.startsWith("dist/src/") || path.startsWith("dist/process/")),
      true,
      "the file set is the built compiler and the four root files, nothing else",
    );
    assert.equal(run("--root", ROOT, "--out", out, "--check").status, 0);
  });
});
