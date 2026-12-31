/** WP-150 acceptance test — the recovery runbook (`docs/guides/recovery-runbook.md`).
 *
 * Plan: `docs/setu-plan/07-engineering/workpackages/WP-150.md` — "Error recovery: the playbook as
 * a runbook page", with the acceptance rule that "the docs page for the changed behaviour is
 * updated in the same pull request" and that the change has a test that fails before it.
 *
 * The page is a guide outside the plan set, so the plan's own link checker (`tools/check_docs.py`)
 * does not see it. This test is the checker for it, and it holds what the work package promises:
 *
 *   1. the page exists, and `docs/guides/README.md` indexes it;
 *   2. it has one entry per failure mode the plan's recovery playbook names — the twelve classes
 *      of the mistake taxonomy, read from the plan page rather than hard-coded here — and every
 *      entry has the four parts the page's own introduction promises: Symptom, First check,
 *      Action, Stop rule;
 *   3. every internal link in the page and the index resolves to a file in the repository, and a
 *      link with a fragment points at a heading of the page it is in;
 *   4. every path the page names under `src/`, `tools/`, `tests/`, `docs/` or `agents/` exists, so
 *      a runbook entry cannot cite tooling that is not in the repository;
 *   5. it names the repository's own gate (`bash tools/verify.sh`) and the mistake budget, and it
 *      names the failure modes that have no tooling yet;
 *   6. every diagnostic code it mentions has a page in `docs/setu-plan/02-compiler/diagnostics`,
 *      unless the page's own "Known gaps" section names that code as one without a plan page.
 *
 * The page is prose; this test does not run the tooling it describes, so it stays a check of the
 * document rather than of the gates.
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
const GUIDE = join(GUIDES, "recovery-runbook.md");
const INDEX = join(GUIDES, "README.md");
const DIAGNOSTICS = join(ROOT, "docs", "setu-plan", "02-compiler", "diagnostics");
const PLAYBOOK = join(ROOT, "docs", "setu-plan", "11-long-tasks", "recovery-playbook.md");
const TAXONOMY = join(ROOT, "docs", "setu-plan", "11-long-tasks", "mistake-taxonomy.md");

/** The four parts every failure-mode entry has. */
const PARTS: readonly string[] = ["**Symptom.**", "**First check.**", "**Action.**", "**Stop rule.**"];

/** A section of the guide: its heading and the body under it. */
interface Section {
  readonly heading: string;
  readonly body: string;
}

/** Strip fenced code blocks, so a link or a bracket inside an example is not read as prose. */
function stripFences(text: string): string {
  return text.replace(/```[\s\S]*?```/g, "");
}

/** Split a markdown text on its `## ` headings. The text before the first heading is not a section. */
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

