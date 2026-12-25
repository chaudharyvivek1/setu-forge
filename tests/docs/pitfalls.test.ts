/** WP-140 acceptance test — the per-construct pitfalls guide (`docs/guides/pitfalls.md`).
 *
 * Plan: `docs/setu-plan/07-engineering/workpackages/WP-140.md` — "Doc depth: per-construct
 * pitfalls pass", with the acceptance rule that "the docs page for the changed behaviour is
 * updated in the same pull request" and that the change has a test that fails before it.
 *
 * The guide is a new page outside the plan set, so the plan's own link checker
 * (`tools/check_docs.py`) does not see it. This test is the checker for it, and it holds the
 * four things the work package promises:
 *
 *   1. the guide exists, and `docs/guides/README.md` indexes it;
 *   2. it has one entry per construct — the twelve the work package names — and every entry has
 *      the three parts the guide's own introduction promises: Pitfall, What happens, What to do
 *      instead;
 *   3. every internal link in the guide and the index resolves to a file in the repository;
 *   4. every diagnostic code the guide mentions has a page in
 *      `docs/setu-plan/02-compiler/diagnostics/` — a code with no plan page is a gap in the plan,
 *      not a licence to cite it.
 *
 * The guide is prose and code, and the code in it was run through the compiler by hand; this test
 * does not run the compiler, so it stays a check of the document rather than of the language.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

/** The compiled test runs from `dist/tests/docs`, so the repository root is three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(here, "..", "..", "..");

const GUIDES = join(ROOT, "docs", "guides");
const GUIDE = join(GUIDES, "pitfalls.md");
const INDEX = join(GUIDES, "README.md");
const DIAGNOSTICS = join(ROOT, "docs", "setu-plan", "02-compiler", "diagnostics");

/** The twelve constructs WP-140 names, as the guide's section headings read without backticks. */
const CONSTRUCTS: readonly string[] = [
  "let and const",
  "if and else",
  "match",
  "loops: for and while",
  "functions",
  "closures",
  "option and result",
  "structs and enums",
  "effects",
  "generics",
  "? propagation",
  "if let",
];

/** The three parts every construct entry has. */
const PARTS: readonly string[] = ["**Pitfall.**", "**What happens.**", "**What to do instead.**"];

/** A section of the guide: its heading and the body under it. */
interface Section {
  readonly heading: string;
  readonly body: string;
}

/** Strip fenced code blocks, so a link or a bracket inside an example is not read as prose. */
function stripFences(text: string): string {
  return text.replace(/```[\s\S]*?```/g, "");
}

/** Split the guide on its `## ` headings. The text before the first heading is not a section. */
function sections(text: string): readonly Section[] {
  const body = stripFences(text);
  const found: Section[] = [];
  const parts = body.split(/^## /m);
  for (const part of parts.slice(1)) {
    const newline = part.indexOf("\n");
    const heading = (newline === -1 ? part : part.slice(0, newline)).trim();
    const rest = newline === -1 ? "" : part.slice(newline + 1);
    found.push({ heading, body: rest });
  }
  return found;
}

/** A heading as the construct list writes it: no backticks, lower case, single spaces. */
function normalize(text: string): string {
  return text.replace(/`/g, "").toLowerCase().replace(/\s+/g, " ").trim();
}

/** Every internal link target in a markdown file, with the fragment dropped. */
function internalLinks(text: string): readonly string[] {
  const targets: string[] = [];
  const link = /\[[^\]]*\]\(([^)\s]+)\)/g;
  for (const match of stripFences(text).matchAll(link)) {
    const target = match[1];
    if (target === undefined) continue;
    if (/^(https?:|mailto:|#)/.test(target)) continue;
    const file = target.split("#")[0];
    if (file !== undefined && file !== "") targets.push(file);
  }
  return targets;
}

/** Every diagnostic code the text mentions, sorted and deduplicated. */
function diagnosticCodes(text: string): readonly string[] {
  const found = new Set<string>();
  for (const match of text.matchAll(/\b[EW]\d{4}\b/g)) found.add(match[0]);
  return [...found].sort();
}

test("docs: per-construct pitfalls guide", () => {
  // ---- 1. the guide exists, and the guides index points at it ---------------------------------

  assert.equal(existsSync(GUIDE), true, `the guide is missing: ${GUIDE}`);
  const guide = readFileSync(GUIDE, "utf8");
  assert.ok(guide.length > 0, "the guide is empty");
  assert.equal(statSync(GUIDE).isFile(), true);

  assert.equal(existsSync(INDEX), true, `the guides index is missing: ${INDEX}`);
  const index = readFileSync(INDEX, "utf8");
  assert.ok(
    internalLinks(index).includes("pitfalls.md"),
    "docs/guides/README.md does not link to pitfalls.md",
  );

  // ---- 2. one entry per construct, each with its three parts ---------------------------------

  const found = sections(guide);
  const byHeading = new Map<string, Section>();
  for (const section of found) byHeading.set(normalize(section.heading), section);

  for (const construct of CONSTRUCTS) {
    const entry = byHeading.get(construct);
    assert.ok(
      entry !== undefined,
      `no "## " section for the construct "${construct}" (headings: ${found
        .map((s) => normalize(s.heading))
        .join(", ")})`,
    );
    for (const part of PARTS) {
      assert.ok(
        entry.body.includes(part),
        `the "${construct}" entry has no ${part} part`,
      );
    }
  }

  // Each of the three parts carries text, not just its label: the body is longer than the labels.
  for (const construct of CONSTRUCTS) {
    const entry = byHeading.get(construct);
    assert.ok(entry !== undefined);
    const stripped = entry.body.replace(/\*\*(Pitfall|What happens|What to do instead)\.\*\*/g, "");
    assert.ok(stripped.trim().length > 80, `the "${construct}" entry is too thin to be an entry`);
  }

  // The guide states, for at least one construct, that the compiler behaviour is a known gap —
  // the work package asks for a gap to be named rather than papered over.
  assert.match(guide, /Known gap/i, "the guide does not name any known gap");

  // ---- 3. every internal link resolves --------------------------------------------------------

  for (const [name, text] of [
    ["docs/guides/pitfalls.md", guide],
    ["docs/guides/README.md", index],
  ] as const) {
    const links = internalLinks(text);
    assert.ok(links.length > 0, `${name} has no internal link`);
    for (const target of links) {
      const resolved = resolve(GUIDES, target);
      assert.equal(
        existsSync(resolved),
        true,
        `${name} links to ${target}, which does not exist (${resolved})`,
      );
    }
  }

  // ---- 4. every diagnostic code mentioned has a plan page -------------------------------------

  const codes = diagnosticCodes(guide);
  assert.ok(codes.length > 0, "the guide mentions no diagnostic code");
  const missing = codes.filter((code) => !existsSync(join(DIAGNOSTICS, `${code}.md`)));
  assert.deepEqual(
    missing,
    [],
    `the guide mentions codes with no page in docs/setu-plan/02-compiler/diagnostics: ${missing.join(
      ", ",
    )}`,
  );

  // The index may mention codes too, and the same rule holds for it.
  const indexMissing = diagnosticCodes(index).filter(
    (code) => !existsSync(join(DIAGNOSTICS, `${code}.md`)),
  );
  assert.deepEqual(indexMissing, []);
});
