/** WP-145 acceptance test — `docs: link and count check in CI`.
 *
 * Plan: `docs/setu-plan/07-engineering/workpackages/WP-145.md` — "Doc build: link check and
 * count check in CI", with the acceptance rule that the change has a test that fails before it
 * and passes after it.
 *
 * The plan's own checker (`tools/check_docs.py`) walks `docs/setu-plan` only. The four folders
 * that sit next to it — `docs/guides`, `docs/diagnostics`, `docs/backends`, `docs/benchmark`, `docs/fleet` —
 * are checked by `tools/check_docs_extra.py`, and `tools/verify.sh` runs it, so the CI workflow
 * (`.github/workflows/ci.yml` runs `bash tools/verify.sh` on every push and pull request) runs
 * it too. This test holds the five things the package promises:
 *
 *   1. the checker passes on the repository's own docs, and reports the page count of each of
 *      the four folders — the count reported is the number of `*.md` files in the folder;
 *   2. the link check fails on a folder with a broken link, and passes on the same folder once
 *      the link is repaired: the failure is the broken link and nothing else;
 *   3. the count check fails when a page states a count the folder does not back, and passes
 *      when the count is right;
 *   4. a link shown as code (`[link](target)` in backticks, as the diagnostic style guide writes
 *      it) is not treated as a link;
 *   5. `tools/verify.sh` runs the checker as a gate step, and the CI workflow runs
 *      `tools/verify.sh` on push and on pull request.
 *
 * The compiled test runs from `dist/tests/docs`, so the repository root is three levels up.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

/** The compiled test runs from `dist/tests/docs`, so the repository root is three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(here, "..", "..", "..");

const TOOL = join(ROOT, "tools", "check_docs_extra.py");
const VERIFY = join(ROOT, "tools", "verify.sh");
const CI = join(ROOT, ".github", "workflows", "ci.yml");

/** The folders the checker walks, relative to a repository root. */
const DIRS: readonly string[] = [
  "docs/guides",
  "docs/diagnostics",
  "docs/backends",
  "docs/benchmark",
  "docs/fleet",
];

/** The result of one run of the checker. */
interface Run {
  readonly status: number;
  readonly out: string;
}

/** Run the checker against `root` (the repository root by default). */
function check(root?: string, ...extra: string[]): Run {
  const args = [TOOL];
  if (root !== undefined) args.push("--root", root);
  args.push(...extra);
  const r = spawnSync("python3", args, { cwd: ROOT, encoding: "utf8" });
  assert.equal(r.error, undefined, `python3 could not start: ${String(r.error)}`);
  return { status: r.status ?? -1, out: `${r.stdout ?? ""}${r.stderr ?? ""}` };
}

