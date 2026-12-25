/** WP-068 acceptance test — the ownership and borrow checker (PASS-012, T-012).
 *
 * PASS-012 lists the checks the pass makes — "use after move", "double move", "conflicting
 * borrow" — and its invariants: "the pass never accepts a program it should reject", "the pass is
 * a pure function of its input", "diagnostics carry a stable code, a cause and a fix". T-012
 * names the cases: "Move, double move, borrow outlives owner". `00-overview/correctness.md` gives
 * the borrow checker's layer as "use after move, conflicting borrow". This file pins those down.
 *
 * Sections:
 *   1. "ownership: borrow checker" — the acceptance test itself: a use after move is reported, a
 *      valid borrow passes, two mutable borrows are reported;
 *   2. the fixture inventory: every `fail-*` fixture reports the code and the detail its name
 *      promises, every other fixture is clean, and no fixture is left out of the table;
 *   3. the diagnostic records: E6001..E6005 and E4027 are the plan's records verbatim, read from
 *      the plan's own pages, and every diagnostic the pass emits carries the record of its code;
 *   4. the checks in detail: double move, move of a borrowed value, mutation while borrowed, the
 *      two conflicting-borrow shapes, the two borrow-outlives-its-owner shapes, the borrow
 *      operations, copy types and untracked places, shadowing, branches and loops, a lambda;
 *   5. determinism and purity: the same input gives the same result, and the AST is not modified.
 *
 * The fixtures live in tests/fixtures/ownership/: `NN-<what>-ok.setu` are clean files and
 * `fail-<what>.setu` must produce the diagnostic their name promises.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { lower } from "../../src/frontend/cst-to-ast.js";
import { lex } from "../../src/frontend/lexer.js";
import { resolveNames } from "../../src/frontend/name-resolution.js";
import { parse } from "../../src/frontend/parser.js";
import type { SourceFile } from "../../src/frontend/ast.js";
import {
  BORROW_OPERATIONS,
  checkOwnership,
  checkOwnershipSource,
  compareOwnershipDiagnostics,
  COPY_TYPES,
  DIAGNOSTIC_RECORDS,
  OWNERSHIP_CODES,
  ownershipDiagnostic,
  type OwnershipCheckResult,
  type OwnershipDiagnostic,
  type OwnershipDiagnosticCode,
  type SourceOwnershipCheckResult,
} from "../../src/ownership/check.js";

/** The compiled test runs from dist/tests/ownership, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, "..", "..", "..");
const FIXTURES = join(ROOT, "tests", "fixtures", "ownership");
const PLAN_DIAGNOSTICS = join(ROOT, "docs", "setu-plan", "02-compiler", "diagnostics");

/** The header the fixtures share: a type to own and a name for a borrow of it. */
const PRELUDE = `struct Point {
  x: int,
}

type Ref = Point
`;

/** Check one source text and give the result, with the front end's diagnostics beside it. */
function check(source: string): SourceOwnershipCheckResult {
  return checkOwnershipSource(source);
}

/** Check a source text that starts with the shared prelude. */
function checkWithPrelude(body: string): SourceOwnershipCheckResult {
  return check(`${PRELUDE}\n${body}\n`);
}

/** The codes of a result, in the order the pass reports them. */
function codes(result: OwnershipCheckResult): OwnershipDiagnosticCode[] {
  return result.diagnostics.map((d) => d.code);
}

/** Read one fixture. */
function fixture(name: string): string {
  return readFileSync(join(FIXTURES, name), "utf8");
}

/** What one `fail-*` fixture must report: the code, and the detail text. */
interface Expected {
  readonly code: OwnershipDiagnosticCode;
  readonly detail: string;
}

