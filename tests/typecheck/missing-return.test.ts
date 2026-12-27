/** Audit finding B-02 — a function whose body can fall off the end is rejected.
 *
 * The bug (audit/priority-backlog.md, B-02: "a function with a missing `return` prints `undefined`
 * on all three targets"):
 *
 *     fn f(x: int) -> int {
 *       if x > 0 {
 *         return x
 *       }
 *     }
 *     print(f(0))
 *
 * passed `setuc check` with 0 diagnostics and then printed `undefined` on every target: the
 * function declares `-> int`, and the path that takes the false branch of the `if` reaches the end
 * of the body with no value to return. The expression check typed the body's `return` statements
 * (E4003) but never asked whether a path could reach the end of the body at all.
 *
 * The check now answers that question, in `src/typecheck/check.ts` (`checkReturnsOnEveryPath`):
 * for a function whose declared return type is neither `unit` nor `never`, and whose body has no
 * tail expression to be its value, every reachable path of the body must end in a `return`, or in
 * a statement that cannot complete — `throw`, a `panic`, a loop with no exit. A body that can
 * fall off its end yields `unit` where the signature promises a value, which is the mismatch the
 * pass already reports as E4003 ("Type mismatch in return", docs/setu-plan/02-compiler/
 * diagnostics/E4003.md); no new code is invented.
 *
 * Sections:
 *   1. "typecheck: a function that can fall off its end is rejected" — the acceptance case: the
 *      program above reports E4003 and nothing else, the version with the missing branch is
 *      clean and runs on the JavaScript target;
 *   2. what ends a path: both branches of an `if`/`else` returning, a `match` in tail position, a
 *      tail expression, `while true` with no `break`, a `throw` or a `panic`, a `return` inside a
 *      nested block, a `try` whose every clause returns;
 *   3. what does not: an `if` with no `else`, a `for` loop (it may run zero times), `while true`
 *      with a `break`, a `match` used as a statement, a block whose value is discarded;
 *   4. `-> unit` is never an error, and neither is a body that is only a tail expression;
 *   5. the members a function can be written as: an impl method, an agent's `fn` and `task`, an
 *      `async` function and a function with an effect clause;
 *   6. the diagnostic: E4003's record verbatim, reported at the body's closing brace, with the
 *      detail naming what was found and what was declared; the pass is pure;
 *   7. a file the parser already rejected (an unclosed block, E2004) does not also get a missing
 *      return: the tree is a recovery tree, and the check is skipped (`CheckOptions.recoveryTree`).
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { emitSource } from "../../src/cli.js";
import { typeCheckSource, type SourceCheckResult } from "../../src/typecheck/check.js";
import { DIAGNOSTIC_RECORDS, recordOf } from "../../src/typecheck/diagnostics.js";

/** The code a body that falls off its end reports: the pass's existing return-type record. */
const CODE = "E4003";

/** The program the audit recorded: `if x > 0 { return x }` with no path for `x <= 0`. */
const ACCEPTANCE_SOURCE = [
  "fn f(x: int) -> int {",
  "  if x > 0 {",
  "    return x",
  "  }",
  "}",
  "print(f(0))",
  "",
].join("\n");

/** The same function with the branch that was missing: clean, and it runs. */
const FIXED_SOURCE = [
  "fn f(x: int) -> int {",
  "  if x > 0 {",
  "    return x",
  "  } else {",
  "    return 0",
  "  }",
  "}",
  "print(f(0))",
  "print(f(5))",
  "",
].join("\n");

/** A fresh temporary directory for the emitted modules of this test file. */
const TEMP = mkdtempSync(join(tmpdir(), "setu-missing-return-"));

function checkSource(source: string): SourceCheckResult {
  return typeCheckSource(source);
}

/** Every diagnostic code a result reports, the front end's and the checker's, in order. */
function codes(result: SourceCheckResult): string[] {
  return [...result.frontendDiagnostics, ...result.diagnostics].map((diagnostic) => diagnostic.code);
}

/** Compile one source text to JavaScript through the pipeline the CLI drives, run it under node
 *  and return what it printed. */
function runJs(name: string, source: string): string {
  const emitted = emitSource(source, "js");
  assert.deepEqual(
    emitted.diagnostics.map((diagnostic) => diagnostic.code),
    [],
    `${name} must compile to JavaScript with no diagnostic`,
  );
  const file = join(TEMP, `${name}.mjs`);
  writeFileSync(file, emitted.code, "utf8");
  return execFileSync(process.execPath, [file], { encoding: "utf8" }).trimEnd();
}