/** A heading as a name is compared: no backticks, lower case, single spaces. */
function normalize(text: string): string {
  return text.replace(/`/g, "").toLowerCase().replace(/\s+/g, " ").trim();
}

/** The anchor a markdown renderer gives a heading: lower case, punctuation dropped, spaces as `-`. */
function slug(heading: string): string {
  return normalize(heading)
    .replace(/[^a-z0-9 -]/g, "")
    .replace(/ /g, "-");
}

/** Every internal link target in a markdown file, with its fragment when it has one. */
function internalLinks(text: string): readonly { readonly file: string; readonly fragment: string }[] {
  const targets: { readonly file: string; readonly fragment: string }[] = [];
  const link = /\[[^\]]*\]\(([^)\s]+)\)/g;
  for (const match of stripFences(text).matchAll(link)) {
    const target = match[1];
    if (target === undefined) continue;
    if (/^(https?:|mailto:)/.test(target)) continue;
    const [file, fragment] = target.split("#");
    targets.push({ file: file ?? "", fragment: fragment ?? "" });
  }
  return targets;
}

/** Every diagnostic code the text mentions, sorted and deduplicated. */
function diagnosticCodes(text: string): readonly string[] {
  const found = new Set<string>();
  for (const match of text.matchAll(/\b[EW]\d{4}\b/g)) found.add(match[0]);
  return [...found].sort();
}

/** Every repository path the text names in backticks under a top-level directory that is checked. */
function repoPaths(text: string): readonly string[] {
  const found = new Set<string>();
  const path = /(?:^|[^A-Za-z0-9_./-])((?:src|process|tools|tests|docs|agents)\/[A-Za-z0-9_./-]+)/g;
  for (const span of stripFences(text).matchAll(/`([^`]+)`/g)) {
    const inside = span[1];
    if (inside === undefined) continue;
    for (const match of inside.matchAll(path)) {
      const named = match[1];
      if (named === undefined) continue;
      found.add(named.replace(/[.,;:]+$/, ""));
    }
  }
  return [...found].sort();
}

/** The twelve mistake classes of a long task, read from the taxonomy table in the plan. */
function taxonomyClasses(): readonly string[] {
  const text = readFileSync(TAXONOMY, "utf8");
  const lines = text.split("\n");
  // The class table is the one headed "| Class | Example | Detector |"; the page's "At a glance"
  // table above it has the same shape and is not the taxonomy.
  const header = lines.findIndex((line) => /^\|\s*Class\s*\|/.test(line));
  assert.ok(header !== -1, "the taxonomy page has no '| Class |' table");
  const classes: string[] = [];
  for (const line of lines.slice(header + 1)) {
    if (!line.startsWith("|")) break;
    const name = line.split("|")[1]?.trim();
    if (name === undefined || name === "" || /^-+$/.test(name)) continue;
    classes.push(name);
  }
  return classes;
}

test("docs: recovery runbook", () => {
  // ---- 1. the page exists, and the guides index points at it ---------------------------------

  assert.equal(existsSync(GUIDE), true, `the runbook is missing: ${GUIDE}`);
  const guide = readFileSync(GUIDE, "utf8");
  assert.ok(guide.length > 0, "the runbook is empty");
  assert.equal(statSync(GUIDE).isFile(), true);

  assert.equal(existsSync(INDEX), true, `the guides index is missing: ${INDEX}`);
  const index = readFileSync(INDEX, "utf8");
  assert.ok(
    internalLinks(index).some((link) => link.file === "recovery-runbook.md"),
    "docs/guides/README.md does not link to recovery-runbook.md",
  );

  // ---- 2. one entry per failure mode, each with its four parts -------------------------------

  const classes = taxonomyClasses();
  assert.equal(
    classes.length,
    12,
    `the taxonomy page should name twelve mistake classes, read ${classes.length}`,
  );

  const found = sections(guide);
  const byHeading = new Map<string, Section>();
  for (const section of found) byHeading.set(normalize(section.heading), section);

  for (const failure of classes) {
    const entry = byHeading.get(normalize(failure));
    assert.ok(
      entry !== undefined,
      `no "## " section for the failure mode "${failure}" (headings: ${found
        .map((s) => normalize(s.heading))
        .join(", ")})`,
    );
    for (const part of PARTS) {
      assert.ok(entry.body.includes(part), `the "${failure}" entry has no ${part} part`);
    }
    const stripped = entry.body.replace(
      /\*\*(Symptom|First check|Action|Stop rule)\.\*\*/g,
      "",
    );
    assert.ok(
      stripped.trim().length > 200,
      `the "${failure}" entry is too thin to be an entry (${stripped.trim().length} chars)`,
    );
  }

  // The playbook's own five steps are on the page, so the entries are read in their context.
  const playbook = readFileSync(PLAYBOOK, "utf8");
  assert.match(playbook, /If the same gate fails twice on the same cause/, "the plan's playbook changed");
  assert.match(
    guide,
    /If the same gate fails twice on the same cause/,
    "the runbook does not state the playbook's escalation step",
  );

  // ---- 3. every internal link resolves, and every fragment is a heading -----------------------

  for (const [name, text] of [
    ["docs/guides/recovery-runbook.md", guide],
    ["docs/guides/README.md", index],
  ] as const) {
    const links = internalLinks(text);
    assert.ok(links.length > 0, `${name} has no internal link`);
    for (const link of links) {
      if (link.file === "") {
        // A same-page anchor: it must name a heading of the page it is in.
        const anchors = sections(text).map((section) => slug(section.heading));
        assert.ok(
          anchors.includes(link.fragment),
          `${name} links to #${link.fragment}, which is not a heading of the page`,
        );
        continue;
      }
      const resolved = resolve(GUIDES, link.file);
      assert.equal(
        existsSync(resolved),
        true,
        `${name} links to ${link.file}, which does not exist (${resolved})`,
      );
      if (link.fragment !== "" && resolved.startsWith(GUIDES)) {
        const target = readFileSync(resolved, "utf8");
        const anchors = sections(target).map((section) => slug(section.heading));
        assert.ok(
          anchors.includes(link.fragment),
          `${name} links to ${link.file}#${link.fragment}, which is not a heading of that page`,
        );
      }
    }
  }

  // ---- 4. every repository path the page names exists -----------------------------------------

  const paths = repoPaths(guide);
  assert.ok(paths.length > 0, "the runbook names no repository path");
  const missing = paths.filter((path) => !existsSync(resolve(ROOT, path)));
  assert.deepEqual(missing, [], `the runbook names paths that do not exist: ${missing.join(", ")}`);

  // The tooling the work package asks the page to be grounded in is named, and exists.
  for (const required of [
    "tools/verify.sh",
    "process/gates/",
    "process/budget/mistake-budget.ts",
    "process/checkpoint/",
    "process/ledger/",
    "process/assumptions/",
  ] as const) {
    assert.ok(
      paths.some((path) => path === required || path.startsWith(required)),
      `the runbook never names ${required}`,
    );
    assert.equal(existsSync(resolve(ROOT, required)), true, `${required} is not in the repository`);
  }
  assert.match(guide, /bash tools\/verify\.sh/, "the runbook does not name the repository's gate");
  assert.match(guide, /mistake budget/i, "the runbook does not name the mistake budget");
  assert.match(guide, /canContinue/, "the runbook does not name the stop rule");

  // ---- 5. the page is honest about the failure modes with no tooling yet ----------------------

  assert.match(guide, /Known gap/i, "the runbook does not name any known gap");
  const gaps = byHeading.get("known gaps: failure modes with no tooling yet");
  assert.ok(
    gaps !== undefined,
    "the runbook has no '## Known gaps: failure modes with no tooling yet' section",
  );
  // The gaps section is a table of rows, one per failure mode with no tooling.
  const gapRows = gaps.body.split("\n").filter((line) => line.startsWith("| ") && !line.startsWith("| Failure"));
  assert.ok(gapRows.length >= 4, `the gaps table has only ${gapRows.length} row(s)`);

  // ---- 6. every diagnostic code mentioned has a plan page, or is named as a gap --------------

  const gapCodes = new Set(diagnosticCodes(gaps.body));
  const codes = diagnosticCodes(guide);
  const unmapped = codes.filter(
    (code) => !existsSync(join(DIAGNOSTICS, `${code}.md`)) && !gapCodes.has(code),
  );
  assert.deepEqual(
    unmapped,
    [],
    `the runbook mentions codes with no page in docs/setu-plan/02-compiler/diagnostics and no line in its gaps section: ${unmapped.join(
      ", ",
    )}`,
  );

  // At least one code with a plan page is used, so the rule above is not vacuous.
  assert.ok(
    codes.some((code) => existsSync(join(DIAGNOSTICS, `${code}.md`))),
    "the runbook mentions no diagnostic code that has a plan page",
  );

  // The index may mention codes too, and the same rule holds for it.
  const indexMissing = diagnosticCodes(index).filter(
    (code) => !existsSync(join(DIAGNOSTICS, `${code}.md`)),
  );
  assert.deepEqual(indexMissing, []);
});