/** Every `fail-*` fixture and what it must report. A fixture not listed here must be clean. */
const FAIL_FIXTURES: Readonly<Record<string, readonly Expected[]>> = {
  "fail-use-after-move.setu": [
    { code: "E6003", detail: "`a` is used in `main` after it was moved into `b`." },
  ],
  "fail-double-move.setu": [
    { code: "E6004", detail: "`a` is moved in `main` after it was moved into `b`." },
  ],
  "fail-two-mutable-borrows.setu": [
    {
      code: "E4027",
      detail: "`a` is borrowed mutably in `main` while `m` holds a mutable borrow of it.",
    },
  ],
  "fail-mutable-borrow-with-shared.setu": [
    {
      code: "E6002",
      detail: "`a` is borrowed mutably in `main` while `r` holds a shared borrow of it.",
    },
  ],
  "fail-move-of-borrowed.setu": [
    { code: "E6005", detail: "`a` is moved in `main` while `r` holds a shared borrow of it." },
  ],
  "fail-mutate-while-borrowed.setu": [
    { code: "E6002", detail: "`a` is assigned in `main` while `r` holds a shared borrow of it." },
  ],
  "fail-return-borrowed-local.setu": [
    {
      code: "E6001",
      detail:
        "`a` is borrowed in `leak` and the borrow is returned through `r`, but `a` is a local of `leak`.",
    },
  ],
  "fail-borrow-outlives-block.setu": [
    {
      code: "E6001",
      detail: "`r` holds a borrow of `a` in `main` after `a`'s block ends.",
    },
  ],
};

/* -------------------------------------------------------------- 1. acceptance */

test("ownership: borrow checker", () => {
  // A use after move is reported.
  const moved = check(fixture("fail-use-after-move.setu"));
  assert.deepEqual(codes(moved), ["E6003"]);
  const useAfterMove = moved.diagnostics[0];
  assert.ok(useAfterMove !== undefined);
  assert.equal(useAfterMove.title, "Use after move");
  assert.equal(useAfterMove.severity, "error");
  assert.equal(useAfterMove.detail, "`a` is used in `main` after it was moved into `b`.");

  // A valid borrow passes.
  const valid = check(fixture("01-valid-shared-borrow-ok.setu"));
  assert.deepEqual(valid.diagnostics, []);
  assert.deepEqual(
    valid.functions.map((f) => ({ name: f.name, borrows: f.borrows, diagnostics: f.diagnostics })),
    [{ name: "peek", borrows: 1, diagnostics: 0 }],
  );

  // Two mutable borrows are reported.
  const twice = check(fixture("fail-two-mutable-borrows.setu"));
  assert.deepEqual(codes(twice), ["E4027"]);
  const twoMutable = twice.diagnostics[0];
  assert.ok(twoMutable !== undefined);
  assert.equal(twoMutable.title, "Cannot take a mutable borrow twice");
  assert.equal(twoMutable.fix, "End the first borrow before taking the second.");
});

/* -------------------------------------------------------------- 2. fixtures */

test("ownership: the fixture inventory", () => {
  const files = readdirSync(FIXTURES)
    .filter((name) => name.endsWith(".setu"))
    .sort();
  assert.ok(files.length > 0);

  for (const name of files) {
    const source = fixture(name);
    const result = check(source);
    // Every fixture parses, lowers and resolves cleanly: the ownership diagnostics are the only
    // ones the fixture is about.
    assert.deepEqual(
      result.frontendDiagnostics.map((d) => d.code),
      [],
      `${name} has frontend diagnostics`,
    );
    const expected = FAIL_FIXTURES[name];
    if (expected === undefined) {
      assert.ok(!name.startsWith("fail-"), `${name} starts with fail- but is not in the table`);
      assert.deepEqual(
        result.diagnostics.map((d) => `${d.code} ${d.detail}`),
        [],
        `${name} should be clean`,
      );
    } else {
      assert.deepEqual(
        result.diagnostics.map((d) => ({ code: d.code, detail: d.detail })),
        expected.map((e) => ({ code: e.code, detail: e.detail })),
        `${name} reports the wrong diagnostics`,
      );
    }
  }

  // Every entry of the table is a file that exists.
  for (const name of Object.keys(FAIL_FIXTURES)) {
    assert.ok(files.includes(name), `${name} is in the table but missing from the fixtures`);
  }
});

/* -------------------------------------------------------------- 3. records */

/** The plan's own "Compiler record" block for a code, parsed out of its page. */
function planRecord(code: string): Record<string, string> {
  const page = readFileSync(join(PLAN_DIAGNOSTICS, `${code}.md`), "utf8");
  const start = page.indexOf("## Compiler record");
  assert.ok(start >= 0, `${code}.md has no Compiler record section`);
  const open = page.indexOf("```json", start);
  const close = page.indexOf("```", open + 7);
  assert.ok(open >= 0 && close > open, `${code}.md has no json record block`);
  const parsed: unknown = JSON.parse(page.slice(open + 7, close));
  assert.ok(typeof parsed === "object" && parsed !== null);
  const record: Record<string, string> = {};
  for (const [key, value] of Object.entries(parsed)) {
    if (typeof value === "string") record[key] = value;
  }
  return record;
}