/** A source text from lines, each already indented. */
function lines(...body: string[]): string {
  return [...body, ""].join("\n");
}

// ---- 1. the acceptance case --------------------------------------------------------------------

test("typecheck: a function that can fall off its end is rejected", () => {
  // B-02: `setuc check` used to call this clean and the program printed `undefined`.
  const rejected = checkSource(ACCEPTANCE_SOURCE);
  assert.deepEqual(rejected.frontendDiagnostics, [], "the program lexes, parses and resolves clean");
  assert.deepEqual(codes(rejected), [CODE], "the body that falls off its end reports E4003");
  const diagnostic = rejected.diagnostics[0];
  assert.notEqual(diagnostic, undefined);
  assert.equal(diagnostic?.title, "Type mismatch in return");

  // With the branch that was missing the function returns on every path: clean, and it runs.
  const accepted = checkSource(FIXED_SOURCE);
  assert.deepEqual(codes(accepted), [], "a `return` on both branches is clean");
  assert.equal(runJs("acceptance-fixed", FIXED_SOURCE), "0\n5", "the clean program returns its value");
});

test("typecheck: a function with an empty body is rejected too", () => {
  // The degenerate case of the same finding: `-> int` and nothing in the body at all.
  assert.deepEqual(codes(checkSource(lines("fn f() -> int {", "}"))), [CODE]);
});

// ---- 2. what ends a path -----------------------------------------------------------------------

test("typecheck: an if/else that returns on both branches is clean", () => {
  assert.deepEqual(
    codes(
      checkSource(
        lines(
          "fn f(x: int) -> int {",
          "  if x > 0 {",
          "    return 1",
          "  } else {",
          "    return 2",
          "  }",
          "}",
        ),
      ),
    ),
    [],
    "both branches return",
  );

  // `else if` is an `else` whose statement is another `if`: the chain ends in an `else` that
  // returns, so every path returns.
  assert.deepEqual(
    codes(
      checkSource(
        lines(
          "fn f(x: int) -> int {",
          "  if x > 0 {",
          "    return 1",
          "  } else if x < 0 {",
          "    return 2",
          "  } else {",
          "    return 3",
          "  }",
          "}",
        ),
      ),
    ),
    [],
    "an if/else-if/else chain that returns on every branch is clean",
  );

  // Without the final `else`, the chain can fall off its end.
  assert.deepEqual(
    codes(
      checkSource(
        lines(
          "fn f(x: int) -> int {",
          "  if x > 0 {",
          "    return 1",
          "  } else if x < 0 {",
          "    return 2",
          "  }",
          "}",
        ),
      ),
    ),
    [CODE],
    "an if/else-if with no final else can fall off its end",
  );
});

test("typecheck: a match whose every arm has a value is clean", () => {
  // Setu's `match` arm holds an expression, not a statement: `0 => return 1` is a parse error
  // (E2001, "Found 'return' where an expression was expected"). A `match` returns by being the
  // body's value, and every arm must have one — that is what the exhaustiveness check asks.
  const tail = checkSource(
    lines("fn f(n: int) -> int {", "  match n {", "    0 => 10", "    _ => 20", "  }", "}"),
  );
  assert.deepEqual(codes(tail), [], "a match in tail position is the function's value");
  assert.equal(
    runJs("match-tail", lines("fn f(n: int) -> int {", "  match n {", "    0 => 10", "    _ => 20", "  }", "}", "print(f(0))")),
    "10",
    "the match arm's value is what the function returns",
  );

  // Every arm panics: no arm produces a value, and no path reaches the end of the body.
  assert.deepEqual(
    codes(
      checkSource(
        lines("fn f(n: int) -> int {", "  match n {", '    0 => panic("zero")', '    _ => panic("other")', "  }", "}"),
      ),
    ),
    [],
    "a match whose every arm panics cannot complete",
  );

  // The same match as a statement: the arms are evaluated for their effects and the value is
  // discarded, so the body falls off its end.
  assert.deepEqual(
    codes(
      checkSource(
        lines("fn f(n: int) -> int {", "  match n {", "    0 => 10", "    _ => 20", "  };", "}"),
      ),
    ),
    [CODE],
    "a match used as a statement discards its value and falls through",
  );
});

