/** WP-5.4.4 acceptance test — "memory model: the page is published and its links resolve".
 *
 * Plan: `docs/setu-plan/07-engineering/workpackages/WP-5.4.4.md` — "Model documentation": one
 * page stating what Setu guarantees. Acceptance: "Page published."
 *
 * What this test holds:
 *
 *   1. `docs/guides/memory-model.md` exists, is a file and is not empty;
 *   2. it carries an `**Owner:**` front-matter line that links to the WP-5.4.4 plan page, the
 *      owner-link convention `tests/docs/owner-links.test.ts` enforces on every guide;
 *   3. `docs/guides/README.md` indexes it;
 *   4. it states the three things the brief names: the default (sequentially consistent), the
 *      `memory_order` argument and its orderings, and the E8xxx per-target rule from atomic.md;
 *   5. every internal link in the page resolves to a file in the repository, and every
 *      diagnostic code it mentions has a page in `docs/setu-plan/02-compiler/diagnostics`;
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
const GUIDE = join(GUIDES, "memory-model.md");
const INDEX = join(GUIDES, "README.md");
const PLAN_PAGE = join(ROOT, "docs", "setu-plan", "07-engineering", "workpackages", "WP-5.4.4.md");
const DIAGNOSTICS = join(ROOT, "docs", "setu-plan", "02-compiler", "diagnostics");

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

/** Every diagnostic code the text mentions, sorted and deduplicated. */
function diagnosticCodes(text: string): readonly string[] {
  const found = new Set<string>();
  for (const match of stripFences(text).matchAll(/\b[EW]\d{4}\b/g)) found.add(match[0]);
  return [...found].sort();
}

test("memory model: the page is published and its links resolve", () => {
  // ---- 1. the page exists ---------------------------------------------------------------

  assert.equal(existsSync(GUIDE), true, `the guide is missing: ${GUIDE}`);
  assert.equal(statSync(GUIDE).isFile(), true, "docs/guides/memory-model.md is not a file");
  const guide = readFileSync(GUIDE, "utf8");
  assert.ok(guide.length > 0, "the guide is empty");

  // ---- 2. the owner line links to the WP-5.4.4 plan page ----------------------------------

  assert.equal(existsSync(PLAN_PAGE), true, `the plan page is missing: ${PLAN_PAGE}`);
  const owner = ownerLine(guide);
  assert.ok(owner !== undefined, "docs/guides/memory-model.md has no **Owner:** line in its front matter");
  const ownerTargets = linkTargets(owner ?? "");
  assert.ok(
    ownerTargets.some((target) => resolve(GUIDES, target) === PLAN_PAGE),
    `the **Owner:** line must link to docs/setu-plan/07-engineering/workpackages/WP-5.4.4.md (got: ${owner ?? ""})`,
  );

  // ---- 3. the guides index lists it -------------------------------------------------------

  assert.equal(existsSync(INDEX), true, `the guides index is missing: ${INDEX}`);
  const index = readFileSync(INDEX, "utf8");
  assert.ok(
    linkTargets(index).includes("memory-model.md"),
    "docs/guides/README.md does not link to memory-model.md",
  );

  // ---- 4. it states the three things the brief names --------------------------------------

  assert.match(
    guide,
    /sequential(ly)? consistent/i,
    "the page does not state the default: sequentially consistent",
  );
  assert.ok(
    guide.includes("memory_order"),
    "the page does not name the memory_order argument",
  );
  for (const ordering of ["relaxed", "acquire_release", "seq_cst"]) {
    assert.ok(
      guide.includes(ordering),
      `the page does not name the ${ordering} ordering`,
    );
  }
  assert.match(
    guide,
    /E8xxx/,
    "the page does not state the E8xxx rule for a target that cannot express the ordering",
  );
  assert.match(
    guide,
    /never by changing behaviour|never a silent change|never changes behaviour/i,
    "the page does not state that a target that cannot express the rule fails instead of changing behaviour",
  );

  // ---- 5. every internal link resolves, every diagnostic code has a plan page -------------

  for (const target of linkTargets(guide)) {
    const resolved = resolve(GUIDES, target);
    assert.equal(existsSync(resolved), true, `docs/guides/memory-model.md links to ${target}, which does not exist`);
  }
  const codes = diagnosticCodes(guide);
  const missing = codes.filter((code) => !existsSync(join(DIAGNOSTICS, `${code}.md`)));
  assert.deepEqual(
    missing,
    [],
    `the page mentions codes with no page in docs/setu-plan/02-compiler/diagnostics: ${missing.join(", ")}`,
  );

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