test("ownership: the diagnostic records are the plan's, verbatim", () => {
  assert.deepEqual([...OWNERSHIP_CODES].sort(), ["E4027", "E6001", "E6002", "E6003", "E6004", "E6005"]);
  for (const code of OWNERSHIP_CODES) {
    const record = DIAGNOSTIC_RECORDS[code];
    const plan = planRecord(code);
    assert.equal(record.code, code);
    assert.equal(record.code, plan["code"], `${code}: code differs from the plan`);
    assert.equal(record.severity, plan["severity"], `${code}: severity differs from the plan`);
    assert.equal(record.title, plan["title"], `${code}: title differs from the plan`);
    assert.equal(record.cause, plan["cause"], `${code}: cause differs from the plan`);
    assert.equal(record.fix, plan["fix"], `${code}: fix differs from the plan`);
  }
});

test("ownership: every diagnostic carries the record of its code", () => {
  const files = readdirSync(FIXTURES).filter((name) => name.endsWith(".setu"));
  let seen = 0;
  for (const name of files) {
    for (const diagnostic of check(fixture(name)).diagnostics) {
      seen++;
      const record = DIAGNOSTIC_RECORDS[diagnostic.code];
      assert.equal(diagnostic.severity, record.severity);
      assert.equal(diagnostic.title, record.title);
      assert.equal(diagnostic.cause, record.cause);
      assert.equal(diagnostic.fix, record.fix);
      assert.ok(diagnostic.detail.length > 0, "a diagnostic has no detail");
      assert.ok(diagnostic.span.end > diagnostic.span.start, "a diagnostic has an empty span");
    }
  }
  assert.ok(seen > 0, "no fixture produced a diagnostic");

  // The builder produces the same shape.
  const built = ownershipDiagnostic("E6003", { start: 1, end: 2 }, "detail");
  assert.deepEqual(built, {
    code: "E6003",
    severity: "error",
    title: "Use after move",
    cause: "A value is read after it was moved.",
    fix: "Clone the value or borrow it.",
    span: { start: 1, end: 2 },
    detail: "detail",
  });
});

/* -------------------------------------------------------------- 4. the checks */

test("ownership: double move", () => {
  const result = checkWithPrelude(`fn main() -> unit {
  let a: Point = Point.new()
  let b: Point = a
  let c: Point = a
  print(b)
  print(c)
}`);
  assert.deepEqual(codes(result), ["E6004"]);
  assert.equal(result.diagnostics[0]?.detail, "`a` is moved in `main` after it was moved into `b`.");
});

test("ownership: moving out of a borrowed value", () => {
  const result = checkWithPrelude(`fn main() -> unit {
  let a: Point = Point.new()
  let r = a.borrow()
  let b: Point = a
  print(r)
  print(b)
}`);
  assert.deepEqual(codes(result), ["E6005"]);
  assert.equal(
    result.diagnostics[0]?.detail,
    "`a` is moved in `main` while `r` holds a shared borrow of it.",
  );
});

test("ownership: two mutable borrows conflict, and the second is not recorded", () => {
  const result = checkWithPrelude(`fn main() -> unit {
  let a: Point = Point.new()
  let m = a.borrow_mut()
  let n = a.borrow_mut()
  print(m)
  print(n)
}`);
  assert.deepEqual(codes(result), ["E4027"]);
  assert.equal(result.functions[0]?.borrows, 1, "the rejected borrow is not counted");
});

test("ownership: a mutable borrow with a live shared borrow", () => {
  const result = checkWithPrelude(`fn main() -> unit {
  let a: Point = Point.new()
  let r = a.borrow()
  let m = a.borrow_mut()
  print(r)
  print(m)
}`);
  assert.deepEqual(codes(result), ["E6002"]);
  assert.equal(
    result.diagnostics[0]?.detail,
    "`a` is borrowed mutably in `main` while `r` holds a shared borrow of it.",
  );
});

test("ownership: a shared borrow with a live mutable borrow", () => {
  const result = checkWithPrelude(`fn main() -> unit {
  let a: Point = Point.new()
  let m = a.borrow_mut()
  let r = a.borrow()
  print(m)
  print(r)
}`);
  assert.deepEqual(codes(result), ["E6002"]);
  assert.equal(
    result.diagnostics[0]?.detail,
    "`a` is borrowed in `main` while `m` holds a mutable borrow of it.",
  );
});