test("typecheck: a tail expression is the function's value", () => {
  assert.deepEqual(codes(checkSource(lines("fn f(x: int) -> int {", "  x * 2", "}"))), [], "the body's value is returned");
  assert.equal(
    runJs("tail-expression", lines("fn f(x: int) -> int {", "  x * 2", "}", "print(f(21))")),
    "42",
    "the tail expression is what the function returns",
  );

  // A `let` after it is not the value: the last expression of the block is.
  assert.deepEqual(
    codes(checkSource(lines("fn f(x: int) -> int {", "  x * 2", "  let y = 1", "}"))),
    [CODE],
    "a binding after the expression leaves the body with no value",
  );
});

test("typecheck: a `while true` loop with no break never falls through", () => {
  // The language decides: `while true` whose body holds no `break` that leaves it cannot finish,
  // so a function whose body is such a loop returns from inside it or not at all.
  assert.deepEqual(
    codes(
      checkSource(
        lines("fn f(x: int) -> int {", "  while true {", "    if x > 0 { return x }", "  }", "}"),
      ),
    ),
    [],
    "`while true` with no break cannot reach the end of the body",
  );

  // A `break` leaves the loop, so the body can fall off its end again.
  assert.deepEqual(
    codes(checkSource(lines("fn f(x: int) -> int {", "  while true {", "    break", "  }", "}"))),
    [CODE],
    "a `break` that leaves the loop lets the body fall through",
  );

  // A `break` inside a nested loop leaves the inner loop, not the outer one.
  assert.deepEqual(
    codes(
      checkSource(
        lines(
          "fn f(xs: list[int]) -> int {",
          "  while true {",
          "    while true {",
          "      break",
          "    }",
          "  }",
          "}",
        ),
      ),
    ),
    [],
    "a break inside a nested loop does not leave the outer `while true`",
  );

  // A labelled break that names the outer loop does leave it.
  assert.deepEqual(
    codes(
      checkSource(
        lines(
          "fn f(xs: list[int]) -> int {",
          "  outer: while true {",
          "    while true {",
          "      break outer",
          "    }",
          "  }",
          "}",
        ),
      ),
    ),
    [CODE],
    "`break outer` leaves the `while true` it names",
  );

  // `while true` is the one condition read as always true: any other condition may be false.
  assert.deepEqual(
    codes(checkSource(lines("fn f(x: int) -> int {", "  while x > 0 {", "    return x", "  }", "}"))),
    [CODE],
    "`while x > 0` may run zero times",
  );
});

test("typecheck: a throw or a panic cannot fall off the end", () => {
  assert.deepEqual(codes(checkSource(lines("fn f() -> int {", '  throw "no"', "}"))), [], "a `throw` leaves the body");
  assert.deepEqual(
    codes(checkSource(lines("fn f() -> int {", '  panic("no")', "}"))),
    [],
    "a `panic` has type `never` and never returns",
  );
  assert.deepEqual(
    codes(
      checkSource(
        lines(
          "fn f(x: int) -> int {",
          "  if x > 0 {",
          "    return x",
          "  } else {",
          '    panic("negative")',
          "  }",
          "}",
        ),
      ),
    ),
    [],
    "one branch returns and the other panics",
  );
  assert.deepEqual(
    codes(
      checkSource(
        lines(
          "fn f(x: int) -> int {",
          "  if x > 0 {",
          "    return x",
          "  } else {",
          '    throw "negative"',
          "  }",
          "}",
        ),
      ),
    ),
    [],
    "one branch returns and the other throws",
  );
  // A `let` whose initialiser is `panic` cannot complete either.
  assert.deepEqual(
    codes(checkSource(lines("fn f() -> int {", '  let x = panic("no")', "}"))),
    [],
    "a binding whose initialiser is `never` does not complete",
  );
});

test("typecheck: a return inside a nested block counts", () => {
  assert.deepEqual(
    codes(checkSource(lines("fn f(x: int) -> int {", "  {", "    return x", "  }", "}"))),
    [],
    "the block statement's `return` leaves the function",
  );
  assert.deepEqual(
    codes(
      checkSource(
        lines(
          "fn f(x: int) -> int {",
          "  if x > 0 {",
          "    {",
          "      return x",
          "    }",
          "  } else {",
          "    return 0",
          "  }",
          "}",
        ),
      ),
    ),
    [],
    "a `return` in a block inside a branch returns from the function",
  );
  // A block that returns in one nested branch and not the other still falls through.
  assert.deepEqual(
    codes(
      checkSource(
        lines("fn f(x: int) -> int {", "  {", "    if x > 0 { return x }", "  }", "}"),
      ),
    ),
    [CODE],
    "the nested block's own `if` can fall through",
  );
});

