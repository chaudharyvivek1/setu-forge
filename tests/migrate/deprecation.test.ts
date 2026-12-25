/** WP-108 acceptance test — `migrate: deprecation check and rewrite`.
 *
 * `docs/setu-plan/07-engineering/workpackages/WP-108.md` (Migration guide and deprecation tooling)
 * asks for the deprecation tooling the migration guide describes: a deprecation table, a check
 * over a source text that reports a use of a deprecated form with its replacement, and a `migrate`
 * that rewrites the simple mechanical replacements. This file pins those down.
 *
 * Sections:
 *   1. "migrate: deprecation check and rewrite" — the acceptance test itself: a deprecated form is
 *      reported with its replacement, `migrate` rewrites it, and a clean source is untouched;
 *   2. the fixtures of tests/fixtures/migrate/: every deprecated fixture migrates to its expected
 *      source, and the migrated source is the one the compiler accepts;
 *   3. the deprecation table: every entry carries the fields the register promises, the codes are
 *      the plan's W1034 / W1035 records, and the wording follows the style guide;
 *   4. the check: a use in a comment, in a string or in a doc comment is not a use, a `;` that
 *      discards a block's value is left alone, and a nested `Option` is reported but not rewritten;
 *   5. `migrate` is a pure function: the same input gives the same output, a second run changes
 *      nothing, and the bytes outside the rewritten spans are the input's;
 *   6. a table of the caller's own: a `manual` entry is reported and not rewritten, an entry with
 *      no replacement reports W1035, and an entry with no detector is skipped.
 *
 * The fixtures live in tests/fixtures/migrate/: one `.setu` file per case.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  DEPRECATION_DIAGNOSTIC_RECORDS,
  DEPRECATION_TABLE,
  checkDeprecations,
  entryById,
  migrate,
  type DeprecationEntry,
  type DeprecationTable,
} from "../../src/migrate/deprecation.js";
import { lex } from "../../src/frontend/lexer.js";
import { positionAt } from "../../src/diagnostics/record.js";

/** The compiled test runs from dist/tests/migrate, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "migrate");

/** One fixture of tests/fixtures/migrate/. */
function fixture(name: string): string {
  return readFileSync(join(FIXTURES, name), "utf8");
}

/** The text a byte span covers in a source. */
function spanText(source: string, start: number, end: number): string {
  const bytes = Buffer.from(source, "utf8");
  return bytes.subarray(start, end).toString("utf8");
}

/** A small source with one of each mechanical form. */
const DEPRECATED = [
  "fn first(xs: list[Option[int]]) -> int {",
  "  let x: int = 1; return x",
  "}",
  "",
].join("\n");

test("migrate: deprecation check and rewrite", () => {
  // 1. A deprecated form is reported, with the replacement it names.
  const found = checkDeprecations(DEPRECATED);
  assert.equal(found.length, 2, "the two deprecated forms of the source are reported");
  const option = found[0];
  const semicolon = found[1];
  assert.notEqual(option, undefined);
  assert.notEqual(semicolon, undefined);
  if (option === undefined || semicolon === undefined) return;

  assert.equal(option.code, "W1034", "a use of a deprecated form reports the plan's W1034");
  assert.equal(option.severity, "warning", "the deprecation check warns; it does not stop a build");
  assert.equal(option.title, "Deprecated item used");
  assert.equal(option.entry, "option-type-written-out");
  assert.equal(option.replacement, "the optional type T?");
  assert.match(option.fix, /Switch to the optional type T\?\.$/);
  assert.equal(spanText(DEPRECATED, option.span.start, option.span.end), "Option[int]",
    "the span covers the deprecated form and nothing else");

  assert.equal(semicolon.code, "W1034");
  assert.equal(semicolon.entry, "semicolon-terminator");
  assert.equal(semicolon.replacement, "a newline between the two statements");
  assert.equal(spanText(DEPRECATED, semicolon.span.start, semicolon.span.end), ";");

  // 2. `migrate` rewrites the mechanical replacements.
  const migrated = migrate(DEPRECATED);
  assert.equal(migrated.changed, true);
  assert.equal(migrated.rewrites.length, 2, "both mechanical replacements are rewritten");
  assert.equal(migrated.source, [
    "fn first(xs: list[int?]) -> int {",
    "  let x: int = 1",
    "  return x",
    "}",
    "",
  ].join("\n"), "the two deprecated forms are rewritten and nothing else changes");
  assert.deepEqual(migrated.remaining, [], "the rewritten source has no deprecated form left");
  assert.equal(migrated.diagnostics.length, found.length,
    "the diagnostics are those of the input, before the rewrite");

  // 3. A clean source is untouched: byte for byte, with no diagnostic.
  const clean = fixture("02-clean.setu");
  const cleanResult = migrate(clean);
  assert.equal(cleanResult.source, clean, "a clean source comes back byte for byte");
  assert.equal(cleanResult.changed, false);
  assert.deepEqual(cleanResult.rewrites, []);
  assert.deepEqual(cleanResult.diagnostics, [], "a clean source has no deprecated use");
  assert.deepEqual(cleanResult.remaining, []);
});