test("ownership: reading a place while a mutable borrow of it is live", () => {
  const result = checkWithPrelude(`fn main() -> unit {
  let a: Point = Point.new()
  let m = a.borrow_mut()
  print(a)
  print(m)
}`);
  assert.deepEqual(codes(result), ["E6002"]);
  assert.equal(
    result.diagnostics[0]?.detail,
    "`a` is read in `main` while `m` holds a mutable borrow of it.",
  );
});

test("ownership: mutation while borrowed", () => {
  const assign = checkWithPrelude(`fn main() -> unit {
  let mut a: Point = Point.new()
  let r = a.borrow()
  a = Point.new()
  print(r)
}`);
  assert.deepEqual(codes(assign), ["E6002"]);
  assert.equal(
    assign.diagnostics[0]?.detail,
    "`a` is assigned in `main` while `r` holds a shared borrow of it.",
  );

  // A compound assignment reads the place before it writes it.
  const compound = check(`fn main() -> unit {
  let mut a: int = 1
  let r = a.borrow()
  a += 1
  print(r)
}`);
  assert.deepEqual(codes(compound), ["E6002"]);

  // A write through a field is a mutation of the place the field belongs to.
  const field = checkWithPrelude(`fn main() -> unit {
  let mut a: Point = Point.new()
  let r = a.borrow()
  a.x = 2
  print(r)
}`);
  assert.deepEqual(codes(field), ["E6002"]);
  assert.equal(
    field.diagnostics[0]?.detail,
    "`a` is assigned in `main` while `r` holds a shared borrow of it.",
  );
});

test("ownership: reassignment releases the borrow the binding held", () => {
  const result = checkWithPrelude(`fn main() -> unit {
  let mut r: Ref = Point.new()
  let a: Point = Point.new()
  r = a.borrow()
  r = a.borrow()
  print(r)
}`);
  assert.deepEqual(codes(result), []);
});

test("ownership: the return of a borrowed local", () => {
  const direct = checkWithPrelude(`fn leak() -> Ref {
  let a: Point = Point.new()
  return a.borrow()
}`);
  assert.deepEqual(codes(direct), ["E6001"]);
  assert.equal(
    direct.diagnostics[0]?.detail,
    "`a` is borrowed in `leak` and the borrow is returned, but `a` is a local of `leak`.",
  );

  // The same, through a binding that holds the borrow.
  const viaHolder = checkWithPrelude(`fn leak() -> Ref {
  let a: Point = Point.new()
  let r = a.borrow()
  return r
}`);
  assert.deepEqual(codes(viaHolder), ["E6001"]);
  assert.equal(
    viaHolder.diagnostics[0]?.detail,
    "`a` is borrowed in `leak` and the borrow is returned through `r`, but `a` is a local of `leak`.",
  );

  // A borrow of a parameter may be returned: the caller owns the value.
  const fromParam = checkWithPrelude(`fn first(p: Point) -> Ref {
  return p.borrow()
}`);
  assert.deepEqual(codes(fromParam), []);
});

test("ownership: a borrow that outlives the block of its owner", () => {
  const result = checkWithPrelude(`fn main() -> unit {
  let mut r: Ref = Point.new()
  if true {
    let a: Point = Point.new()
    r = a.borrow()
    print(r)
  }
  print(r)
}`);
  assert.deepEqual(codes(result), ["E6001"]);
  assert.equal(
    result.diagnostics[0]?.detail,
    "`r` holds a borrow of `a` in `main` after `a`'s block ends.",
  );
});

test("ownership: a borrow ends with the block that declares its holder", () => {
  const result = checkWithPrelude(`fn main() -> unit {
  let a: Point = Point.new()
  if true {
    let r = a.borrow()
    print(r)
  }
  let m = a.borrow_mut()
  print(m)
}`);
  assert.deepEqual(codes(result), []);
  assert.equal(result.functions[0]?.borrows, 2);
});

test("ownership: a temporary borrow ends with its statement", () => {
  // A temporary is not held by a binding, so the next statement may mutate the place.
  const sequential = checkWithPrelude(`fn show(r: Ref) -> unit {
  print(r)
}

fn main() -> unit {
  let mut a: Point = Point.new()
  show(a.borrow())
  a = Point.new()
  print(a)
}`);
  assert.deepEqual(codes(sequential), []);

  // Two temporaries in one statement are live at the same time, and conflict.
  const sameStatement = checkWithPrelude(`fn take(x: Ref, y: Ref) -> unit {
  print(x)
  print(y)
}

fn main() -> unit {
  let a: Point = Point.new()
  take(a.borrow(), a.borrow_mut())
}`);
  assert.deepEqual(codes(sameStatement), ["E6002"]);
  assert.equal(
    sameStatement.diagnostics[0]?.detail,
    "`a` is borrowed mutably in `main` while a temporary borrow of it is live.",
  );
});