test("typecheck: a try whose every clause returns is clean", () => {
  assert.deepEqual(
    codes(
      checkSource(
        lines("fn f(x: int) -> int {", "  try {", "    return x", "  } catch {", "    return 0", "  }", "}"),
      ),
    ),
    [],
    "the try body and every catch clause return",
  );
  assert.deepEqual(
    codes(
      checkSource(
        lines("fn f(x: int) -> int {", "  try {", "    return x", "  } catch {", '    print("oops")', "  }", "}"),
      ),
    ),
    [CODE],
    "a catch clause that completes lets the body fall through",
  );
});

// ---- 3. what does not end a path ---------------------------------------------------------------

test("typecheck: an if with no else, a for loop and a discarded block value fall through", () => {
  assert.deepEqual(
    codes(checkSource(lines("fn f(x: int) -> int {", "  if x > 0 {", "    return 1", "  }", "}"))),
    [CODE],
    "an `if` with no `else` can be false and fall through",
  );
  assert.deepEqual(
    codes(checkSource(lines("fn f(xs: list[int]) -> int {", "  for x in xs {", "    return x", "  }", "}"))),
    [CODE],
    "a `for` loop over an empty list runs zero times",
  );
  // A statement-position block discards its value: `{ 1 }` evaluates 1 and goes on.
  assert.deepEqual(
    codes(checkSource(lines("fn f() -> int {", "  { 1 }", "}"))),
    [CODE],
    "a block statement's value is discarded",
  );
  // The same for an `if` used as a statement: its branches' values are discarded, so the program
  // returned `undefined` before this check existed.
  assert.deepEqual(
    codes(checkSource(lines("fn f(x: int) -> int {", "  if x > 0 { 1 } else { 2 }", "}"))),
    [CODE],
    "a statement-position `if` discards its branches' values",
  );
  // `defer` runs at the exit of its block; the statement itself completes.
  assert.deepEqual(
    codes(checkSource(lines("fn f(x: int) -> int {", '  defer print("bye")', "  if x > 0 { return x }", "}"))),
    [CODE],
    "a `defer` does not return a value",
  );
  // `guard ... else { return }` returns only when the condition fails.
  assert.deepEqual(
    codes(checkSource(lines("fn f(x: int) -> int {", "  guard x > 0 else { return 0 }", "}"))),
    [CODE],
    "a `guard` that passes carries on to the end of the body",
  );
});

// ---- 4. `-> unit` ------------------------------------------------------------------------------

test("typecheck: a `-> unit` function never needs a return", () => {
  assert.deepEqual(
    codes(checkSource(lines("fn f(x: int) -> unit {", "  if x > 0 {", "    print(x)", "  }", "}"))),
    [],
    "a `-> unit` body falls off its end by design",
  );
  assert.deepEqual(codes(checkSource(lines("fn f() -> unit {", "}"))), [], "an empty `-> unit` body is fine");
  // A `-> unit` function that also returns a value is still the E4003 type mismatch it always was.
  assert.deepEqual(
    codes(checkSource(lines("fn f() -> unit {", "  1", "}"))),
    [CODE],
    "a `-> unit` function whose tail expression is an int is still a mismatch",
  );
});

// ---- 5. the members a function can be written as ------------------------------------------------

test("typecheck: the check covers impl methods, agent members and tasks", () => {
  assert.deepEqual(
    codes(
      checkSource(
        lines(
          "struct S {",
          "  n: int",
          "}",
          "impl S {",
          "  fn get(self: S) -> int {",
          "    if self.n > 0 { return self.n }",
          "  }",
          "}",
        ),
      ),
    ),
    [CODE],
    "an impl method that can fall off its end is rejected",
  );
  assert.deepEqual(
    codes(
      checkSource(
        lines(
          "struct S {",
          "  n: int",
          "}",
          "impl S {",
          "  fn get(self: S) -> int {",
          "    return self.n",
          "  }",
          "}",
        ),
      ),
    ),
    [],
    "an impl method that returns is clean",
  );
  assert.deepEqual(
    codes(checkSource(lines("agent A {", "  fn step(x: int) -> int {", "    if x > 0 { return x }", "  }", "}"))),
    [CODE],
    "an agent's `fn` member is checked like any other function",
  );
  assert.deepEqual(
    codes(checkSource(lines("agent A {", "  task go(x: int) -> int {", "    if x > 0 { return x }", "  }", "}"))),
    [CODE],
    "a task that can fall off its end is rejected",
  );
  assert.deepEqual(
    codes(checkSource(lines("agent A {", "  task go(x: int) -> int {", "    return x", "  }", "}"))),
    [],
    "a task that returns is clean",
  );
});

