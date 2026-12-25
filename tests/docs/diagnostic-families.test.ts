/** WP-141 acceptance test — the per-diagnostic family guide (docs/diagnostics/families.md).
 *
 * The guide is hand-written; the catalogue beside it is generated. The tests pin the two together:
 *   - the guide and the folder index exist, and each links to the other;
 *   - the guide names every family that has pages in docs/diagnostics, as `<prefix>xx`;
 *   - the guide has a section for each family the work package names, and each section states the
 *     page count the directory actually holds for that family;
 *   - every code the guide mentions has a page of its own in docs/diagnostics — the guide may
 *     describe a family with no pages, but it may not name a code that has none.
 */

import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

/** The compiled test runs from dist/tests/docs, so the repository root is three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, "..", "..", "..");
const DIAGNOSTICS = join(ROOT, "docs", "diagnostics");
const GUIDE = join(DIAGNOSTICS, "families.md");
const README = join(DIAGNOSTICS, "README.md");

/** The eight families the work package names, in the order the guide presents them. */
const FAMILIES = [
  "E10xx",
  "E20xx",
  "E29xx",
  "E30xx",
  "E40xx",
  "E50xx",
  "E89xx",
  "W10xx",
] as const;

/** The family label of a code: `E1001` is in `E10xx`, `W1006` is in `W10xx`. */
function familyOf(code: string): string {
  return `${code.slice(0, 3)}xx`;
}

/** The codes that have a catalogue page: one page per `E`/`W` code file in docs/diagnostics. */
function catalogueCodes(): string[] {
  return readdirSync(DIAGNOSTICS)
    .filter((name) => /^[EW]\d{4}\.md$/.test(name))
    .map((name) => name.slice(0, -3))
    .sort();
}

/** The number of catalogue pages each family holds, by family label. */
function pagesByFamily(codes: readonly string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const code of codes) {
    const family = familyOf(code);
    counts.set(family, (counts.get(family) ?? 0) + 1);
  }
  return counts;
}

/** The body of the guide's section for a family: from its `## <family> — ` heading to the next
 *  `## ` heading. `undefined` when the guide has no such section. */
function sectionFor(guide: string, family: string): string | undefined {
  return guide
    .split(/^## /m)
    .find((chunk) => chunk.startsWith(`${family} — `) || chunk.startsWith(`${family} `));
}

/** Every diagnostic code the guide mentions, in order, without duplicates. */
function codesMentioned(guide: string): string[] {
  return [...new Set(guide.match(/\b[EW]\d{4}\b/g) ?? [])].sort();
}

test("docs: per-diagnostic family guide", () => {
  assert.ok(existsSync(DIAGNOSTICS), "docs/diagnostics must exist");
  assert.ok(existsSync(GUIDE), "docs/diagnostics/families.md must exist");
  assert.ok(existsSync(README), "docs/diagnostics/README.md must exist");

  const guide = readFileSync(GUIDE, "utf8");
  const readme = readFileSync(README, "utf8");
  const codes = catalogueCodes();

  // 1. The folder index points at the guide and the guide points back.
  assert.match(readme, /\(families\.md\)/, "README.md must link to families.md");
  assert.match(guide, /\(README\.md\)/, "families.md must link back to README.md");

  // 2. Every family that has pages in docs/diagnostics is named in the guide.
  const counts = pagesByFamily(codes);
  const present = [...counts.keys()].sort();
  assert.ok(present.length > 0, "docs/diagnostics holds at least one catalogue page");
  for (const family of present) {
    assert.ok(
      guide.includes(family),
      `families.md must name the ${family} family, which has ${counts.get(family)} catalogue pages`,
    );
  }

  // 3. Every family the work package names has its own section, and the section states the page
  //    count the directory holds for it — including the families that hold no page yet.
  for (const family of FAMILIES) {
    const body = sectionFor(guide, family);
    assert.notEqual(body, undefined, `families.md must have a section for ${family}`);
    const expected = counts.get(family) ?? 0;
    assert.ok(
      (body as string).includes(`**Pages:** ${expected}`),
      `the ${family} section must state its catalogue page count (${expected})`,
    );
  }

  // 4. Every code the guide mentions has a page of its own.
  const mentioned = codesMentioned(guide);
  assert.ok(mentioned.length > 0, "the guide names at least one code");
  for (const code of mentioned) {
    assert.ok(
      codes.includes(code),
      `families.md names ${code}, so docs/diagnostics/${code}.md must exist`,
    );
    assert.ok(
      existsSync(join(DIAGNOSTICS, `${code}.md`)),
      `docs/diagnostics/${code}.md must exist for the ${code} the guide names`,
    );
  }

  // 5. The codes the guide does name are the ones the catalogue covers: the guide must not reach
  //    outside the families that have pages, and it must not be empty of codes either.
  const mentionedFamilies = new Set(mentioned.map(familyOf));
  for (const family of mentionedFamilies) {
    assert.ok(
      present.includes(family),
      `families.md names a code in ${family}, which has no catalogue page`,
    );
  }
});