test("ownership: two shared borrows, and reading under a shared borrow, are allowed", () => {
  const result = checkWithPrelude(`fn main() -> unit {
  let a: Point = Point.new()
  let r = a.borrow()
  let s = a.borrow()
  print(r)
  print(s)
  print(a)
}`);
  assert.deepEqual(codes(result), []);
  assert.equal(result.functions[0]?.borrows, 2);
});

test("ownership: the borrow operations", () => {
  assert.deepEqual({ ...BORROW_OPERATIONS }, { borrow: "shared", borrow_mut: "mutable" });

  // The free-call form of each operation.
  const free = checkWithPrelude(`fn main() -> unit {
  let a: Point = Point.new()
  let r = borrow(a)
  let m = borrow_mut(a)
  print(r)
  print(m)
}`);
  assert.deepEqual(codes(free), ["E6002"]);
  assert.equal(
    free.diagnostics[0]?.detail,
    "`a` is borrowed mutably in `main` while `r` holds a shared borrow of it.",
  );

  // A function of the file that happens to be called `borrow` is an ordinary call, not the
  // operation: it reads `a` and takes no borrow.
  const userFunction = checkWithPrelude(`fn borrow(x: Point) -> Ref {
  return x.borrow()
}

fn main() -> unit {
  let a: Point = Point.new()
  let r = borrow(a)
  print(r)
  print(a)
}`);
  assert.deepEqual(codes(userFunction), []);
  assert.equal(userFunction.functions[0]?.borrows, 0, "the user function's own borrow is its own");

  // A member call on something that is not a place is not a borrow either.
  const notAPlace = checkWithPrelude(`fn main() -> unit {
  let a: Point = Point.new()
  let r = Point.borrow()
  print(a)
  print(r)
}`);
  assert.deepEqual(codes(notAPlace), []);
});

test("ownership: copy types are never moved, and an unannotated place is untracked", () => {
  assert.deepEqual([...COPY_TYPES], ["int", "float", "bool", "bytes", "unit"]);

  const copy = check(`fn main() -> unit {
  let a: int = 1
  let b: int = a
  print(a)
  print(b)
}`);
  assert.deepEqual(codes(copy), []);
  assert.equal(copy.functions[0]?.moves, 0);

  // With no annotation the pass cannot tell a copy from a move, so it records none.
  const inferred = checkWithPrelude(`fn main() -> unit {
  let a = Point.new()
  let b = a
  print(a)
  print(b)
}`);
  assert.deepEqual(codes(inferred), []);
  assert.equal(inferred.functions[0]?.moves, 0);

  // An owned type annotation makes the place a place: `string` is owned, not a copy primitive.
  const owned = check(`fn main() -> unit {
  let a: string = "x"
  let b: string = a
  print(a)
  print(b)
}`);
  assert.deepEqual(codes(owned), ["E6003"]);
});

test("ownership: a move hands the value to the new owner", () => {
  const result = checkWithPrelude(`fn main() -> unit {
  let a: Point = Point.new()
  let b: Point = a
  let c: Point = b
  print(c)
}`);
  assert.deepEqual(codes(result), []);
  assert.equal(result.functions[0]?.moves, 2);

  // Ownership propagates through a move into a place with no annotation.
  const propagated = checkWithPrelude(`fn main() -> unit {
  let a: Point = Point.new()
  let b = a
  let c: Point = b
  print(b)
}`);
  assert.deepEqual(codes(propagated), ["E6003"]);
  assert.equal(propagated.diagnostics[0]?.detail, "`b` is used in `main` after it was moved into `c`.");
});

test("ownership: a move out by return", () => {
  const result = checkWithPrelude(`fn take() -> Point {
  let a: Point = Point.new()
  let b: Point = a
  return a
}`);
  assert.deepEqual(codes(result), ["E6004"]);
  assert.equal(
    result.diagnostics[0]?.detail,
    "`a` is moved in `take` after it was moved into `b`.",
  );

  const once = checkWithPrelude(`fn take() -> Point {
  let a: Point = Point.new()
  return a
}`);
  assert.deepEqual(codes(once), []);
});