test("typecheck: an async function and an effect clause are checked the same way", () => {
  assert.deepEqual(
    codes(checkSource(lines("async fn f(x: int) -> int {", "  if x > 0 { return x }", "}"))),
    [CODE],
    "an async function that can fall off its end is rejected",
  );
  assert.deepEqual(
    codes(checkSource(lines("async fn f(x: int) -> int {", "  return x", "}"))),
    [],
    "an async function that returns is clean",
  );
  assert.deepEqual(
    codes(checkSource(lines("fn f(x: int) -> int effect[io] {", "  if x > 0 { return x }", "}"))),
    [CODE],
    "a function with an effect clause that can fall off its end is rejected",
  );
  assert.deepEqual(
    codes(checkSource(lines("fn f(x: int) -> int effect[io] {", "  return x", "}"))),
    [],
    "a function with an effect clause that returns is clean",
  );
});

// ---- 6. the diagnostic -------------------------------------------------------------------------

test("typecheck: the missing return is E4003's record, at the body's closing brace", () => {
  // Title, cause and fix from docs/setu-plan/02-compiler/diagnostics/E4003.md — the code the
  // check reuses rather than inventing one without a record.
  assert.deepEqual(DIAGNOSTIC_RECORDS.E4003, {
    code: "E4003",
    severity: "error",
    title: "Type mismatch in return",
    cause: "The returned expression does not match the declared return type.",
    fix: "Convert the value, or change the return type.",
  });

  const result = checkSource(ACCEPTANCE_SOURCE);
  const diagnostic = result.diagnostics[0];
  assert.notEqual(diagnostic, undefined);
  if (diagnostic === undefined) return;
  const record = recordOf(diagnostic.code);
  assert.equal(diagnostic.code, record.code);
  assert.equal(diagnostic.severity, record.severity);
  assert.equal(diagnostic.title, record.title);
  assert.equal(diagnostic.cause, record.cause);
  assert.equal(diagnostic.fix, record.fix);
  // The span is the closing brace of the body — the point a path reaches with no value to return.
  assert.equal(ACCEPTANCE_SOURCE.slice(diagnostic.span.start, diagnostic.span.end), "}");
  assert.equal(
    ACCEPTANCE_SOURCE.slice(0, diagnostic.span.start).split("\n").length,
    5,
    "the diagnostic is on the body's closing brace, line 5",
  );
  assert.match(diagnostic.detail, /Found `unit`, expected `int`: the body can reach its end without returning a value\./);
});

test("typecheck: the missing-return check is a pure function of its input", () => {
  const first = checkSource(ACCEPTANCE_SOURCE);
  const second = checkSource(ACCEPTANCE_SOURCE);
  assert.deepEqual(
    second.diagnostics.map((diagnostic) => [diagnostic.code, diagnostic.span.start, diagnostic.span.end, diagnostic.detail]),
    first.diagnostics.map((diagnostic) => [diagnostic.code, diagnostic.span.start, diagnostic.span.end, diagnostic.detail]),
    "the same source gives the same diagnostics",
  );
});

// ---- 7. a recovery tree ------------------------------------------------------------------------

test("typecheck: a file the parser rejected does not also report a missing return", () => {
  // An unclosed block is the parser's E2004. The body the checker gets is a recovery tree, so the
  // flow check is skipped: one mistake, one message.
  const unclosed = checkSource(lines("fn f(n: int) -> int {", "  n + 1"));
  assert.deepEqual(codes(unclosed), ["E2004"], "the unclosed block reports the parser's code alone");

  // A file with no parse error still gets the check, in the same shape.
  assert.deepEqual(codes(checkSource(lines("fn f(n: int) -> int {", "  n + 1", "}"))), [], "the closed version is clean");
});