/** A scratch repository root, with a `docs/` folder holding the four folders the checker walks. */
function scratch(prefix: string): { root: string; cleanup: () => void } {
  const root = mkdtempSync(join(tmpdir(), prefix));
  for (const dir of DIRS) mkdirSync(join(root, dir), { recursive: true });
  return { root, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

/** The page count the checker reported for a folder, from its `docs/guides: 3 pages, …` line. */
function reportedPages(out: string, dir: string): number {
  const m = new RegExp(`^${dir}: (\\d+) pages, (\\d+) links, (\\d+) broken$`, "m").exec(out);
  assert.notEqual(m, null, `no summary line for ${dir} in:\n${out}`);
  assert.equal(m?.[3], "0", `${dir} has a broken link in the repository:\n${out}`);
  return Number(m?.[1] ?? "-1");
}

test("docs: link and count check in CI", () => {
  // 1. The checker passes on the repository's own docs and counts each folder's pages.
  const repo = check();
  assert.equal(repo.status, 0, `the checker failed on the repository's docs:\n${repo.out}`);
  assert.match(repo.out, /^docs beyond the plan: ok$/m);
  for (const dir of DIRS) {
    const files = readdirSync(join(ROOT, dir)).filter((name) => name.endsWith(".md"));
    assert.equal(reportedPages(repo.out, dir), files.length,
      `${dir}: the reported page count is the number of *.md files in the folder`);
  }
  const totals = /^links: (\d+) checked, (\d+) broken; counts: (\d+) claims checked, (\d+) wrong/m.exec(repo.out);
  assert.notEqual(totals, null, `no totals line in:\n${repo.out}`);
  assert.equal(Number(totals?.[2]), 0, "the repository has no broken link outside the plan set");
  assert.equal(Number(totals?.[4]), 0, "the repository states no count its folder does not back");
  assert.ok(Number(totals?.[1]) > 0, "the link check walked some links");
  assert.ok(Number(totals?.[3]) > 0, "the count check checked some claims");

  // 2. The link check fails on a broken link, and passes once the link is repaired.
  const link = scratch("wp145-link-");
  try {
    writeFileSync(join(link.root, "docs", "guides", "index.md"),
      "# Guides\n\n[guide](guide.md)\n", "utf8");
    writeFileSync(join(link.root, "docs", "guides", "guide.md"), "# Guide\n", "utf8");
    for (const dir of DIRS.slice(1)) {
      writeFileSync(join(link.root, dir, "index.md"), "# Index\n", "utf8");
    }
    const clean = check(link.root);
    assert.equal(clean.status, 0, `a folder with no broken link must pass:\n${clean.out}`);

    writeFileSync(join(link.root, "docs", "guides", "index.md"),
      "# Guides\n\n[guide](guide.md) and [missing](missing.md)\n", "utf8");
    const broken = check(link.root);
    assert.equal(broken.status, 1, `a broken link must fail the check:\n${broken.out}`);
    assert.match(broken.out, /^broken link: docs\/guides\/index\.md -> missing\.md$/m);
    assert.match(broken.out, /^links: \d+ checked, 1 broken/m);
    assert.match(broken.out, /^docs beyond the plan: FAILED$/m);

    // 4. A link written as code is not a link: the style guide shows `[link](target)`.
    writeFileSync(join(link.root, "docs", "guides", "index.md"),
      "# Guides\n\n[guide](guide.md)\n\nWrite a link as `[link](target)`.\n", "utf8");
    const code = check(link.root);
    assert.equal(code.status, 0, `a link inside code must not be checked:\n${code.out}`);
  } finally {
    link.cleanup();
  }

  // 3. The count check fails on a count the folder does not back, and passes when it is right.
  const count = scratch("wp145-count-");
  try {
    for (const code of ["E1001", "E1002", "E1003"]) {
      writeFileSync(join(count.root, "docs", "diagnostics", `${code}.md`), `# ${code}\n`, "utf8");
    }
    writeFileSync(join(count.root, "docs", "diagnostics", "README.md"),
      "# Diagnostics\n\nThe catalogue: 3 pages today (E10xx 3).\n", "utf8");
    const right = check(count.root);
    assert.equal(right.status, 0, `a count the folder backs must pass:\n${right.out}`);
    assert.match(right.out, /counts: \d+ claims checked, 0 wrong/);

    writeFileSync(join(count.root, "docs", "diagnostics", "README.md"),
      "# Diagnostics\n\nThe catalogue: 3 pages today (E10xx 4).\n", "utf8");
    const family = check(count.root);
    assert.equal(family.status, 1, `a wrong per-family count must fail:\n${family.out}`);
    assert.match(family.out, /^count: docs\/diagnostics\/README\.md: E10xx catalogue pages says 4, actual 3$/m);

    // The aggregate total over the whole catalogue is reported, not fatal, because the two pages
    // that carry it belong to another package (see the tool's "Known drift" note); --strict makes
    // it fatal, and the report names the number and the count it should be.
    writeFileSync(join(count.root, "docs", "diagnostics", "README.md"),
      "# Diagnostics\n\nThe catalogue: 5 pages today (E10xx 3).\n", "utf8");
    const drift = check(count.root);
    assert.equal(drift.status, 0, `a reported total must not fail the gate:\n${drift.out}`);
    assert.match(drift.out, /^count drift: docs\/diagnostics\/README\.md: catalogue pages today says 5, actual 3$/m);
    const strict = check(count.root, "--strict");
    assert.equal(strict.status, 1, `--strict makes the reported total fatal:\n${strict.out}`);

    // A per-family section states its own page count, and that one is fatal.
    writeFileSync(join(count.root, "docs", "diagnostics", "README.md"), "# Diagnostics\n", "utf8");
    writeFileSync(join(count.root, "docs", "diagnostics", "families.md"),
      "# Families\n\n## E10xx — Lexical errors\n\n**Pages:** 2, all implemented.\n", "utf8");
    const section = check(count.root);
    assert.equal(section.status, 1, `a wrong section count must fail:\n${section.out}`);
    assert.match(section.out, /^count: docs\/diagnostics\/families\.md: E10xx section pages says 2, actual 3$/m);
  } finally {
    count.cleanup();
  }

  // 5. The gate runs the checker, and CI runs the gate on every push and pull request.
  const verify = readFileSync(VERIFY, "utf8");
  const step = /^step "[^"]*"\npython3 tools\/check_docs_extra\.py\ncheck \$\? "[^"]*"$/m.exec(verify);
  assert.notEqual(step, null, "tools/verify.sh has no gate step that runs tools/check_docs_extra.py");
  assert.ok(verify.includes('check $? "docs/guides, docs/diagnostics, docs/backends, docs/benchmark'),
    "the gate step names the folders it checks");

  const ci = readFileSync(CI, "utf8");
  assert.match(ci, /^\s*- run: bash tools\/verify\.sh$/m, "CI runs tools/verify.sh");
  assert.match(ci, /^\s*push:/m, "CI runs on push");
  assert.match(ci, /^\s*pull_request:/m, "CI runs on pull request");
});