test("ownership: shadowing is a new place", () => {
  const result = checkWithPrelude(`fn main() -> unit {
  let a: Point = Point.new()
  let b: Point = a
  if true {
    let a: Point = Point.new()
    print(a)
  }
  print(b)
}`);
  assert.deepEqual(codes(result), []);
});

test("ownership: a move on one branch is a move after the branch", () => {
  const result = checkWithPrelude(`fn main(c: bool) -> unit {
  let a: Point = Point.new()
  if c {
    let b: Point = a
    print(b)
  }
  print(a)
}`);
  assert.deepEqual(codes(result), ["E6003"]);

  // The same, for the value of an `if` expression.
  const asValue = checkWithPrelude(`fn main(c: bool) -> unit {
  let a: Point = Point.new()
  let x: Point = if c {
    a
  } else {
    Point.new()
  }
  print(x)
}`);
  assert.deepEqual(codes(asValue), []);
});

test("ownership: a move inside a loop is reported at the use on the next iteration", () => {
  const result = checkWithPrelude(`fn main(c: bool) -> unit {
  let a: Point = Point.new()
  while c {
    let b: Point = a
    print(b)
  }
}`);
  // The second pass over the body sees `a` already moved.
  assert.deepEqual(codes(result), ["E6004"]);
  assert.equal(
    result.diagnostics[0]?.detail,
    "`a` is moved in `main` after it was moved into `b`.",
  );
});

test("ownership: a lambda body is checked as its own function", () => {
  const result = checkWithPrelude(`fn main() -> unit {
  let f = fn (p: Point) {
    let q: Point = p
    print(p)
  }
  print(f)
}`);
  assert.deepEqual(codes(result), ["E6003"]);
  assert.equal(result.diagnostics[0]?.detail, "`p` is used in `main` after it was moved into `q`.");
});

test("ownership: a method and a task are checked, and named for their type", () => {
  const result = checkWithPrelude(`impl Point {
  fn bump(self: Point) -> unit {
    let a: Point = Point.new()
    let b: Point = a
    print(a)
  }
}

agent Counter {
  task run() -> unit {
    let a: Point = Point.new()
    let b: Point = a
    print(a)
  }
}`);
  assert.deepEqual(
    result.diagnostics.map((d) => d.detail),
    [
      "`a` is used in `Point.bump` after it was moved into `b`.",
      "`a` is used in `Counter.run` after it was moved into `b`.",
    ],
  );
  assert.deepEqual(
    result.functions.map((f) => f.name),
    ["Point.bump", "Counter.run"],
  );
});

/* -------------------------------------------------------------- 5. determinism */

test("ownership: the pass is a pure function of its input", () => {
  const source = fixture("fail-two-mutable-borrows.setu");
  const first = check(source);
  const second = check(source);
  assert.deepEqual(second.diagnostics, first.diagnostics);
  assert.deepEqual(second.functions, first.functions);

  // The AST is not modified: the pass over a lowered AST leaves the tree equal to a fresh one.
  const build = (): SourceFile => {
    const lexed = lex(source);
    const parsed = parse(lexed.tokens);
    return lower(parsed.tree).ast;
  };
  const ast = build();
  const before = JSON.stringify(ast);
  const result = checkOwnership(ast);
  assert.equal(JSON.stringify(ast), before);
  assert.deepEqual(result.diagnostics, first.diagnostics);
  assert.equal(result.ast, ast);

  // The resolution is not modified either: passing one in gives the same diagnostics.
  const resolution = resolveNames(ast);
  const resolved = checkOwnership(ast, { resolution });
  assert.deepEqual(resolved.diagnostics, first.diagnostics);
});

test("ownership: the diagnostics are in a stable order", () => {
  const result = checkWithPrelude(`fn main() -> unit {
  let a: Point = Point.new()
  let b: Point = a
  print(a)
  let c: Point = a
  print(c)
}`);
  assert.deepEqual(codes(result), ["E6003", "E6004"]);
  const sorted = [...result.diagnostics].sort(compareOwnershipDiagnostics);
  assert.deepEqual(sorted, result.diagnostics);

  const a: OwnershipDiagnostic = ownershipDiagnostic("E6003", { start: 1, end: 2 }, "one");
  const b: OwnershipDiagnostic = ownershipDiagnostic("E6004", { start: 1, end: 2 }, "two");
  assert.ok(compareOwnershipDiagnostics(a, b) < 0, "the code breaks a span tie");
});
