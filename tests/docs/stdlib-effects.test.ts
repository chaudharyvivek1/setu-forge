/** WP-143 acceptance test — the stdlib effects and complexity guide.
 *
 * Plan: `docs/setu-plan/07-engineering/workpackages/WP-143.md` (WP-143) — "Doc depth: stdlib
 * effects and complexity pass", whose acceptance is "the change has a test that fails before it
 * and passes after it" and "the docs page for the changed behaviour is updated in the same pull
 * request". `docs/setu-plan/03-stdlib/INDEX.md` lists the 63 standard library modules the guide
 * has to cover, and every module page carries a *Cost and effects* table with an `Effects` row
 * and a `Complexity` row — the contract the guide documents.
 *
 * The standard library is not implemented yet, so the guide documents the plan's contract and
 * says so: every module is `planned`. These tests hold the guide to that contract:
 *
 *   1. "docs: stdlib effects and complexity guide" — the guide exists, states that the stdlib is
 *      not implemented, covers every module the plan's index lists (with a status column), and
 *      every internal link in it resolves to a file in the repository;
 *   2. "docs: the guide quotes the plan's effect set and complexity note verbatim" — for every
 *      module and every name in its Key API, the guide's effect set and complexity note are the
 *      plan's own words, or the note says "not stated in the plan";
 *   3. "docs: the seven standard effects are the effect checker's own list" — the guide's effect
 *      table is `STANDARD_EFFECTS` from `src/effects/effects.ts`, and the two effects the plan's
 *      stdlib pages use outside that list (`os`, `process`) are recorded as such.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { STANDARD_EFFECTS } from "../../src/effects/effects.js";

const here = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(here, "..", "..", "..");
const GUIDE_DIR = join(REPO_ROOT, "docs", "guides");
const GUIDE = join(GUIDE_DIR, "stdlib-effects.md");
const STDLIB_DIR = join(REPO_ROOT, "docs", "setu-plan", "03-stdlib");
const NOT_STATED = "not stated in the plan";

/** One module page of the plan, as the guide must present it. */
interface PlanModule {
  /** `std.collections`. */
  readonly module: string;
  /** `collections.md`, relative to the stdlib folder. */
  readonly file: string;
  readonly effects: string;
  readonly errorType: string;
  readonly complexity: string;
  readonly api: readonly string[];
}

/** The module table row the guide writes for one module. */
interface GuideModuleRow {
  readonly module: string;
  readonly link: string;
  readonly status: string;
  readonly effects: string;
  readonly errorType: string;
  readonly complexity: string;
}

/** The function table row the guide writes for one Key API name. */
interface GuideFunctionRow {
  readonly module: string;
  readonly fn: string;
  readonly status: string;
  readonly effects: string;
  readonly complexity: string;
}

function readGuide(): string {
  assert.ok(existsSync(GUIDE), `the guide is missing: docs/guides/stdlib-effects.md`);
  return readFileSync(GUIDE, "utf8");
}

/** The `Effects`, `Error type` and `Complexity` rows of a module page's *Cost and effects*
 *  table, and the names in its *Key API* block. */
function readPlanModule(file: string): PlanModule {
  const text = readFileSync(join(STDLIB_DIR, file), "utf8");
  const section = text.split("## Cost and effects")[1]?.split("## Notes")[0];
  assert.ok(section, `${file}: no "Cost and effects" section`);
  const field = (name: string): string => {
    const match = new RegExp(`^\\| ${name} \\| (.*?) \\|$`, "m").exec(section);
    assert.ok(match, `${file}: no "${name}" row in the Cost and effects table`);
    return (match[1] ?? "").trim();
  };
  const apiBlock = /```setu\n([\s\S]*?)```/.exec(text);
  assert.ok(apiBlock, `${file}: no Key API block`);
  const api = (apiBlock[1] ?? "")
    .trim()
    .split(",")
    .map((name) => name.trim())
    .filter((name) => name.length > 0);
  assert.ok(api.length > 0, `${file}: the Key API block names no function`);
  return {
    module: `std.${file.replace(/\.md$/, "")}`,
    file,
    effects: field("Effects"),
    errorType: field("Error type"),
    complexity: field("Complexity"),
    api,
  };
}