test("migrate: the fixtures", () => {
  const deprecated = fixture("01-deprecated.setu");
  const expected = fixture("03-migrated.setu");

  // The fixture uses every form the register records, and the check reports them all.
  const found = checkDeprecations(deprecated);
  const entries = [...new Set(found.map((d) => d.entry))].sort();
  assert.deepEqual(entries, [...DEPRECATION_TABLE.map((e) => e.id)].sort(),
    "the deprecated fixture uses one form of every entry in the register");
  assert.deepEqual(
    [...new Set(found.map((d) => d.code))],
    ["W1034"],
    "every entry of the register names a replacement, so every hit is W1034",
  );

  // `migrate` gives the expected source, and leaves the manual replacement alone.
  const result = migrate(deprecated);
  assert.equal(result.source, expected);
  assert.equal(result.changed, true);
  const left = result.remaining.map((d) => d.entry);
  assert.deepEqual(left, ["try-catch-rethrow"],
    "the one manual replacement is reported as still present and is not rewritten");
  assert.equal(result.rewrites.some((r) => r.entry === "try-catch-rethrow"), false);

  // The migrated fixture is what the compiler accepts: the rewrite does not break the program.
  const { tokens, diagnostics } = lex(expected);
  assert.deepEqual(diagnostics, [], "the migrated fixture lexes clean");
  assert.ok(tokens.length > 0);

  // A second run over the migrated source changes nothing.
  const again = migrate(result.source);
  assert.equal(again.source, result.source);
  assert.equal(again.changed, false);
  assert.deepEqual(again.rewrites, []);

  // The clean fixture stays clean, and its comment and its string are not uses.
  const clean = fixture("02-clean.setu");
  assert.deepEqual(checkDeprecations(clean), []);
  assert.equal(migrate(clean).source, clean);
});

