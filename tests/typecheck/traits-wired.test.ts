// Backlog: the trait impl checker is wired into `setuc check` (continues audit finding A-3).
//
// `src/traits/` (LANG-025) checked every impl block against the trait it names — E3009 unknown
// trait, E3026 two impls of one trait for one type, E3011 a method the trait requires is
// missing, E3012 a method the trait does not declare — but no CLI command called it.
// `runFrontEnd` now runs `checkImpls(buildTraitTable(ast))`, so `setuc check` reports them.

import assert from "node:assert/strict";
import { test } from "node:test";

import { analyzeSource } from "../../src/cli.js";

/** The diagnostic codes `analyzeSource` reports for one source. */
function codes(source: string): string[] {
  return analyzeSource(source).diagnostics.map((diagnostic) => diagnostic.code);
}

const VALID = [
  "trait Show {",
  "  fn show(self: int) -> string",
  "}",
  "",
  "struct Bar {",
  "  v: int",
  "}",
  "",
  "impl Show for Bar {",
  "  fn show(self: Bar) -> string {",
  '    "bar"',
  "  }",
  "}",
  "",
].join("\n");

const MISSING_METHOD = [
  "trait Show {",
  "  fn show(self: int) -> string",
  "}",
  "",
  "struct Bar {",
  "  v: int",
  "}",
  "",
  "impl Show for Bar {",
  "}",
  "",
].join("\n");

const UNKNOWN_TRAIT = [
  "struct Bar {",
  "  v: int",
  "}",
  "",
  "impl Missing for Bar {",
  "  fn show(self: Bar) -> string {",
  '    "bar"',
  "  }",
  "}",
  "",
].join("\n");

const TWO_IMPLS = [
  "trait Show {",
  "  fn show(self: int) -> string",
  "}",
  "",
  "struct Bar {",
  "  v: int",
  "}",
  "",
  "impl Show for Bar {",
  "  fn show(self: Bar) -> string {",
  '    "a"',
  "  }",
  "}",
  "",
  "impl Show for Bar {",
  "  fn show(self: Bar) -> string {",
  '    "b"',
  "  }",
  "}",
  "",
].join("\n");

const EXTRA_METHOD = [
  "trait Show {",
  "  fn show(self: int) -> string",
  "}",
  "",
  "struct Bar {",
  "  v: int",
  "}",
  "",
  "impl Show for Bar {",
  "  fn show(self: Bar) -> string {",
  '    "bar"',
  "  }",
  "  fn extra(self: Bar) -> int {",
  "    1",
  "  }",
  "}",
  "",
].join("\n");

test("typecheck: setuc check reports the trait impl checker's diagnostics", () => {
  assert.deepEqual(codes(VALID), [], "a complete impl reports nothing");

  assert.ok(
    codes(MISSING_METHOD).includes("E3011"),
    `a missing trait method is E3011, got [${codes(MISSING_METHOD).join(", ")}]`,
  );
  assert.ok(
    codes(UNKNOWN_TRAIT).includes("E3009"),
    `an unknown trait is E3009, got [${codes(UNKNOWN_TRAIT).join(", ")}]`,
  );
  assert.ok(
    codes(TWO_IMPLS).includes("E3026"),
    `two impls of one trait for one type is E3026, got [${codes(TWO_IMPLS).join(", ")}]`,
  );
  assert.ok(
    codes(EXTRA_METHOD).includes("E3012"),
    `a method the trait does not declare is E3012, got [${codes(EXTRA_METHOD).join(", ")}]`,
  );
});
