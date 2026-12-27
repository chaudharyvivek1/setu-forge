# Audit B-02 — a function that can fall off its end is rejected

**When:** 2026-12-27. **Gate:** 2,357 tests (2,351 pass, 6 skipped), VERIFY PASSED.

`fn f(x: int) -> int { if x > 0 { return x } }` passed `setuc check` with 0 diagnostics and
printed `undefined` on every target: the function declares `-> int`, and the path that takes the
false branch of the `if` reaches the end of the body with no value to return.

- `src/typecheck/check.ts`: `checkReturnsOnEveryPath` runs after the body is checked. When the
  body has no tail expression and the declared return type is neither `unit` nor `never`, every
  reachable path of the body must end in a `return` or in a statement that cannot complete:
  `throw`, an expression of type `never` (`panic`), a `while true` whose body holds no `break`
  that leaves it, a `try` whose every clause returns, an `if`/`else` whose every branch returns.
  A `for` loop, an `if` with no `else`, a `break`, a `guard` and a `defer` all fall through.
  A block's value is discarded outside a value position, so `if x > 0 { 1 } else { 2 }` as a
  statement falls through — that program printed `undefined` too.
- **Code used: E4003** ("Type mismatch in return"). A body that falls off its end yields `unit`
  where the signature promises a value, which is the mismatch the pass already reports for a
  `return` carrying the wrong type. The plan has no "missing return" record and no record was
  added or changed: `docs/setu-plan/**` is untouched and the diagnostic catalogues stay in sync.
  The diagnostic is reported at the body's closing brace, with the detail
  "Found `unit`, expected `int`: the body can reach its end without returning a value."
- `CheckOptions.recoveryTree` (new, default `false`): `runFrontEnd` and `typeCheckSource` set it
  when the lexer, the parser or the lowering reported an error, and the flow check is skipped.
  An unclosed block is the parser's E2004, not a missing `return`, and a recovery tree would
  otherwise report both (this is what kept `tests/fixtures/build/broken.setu`,
  `tests/fixtures/lsp/syntax-error.setu` and `tests/fixtures/lsp/code-actions/unclosed-block.setu`
  reporting their own single diagnostic).
- Covered members: a plain function, an impl method, an agent's `fn` member, a `task`, an `async`
  function and a function with an `effect[...]` clause.
- new `tests/typecheck/missing-return.test.ts` (16 tests): the repro rejected, `if`/`else` both
  returning, `else if` chains, a `match` in tail position (a match arm cannot hold a `return` —
  the parser rejects it as E2001 — so a match returns by being the body's value; a match used as
  a statement is rejected), a tail expression, `while true` with and without `break` (including
  nested and labelled breaks), `-> unit`, `throw`/`panic` paths, a `return` in a nested block,
  `try`/`catch`, `for` loops, `guard`, `defer`, impl/agent/task/async/effect members, the
  diagnostic record and span, purity, and the recovery-tree case.

Fixtures changed (both are `if n { 1 } else { 0 }` bodies whose `if` is a statement, so the
function fell off its end; the fixture is about E4013, so its `main` now declares `-> unit`,
which is what that function returns):

- `tests/fixtures/typecheck/fail-condition.setu` — `fn main() -> int` → `fn main() -> unit`.
- `tests/fixtures/corpus/errors/e4013-condition-not-bool.setu` — the same line. Declaring the
  return type `unit` rather than adding a `return` keeps the structured-diagnostics measurement
  of `docs/benchmark/token-benchmark-v2.md` at its measured values (400 diagnostics, 31563 →
  60366 tokens), because the fixture's source line, which the text render prints, is unchanged.

Repro now: `setuc check` → `error[E4003]` at the body's closing brace, exit 1.

Noted, not changed: `setuc run` still executes a program that has an analysis error (the CLI's
documented rule — only an emission error blocks `build` and `run`), so the repro now prints the
E4003 diagnostic on stderr and still runs. `-> never` is not spellable as a return type (E3008,
"Type is not in scope"), so the `never` guard in the check is defensive.