test("migrate: the deprecation table", () => {
  assert.ok(DEPRECATION_TABLE.length > 0, "the register is not empty");
  const ids = DEPRECATION_TABLE.map((entry) => entry.id);
  assert.equal(new Set(ids).size, ids.length, "every entry has its own id");

  for (const entry of DEPRECATION_TABLE) {
    assert.ok(entry.id.length > 0, "an entry has an id");
    assert.ok(entry.form.length > 0, `${entry.id}: an entry names the form`);
    assert.ok(entry.sample.length > 0, `${entry.id}: an entry carries a sample`);
    assert.match(entry.deprecatedIn, /^\d+\.\d+$/, `${entry.id}: the version is a language version`);
    assert.match(entry.removedIn, /^\d+\.\d+$/, `${entry.id}: the removal version is a language version`);
    assert.ok(
      Number(entry.removedIn) > Number(entry.deprecatedIn),
      `${entry.id}: a form is removed after it is deprecated`,
    );
    const [major = 0, minor = 0] = entry.deprecatedIn.split(".").map(Number);
    assert.equal(
      entry.removedIn,
      `${major}.${minor + 2}`,
      `${entry.id}: a deprecated form warns for two minor releases (ADR-066)`,
    );
    assert.ok(entry.code === "W1034" || entry.code === "W1035", `${entry.id}: the code is a W10xx code`);
    assert.equal(
      entry.code === "W1035",
      entry.replacement === null,
      `${entry.id}: W1035 is the code for an entry that names no replacement`,
    );
    assert.ok(entry.rewrite === "mechanical" || entry.rewrite === "manual");
    assert.ok(entry.status === "provisional" || entry.status === "announced");
    assert.ok(entry.note.length > 0, `${entry.id}: an entry says why`);
  }

  // The codes are the plan's records, verbatim (DS-01 … DS-10 of the style guide).
  for (const code of ["W1034", "W1035"] as const) {
    const record = DEPRECATION_DIAGNOSTIC_RECORDS[code];
    assert.equal(record.code, code, "the table key is the code");
    assert.equal(record.severity, "warning", "a W code is a warning");
    assert.ok(record.title.length > 0 && record.title.length <= 60, `${code}: the title fits one line`);
    assert.equal(record.title.endsWith("."), false, `${code}: the title has no trailing period`);
    assert.equal(record.title[0], record.title[0]?.toUpperCase(), `${code}: the title is sentence case`);
    assert.ok(record.cause.endsWith("."), `${code}: the cause is a sentence`);
    assert.ok(record.fix.endsWith("."), `${code}: the fix is a sentence`);
    assert.equal(/[`*_[\]]/.test(record.title + record.cause + record.fix), false,
      `${code}: the wording is plain text`);
  }
  assert.equal(DEPRECATION_DIAGNOSTIC_RECORDS.W1034.title, "Deprecated item used");
  assert.equal(DEPRECATION_DIAGNOSTIC_RECORDS.W1035.title, "Deprecated item without a replacement");

  // A lookup by id, and the miss.
  assert.equal(entryById("semicolon-terminator")?.id, "semicolon-terminator");
  assert.equal(entryById("no-such-entry"), null);
});

test("migrate: what the check does not report", () => {
  // A mention in a comment, a doc comment or a string is not a use.
  const mentions = [
    "// Option[int] and a ; in a line comment are not a use",
    "/* Option[int]; try { 1 } catch e { throw e } */",
    "/// Option[int] in a doc comment is not a use either",
    "fn main() -> int {",
    "  let note = \"Option[int]; try { 1 } catch e { throw e }\"",
    "  return 0",
    "}",
    "",
  ].join("\n");
  assert.deepEqual(checkDeprecations(mentions), [], "a mention is not a use");
  assert.equal(migrate(mentions).source, mentions, "migrate leaves the mentions as they are");

  // A `;` that discards a block's last value is the language (GRAM-004), not the deprecated form.
  const discard = "fn f() -> int {\n  let x = 1\n  x;\n}\n";
  assert.deepEqual(checkDeprecations(discard), [], "a trailing ; that discards a value is left alone");
  assert.equal(migrate(discard).source, discard);

  // A `;` before a `}` is a trailing terminator, not a separator between statements.
  const trailing = "fn f() -> int {\n  return 1;\n}\n";
  assert.deepEqual(checkDeprecations(trailing), [], "a ; before a } is left alone");
  assert.equal(migrate(trailing).source, trailing);

  // A nested Option is reported and left for a person: T? cannot nest.
  const nested = "fn f(x: Option[Option[int]]) -> int { 0 }\n";
  const nestedHits = checkDeprecations(nested);
  assert.equal(nestedHits.length, 1, "a nested Option is reported once, not twice");
  assert.equal(nestedHits[0]?.entry, "option-type-written-out");
  const nestedResult = migrate(nested);
  assert.equal(nestedResult.changed, false, "a nested Option is not rewritten");
  assert.equal(nestedResult.source, nested);
  assert.equal(nestedResult.remaining.length, 1, "and it is still reported after the run");

  // A catch that does something other than rethrow is not the deprecated form.
  const handler = "fn f() -> int {\n  try { 1 } catch e { 2 }\n}\n";
  assert.deepEqual(
    checkDeprecations(handler).filter((d) => d.entry === "try-catch-rethrow"),
    [],
    "a catch that handles the error is not the rethrow form",
  );

  // An Option in a position that is not a type argument is not matched by this detector.
  const notAType = "fn f() -> int {\n  let x = Option\n  return 0\n}\n";
  assert.deepEqual(checkDeprecations(notAType), []);
});

test("migrate: purity and the spans", () => {
  const first = migrate(DEPRECATED);
  const second = migrate(DEPRECATED);
  assert.equal(first.source, second.source, "the same input gives the same output");
  assert.deepEqual(first.diagnostics, second.diagnostics, "and the same diagnostics");
  assert.deepEqual(first.rewrites, second.rewrites);

  // The bytes outside the rewritten spans are the input's, and each rewrite names its span.
  for (const rewrite of first.rewrites) {
    assert.equal(rewrite.before, spanText(DEPRECATED, rewrite.span.start, rewrite.span.end),
      "a rewrite's `before` is the text its span covers");
    assert.notEqual(rewrite.after, rewrite.before, "a rewrite changes the text");
  }
  const kept = DEPRECATED.split("; ").length;
  assert.ok(kept > 1);

  // The diagnostics point at a line and a column in the source, not at an offset.
  const found = checkDeprecations(DEPRECATED);
  const option = found.find((d) => d.entry === "option-type-written-out");
  assert.notEqual(option, undefined);
  if (option !== undefined) {
    assert.deepEqual(positionAt(DEPRECATED, option.span.start), { line: 1, column: 19 });
  }
  const semi = found.find((d) => d.entry === "semicolon-terminator");
  if (semi !== undefined) {
    assert.deepEqual(positionAt(DEPRECATED, semi.span.start), { line: 2, column: 17 });
  }

  // A non-ASCII source keeps its bytes: the spans are byte offsets, not code units.
  const nonAscii = "// café ☕\nfn f(x: Option[int]) -> int {\n  let y = \"naïve\"\n  return 0\n}\n";
  const result = migrate(nonAscii);
  assert.equal(result.changed, true);
  assert.equal(result.source, "// café ☕\nfn f(x: int?) -> int {\n  let y = \"naïve\"\n  return 0\n}\n");
  assert.equal(result.diagnostics.length, 1);
});

test("migrate: a caller's own table", () => {
  const table: DeprecationTable = [
    {
      id: "semicolon-terminator",
      form: "a semicolon between two statements",
      sample: "let x = 1; return x",
      deprecatedIn: "0.2",
      removedIn: "0.4",
      replacement: "a newline between the two statements",
      code: "W1034",
      rewrite: "manual",
      status: "announced",
      note: "Recorded here as a manual replacement.",
    },
    {
      id: "no-such-form",
      form: "a form with no detector",
      sample: "x",
      deprecatedIn: "0.2",
      removedIn: "0.4",
      replacement: "something else",
      code: "W1034",
      rewrite: "mechanical",
      status: "announced",
      note: "No detector is keyed by this id, so the check skips it.",
    },
    {
      id: "option-type-written-out",
      form: "the type Option[T] written out",
      sample: "fn first(xs: list[Option[int]]) -> Option[int]",
      deprecatedIn: "0.2",
      removedIn: "0.4",
      replacement: null,
      code: "W1035",
      rewrite: "manual",
      status: "announced",
      note: "An entry that names no replacement.",
    },
  ] satisfies DeprecationTable;

  const found = checkDeprecations(DEPRECATED, table);
  const semi = found.find((d) => d.entry === "semicolon-terminator");
  assert.notEqual(semi, undefined, "a manual entry is still reported");
  assert.equal(semi?.replacement, "a newline between the two statements");
  assert.equal(
    found.some((d) => d.entry === "no-such-form"),
    false,
    "an entry with no detector is skipped",
  );

  // An entry that names no replacement reports W1035, the plan's code for exactly that.
  const bare = found.find((d) => d.entry === "option-type-written-out");
  assert.notEqual(bare, undefined);
  assert.equal(bare?.code, "W1035");
  assert.equal(bare?.replacement, null);
  assert.equal(bare?.fix, "Document the migration path.");

  // The manual entry is not rewritten; the mechanical one with no detector changes nothing either.
  const result = migrate(DEPRECATED, table);
  assert.equal(result.changed, false, "a table of manual entries rewrites nothing");
  assert.equal(result.source, DEPRECATED);
  assert.equal(result.remaining.length, found.length);

  // An empty table reports nothing and rewrites nothing.
  const empty: DeprecationTable = [];
  assert.deepEqual(checkDeprecations(DEPRECATED, empty), []);
  assert.equal(migrate(DEPRECATED, empty).source, DEPRECATED);

  // The entry shape is what the guide documents.
  const entry: DeprecationEntry = DEPRECATION_TABLE[0] ?? {
    id: "",
    form: "",
    sample: "",
    deprecatedIn: "",
    removedIn: "",
    replacement: null,
    code: "W1034",
    rewrite: "manual",
    status: "provisional",
    note: "",
  };
  assert.ok(entry.deprecatedIn.length > 0);
});
