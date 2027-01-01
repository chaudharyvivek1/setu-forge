/** WP-5.5.4 acceptance test — "determinism guarantee: the page is published and its links resolve".
 *
 * Plan: `docs/setu-plan/07-engineering/workpackages/WP-5.5.4.md` — scope "What is and is not
 * deterministic", acceptance "Page published". Branch 5.5 mission: "The same input produces the
 * same tokens whatever the thread count, so a benchmark number can be trusted and a bug
 * reproduced." `docs/setu-plan/06-verification/determinism.md` (VER-009), `replay.md` (VER-010),
 * `00-overview/principles.md` (5), `08-testing/T-049.md`.
 *
 * What this test holds:
 *
 *   1. `docs/guides/determinism.md` exists, is a file and is not empty;
 *   2. it carries an `**Owner:**` front-matter line that links to the WP-5.5.4 plan page, the
 *      owner-link convention `tests/docs/owner-links.test.ts` enforces on every guide;
 *   3. `docs/guides/README.md` indexes it;
 *   4. it states the guarantee — byte-identical build (principles 5, VER-009) and the same
 *      tokens at any thread count (WP-5.5.1 and WP-5.5.2), the replay claim (VER-010, T-049) —
 *      and states what is not deterministic;
 *   5. every internal link in the page resolves to a file in the repository;
 *   6. `python3 tools/check_docs_extra.py` exits 0 with the page present.
 *
 * The page is prose; this is a check of the document, not of the compiler.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

/** The compiled test runs from `dist/tests/docs`, so the repository root is three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(here, "..", "..", "..");

const GUIDES = join(ROOT, "docs", "guides");
const GUIDE = join(GUIDES, "determinism.md");
const INDEX = join(GUIDES, "README.md");
const PLAN_PAGE = join(ROOT, "docs", "setu-plan", "07-engineering", "workpackages", "WP-5.5.4.md");

/** The front matter is the first few lines under the title. */
const FRONT_MATTER_LINES = 12;

/** Strip fenced code blocks, so a bracket or a link inside an example is not read as prose. */
function stripFences(text: string): string {
  return text.replace(/```[\s\S]*?```/g, "");
}

/** The targets of the Markdown links of a text, in order. */
function linkTargets(text: string): readonly string[] {
  const found: string[] = [];
  for (const match of stripFences(text).matchAll(/\[[^\]]*\]\(([^)\s]+)\)/g)) {
    const target = match[1] ?? "";
    if (target !== "" && !target.startsWith("#") && !/^[a-z][a-z0-9+.-]*:/i.test(target)) {
      found.push(target.split("#")[0] ?? "");
    }
  }
  return found;
}

/** The value of the `**Owner:**` field of a page's front matter, or `undefined`. */
function ownerLine(text: string): string | undefined {
  const pattern = /\*\*Owner:\*\*[ \t]*([^|\n]*)/;
  for (const line of text.split("\n").slice(0, FRONT_MATTER_LINES)) {
    const match = pattern.exec(line);
    if (match !== null) return (match[1] ?? "").trim();
  }
  return undefined;
}

test("determinism guarantee: the page is published and its links resolve", () => {
  // ---- 1. the page exists ---------------------------------------------------------------

  assert.equal(existsSync(GUIDE), true, `the guide is missing: ${GUIDE}`);
  assert.equal(statSync(GUIDE).isFile(), true, "docs/guides/determinism.md is not a file");
  const guide = readFileSync(GUIDE, "utf8");
  assert.ok(guide.length > 0, "the guide is empty");

  // ---- 2. the owner line links to the WP-5.5.4 plan page ----------------------------------

  assert.equal(existsSync(PLAN_PAGE), true, `the plan page is missing: ${PLAN_PAGE}`);
  const owner = ownerLine(guide);
  assert.ok(owner !== undefined, "docs/guides/determinism.md has no **Owner:** line in its front matter");
  const ownerTargets = linkTargets(owner ?? "");
  assert.ok(
    ownerTargets.some((target) => resolve(GUIDES, target) === PLAN_PAGE),
    `the **Owner:** line must link to docs/setu-plan/07-engineering/workpackages/WP-5.5.4.md (got: ${owner ?? ""})`,
  );

  // ---- 3. the guides index lists it -------------------------------------------------------

  assert.equal(existsSync(INDEX), true, `the guides index is missing: ${INDEX}`);
  const index = readFileSync(INDEX, "utf8");
  assert.ok(
    linkTargets(index).includes("determinism.md"),
    "docs/guides/README.md does not link to determinism.md",
  );

  // ---- 4. it states the guarantee and what is not deterministic ---------------------------

  assert.match(guide, /byte-identical/i, "the page does not state the byte-identical guarantee");
  assert.ok(guide.includes("VER-009"), "the page does not name the determinism claim VER-009");
  assert.match(
    guide,
    /whatever the thread count|at any thread count/i,
    "the page does not state that the same input gives the same tokens whatever the thread count",
  );
  assert.ok(guide.includes("WP-5.5.1"), "the page does not name WP-5.5.1 (fixed reduction order)");
  assert.ok(guide.includes("WP-5.5.2"), "the page does not name WP-5.5.2 (the one seed)");
  assert.ok(guide.includes("VER-010"), "the page does not name the replay claim VER-010");
  assert.match(guide, /## What is not guaranteed/i, "the page has no section on what is not deterministic");
  assert.match(guide, /not deterministic|not reproducible|not guaranteed/i, "the page does not say what is not deterministic");
  assert.match(guide, /seeded/i, "the page does not say that randomness is deterministic only when seeded");

  // ---- 5. every internal link resolves ----------------------------------------------------

  for (const target of linkTargets(guide)) {
    const resolved = resolve(GUIDES, target);
    assert.equal(existsSync(resolved), true, `docs/guides/determinism.md links to ${target}, which does not exist`);
  }

  // ---- 6. the docs checker is green with the page present ---------------------------------

  const check = spawnSync("python3", [join(ROOT, "tools", "check_docs_extra.py")], {
    cwd: ROOT,
    encoding: "utf8",
  });
  assert.equal(
    check.status,
    0,
    `python3 tools/check_docs_extra.py exited ${String(check.status)}:\n${check.stdout}\n${check.stderr}`,
  );
});