/** The stdlib modules the plan's index lists, in the index's order. */
function readPlanIndex(): readonly { module: string; file: string }[] {
  const index = readFileSync(join(STDLIB_DIR, "INDEX.md"), "utf8");
  const out: { module: string; file: string }[] = [];
  for (const match of index.matchAll(/^\| \[(std\.[a-z0-9_]+)\]\(([a-z0-9_]+\.md)\)/gm)) {
    out.push({ module: match[1] ?? "", file: match[2] ?? "" });
  }
  return out;
}

/** Every module page on disk, so a page the index forgets still has to be covered. */
function stdlibPagesOnDisk(): readonly string[] {
  return readdirSync(STDLIB_DIR)
    .filter((name) => name.endsWith(".md") && name !== "INDEX.md")
    .sort();
}

function guideModuleRows(guide: string): GuideModuleRow[] {
  const rows: GuideModuleRow[] = [];
  const row =
    /^\| \[(std\.[a-z0-9_]+)\]\(([^)]+)\) \| ([A-Za-z]+) \| `([^`]+)` \| `([^`]+)` \| (.*) \|$/;
  for (const line of guide.split("\n")) {
    const match = row.exec(line);
    if (!match) continue;
    rows.push({
      module: match[1] ?? "",
      link: match[2] ?? "",
      status: match[3] ?? "",
      effects: match[4] ?? "",
      errorType: match[5] ?? "",
      complexity: (match[6] ?? "").trim(),
    });
  }
  return rows;
}

function guideFunctionRows(guide: string): GuideFunctionRow[] {
  const rows: GuideFunctionRow[] = [];
  const row = /^\| (std\.[a-z0-9_]+) \| `([^`]+)` \| ([A-Za-z]+) \| `([^`]+)` \| (.*) \|$/;
  for (const line of guide.split("\n")) {
    const match = row.exec(line);
    if (!match) continue;
    rows.push({
      module: match[1] ?? "",
      fn: match[2] ?? "",
      status: match[3] ?? "",
      effects: match[4] ?? "",
      complexity: (match[5] ?? "").trim(),
    });
  }
  return rows;
}

/** Every Markdown link in the guide that points inside the repository. */
function internalLinks(guide: string): readonly { text: string; target: string }[] {
  const out: { text: string; target: string }[] = [];
  for (const match of guide.matchAll(/\[([^\]]+)\]\(([^)\s]+)\)/g)) {
    const target = match[2] ?? "";
    if (/^(?:https?:|mailto:|#)/.test(target)) continue;
    out.push({ text: match[1] ?? "", target });
  }
  return out;
}

test("docs: stdlib effects and complexity guide", () => {
  const guide = readGuide();

  // 1. The guide exists, is a real page, and is explicit that the stdlib is not implemented.
  assert.ok(guide.length > 2000, "the guide is too short to be the effects and complexity pass");
  assert.match(guide, /^# Stdlib effects and complexity$/m, "the guide has no title");
  assert.match(
    guide,
    /not implemented/,
    "the guide must say that the standard library is not implemented yet",
  );
  assert.match(
    guide,
    /planned/,
    "the guide must carry the planned / implemented status column",
  );

  // 2. Every module the plan lists is covered, and the guide covers nothing the plan does not.
  const index = readPlanIndex();
  assert.equal(index.length, 63, "the plan's stdlib index should list 63 modules");
  const onDisk = stdlibPagesOnDisk();
  assert.equal(onDisk.length, index.length, "the stdlib folder and its index disagree");

  const rows = guideModuleRows(guide);
  const covered = new Set(rows.map((row) => row.module));
  for (const entry of index) {
    assert.ok(
      covered.has(entry.module),
      `${entry.module} is listed in docs/setu-plan/03-stdlib/INDEX.md but the guide does not cover it`,
    );
  }
  assert.equal(
    covered.size,
    index.length,
    "the guide's module table has rows the plan's index does not list",
  );
  assert.equal(rows.length, index.length, "the guide's module table repeats or drops a module");

  // Every module row links to its plan page, and the link is the page the index names.
  for (const row of rows) {
    const entry = index.find((candidate) => candidate.module === row.module);
    assert.ok(entry, `${row.module}: not in the plan's index`);
    assert.equal(
      row.link,
      `../setu-plan/03-stdlib/${entry.file}`,
      `${row.module}: the guide links to the wrong plan page`,
    );
  }

  // The status column only carries the two values the guide defines.
  for (const row of rows) {
    assert.ok(
      row.status === "planned" || row.status === "implemented",
      `${row.module}: status "${row.status}" is neither planned nor implemented`,
    );
  }

  // 3. Every internal link resolves to a file in the repository.
  const links = internalLinks(guide);
  assert.ok(links.length >= 63, `expected at least one link per module, found ${links.length}`);
  for (const link of links) {
    assert.ok(!link.target.includes("#"), `anchor links are not checked: "${link.target}"`);
    const path = resolve(GUIDE_DIR, link.target);
    assert.ok(
      existsSync(path) && statSync(path).isFile(),
      `broken link in the guide: [${link.text}](${link.target}) -> ${relative(REPO_ROOT, path)}`,
    );
    assert.ok(
      relative(REPO_ROOT, path).startsWith("docs"),
      `link points outside docs/: ${link.target}`,
    );
  }
});

test("docs: the guide quotes the plan's effect set and complexity note verbatim", () => {
  const guide = readGuide();
  const rows = guideModuleRows(guide);
  const byModule = new Map(rows.map((row) => [row.module, row]));

  for (const file of stdlibPagesOnDisk()) {
    const plan = readPlanModule(file);
    const row = byModule.get(plan.module);
    assert.ok(row, `${plan.module}: no row in the guide's module table`);

    // The effect set, the error type and the complexity note are the plan's own words.
    assert.equal(row.effects, plan.effects, `${plan.module}: effect set differs from the plan`);
    assert.equal(row.errorType, plan.errorType, `${plan.module}: error type differs from the plan`);
    assert.equal(
      row.complexity,
      plan.complexity,
      `${plan.module}: complexity note is not the plan's Complexity row verbatim`,
    );

    // The function rows: one per Key API name, the module's effect set, and a complexity note
    // that is either a clause of the plan's note or the honest "not stated in the plan".
    const fnRows = guideFunctionRows(guide).filter((fnRow) => fnRow.module === plan.module);
    assert.equal(
      fnRows.length,
      plan.api.length,
      `${plan.module}: the guide's function table does not have one row per Key API name`,
    );
    for (const fn of plan.api) {
      const fnRow = fnRows.find((candidate) => candidate.fn === fn);
      assert.ok(fnRow, `${plan.module}: no function row for "${fn}"`);
      assert.equal(
        fnRow.effects,
        plan.effects,
        `${plan.module}.${fn}: the effect set is not the module's effect set`,
      );
      assert.ok(
        fnRow.status === "planned" || fnRow.status === "implemented",
        `${plan.module}.${fn}: status "${fnRow.status}" is neither planned nor implemented`,
      );
      assert.ok(
        fnRow.complexity === NOT_STATED || plan.complexity.includes(fnRow.complexity),
        `${plan.module}.${fn}: complexity note "${fnRow.complexity}" is neither the plan's words nor "${NOT_STATED}"`,
      );
    }
  }
});

test("docs: the seven standard effects are the effect checker's own list", () => {
  const guide = readGuide();
  const tableRows = [...guide.matchAll(/^\| `([a-z]+)` \| \[[^\]]+\]\(([^)]+)\) \| ([^|]+) \|/gm)].map(
    (match) => ({
      effect: match[1] ?? "",
      link: match[2] ?? "",
      meaning: (match[3] ?? "").trim(),
    }),
  );

  // The guide's effect table is exactly the checker's STANDARD_EFFECTS, in its order.
  assert.deepEqual(
    tableRows.map((row) => row.effect),
    [...STANDARD_EFFECTS],
    "the guide's standard effect table is not STANDARD_EFFECTS from src/effects/effects.ts",
  );
  for (const row of tableRows) {
    assert.ok(row.meaning.length > 0, `${row.effect}: no meaning in the effect table`);
    const path = resolve(GUIDE_DIR, row.link);
    assert.ok(existsSync(path), `${row.effect}: the reference page ${row.link} does not exist`);
  }

  // The two effects the plan's stdlib pages use outside that list are recorded as such.
  for (const effect of ["os", "process"]) {
    assert.ok(
      !(STANDARD_EFFECTS as readonly string[]).includes(effect),
      `"${effect}" is now a standard effect — the guide's section on effects outside the standard set is stale`,
    );
    assert.match(
      guide,
      new RegExp("\\| `" + effect + "` \\|"),
      `the guide does not record the "${effect}" effect as outside the standard set`,
    );
  }
});
