# implement — round 036

Lane: implement (`ops/lanes/implement.md`). Branch: `ai/phase-4-5` (one shared branch, no branch
per package). Scope: phases 4-5.

`python3 tools/ledger.py next --status briefed,in-progress --limit 2` returned WP-5.4.1
(Atomic type) and WP-5.4.2 (Ordering annotations). WP-5.4.1 is medium risk (5.4 is not in the
high-risk tier 4.4, 4.5, 5.1, 5.2, 5.3), so a second package was allowed; one package was
taken this run and WP-5.4.2 is left for the next one.

## WP-5.4.1 — Atomic type (stdlib-sync)

- status: `briefed` -> `in-progress` -> `implemented` (cycle 36)
- commit: `bedaf8ed` on `ai/phase-4-5` (`feat(stdlib-sync): atomic type with load, store and
  fetch_add` + `WP: WP-5.4.1`), rebased onto origin (the round 036 review and round 035 verify
  ledger commits) before the gate was re-run; the ledger and this report follow in a
  `chore(ledger)` commit.
- gate: `bash tools/verify.sh` exit 0 — VERIFY PASSED (node --test 2543 tests, 2535 pass,
  0 fail, 8 skipped; determinism byte-identical rebuild
  fa1281249dd53b909ff8da2e8524e64c78ffce769003ab5772ece729bd9418bd).
- files changed:
  - `src/typecheck/decls.ts` — `["atomic", 1]` added to `STANDARD_TYPE_ARITY` (LANG-013,
    LANG-102), so `atomic[int]` resolves with arity 1 and a signature naming `atomic` with 0 or
    2 type arguments is E4010.
  - `src/typecheck/check.ts` — the atomic member table in `memberType`, next to the Option and
    Result tables: `load()` -> `T`, `store(v)` takes `T` -> `unit`, `fetch_add(n)` takes `T` ->
    `T` (the old value, `02-compiler/ir/atomic_rmw.md`); any other method falls through to the
    existing E4019. Plus `atomicElement()` and one line in `checkLet`: an initialiser unifies
    with the element type, so `let counter: atomic[int] = 0` (atomic.md Syntax) is clean and
    `let c: atomic[int] = "x"` is E4001. An `atomic[int]` value is not an `int` (E4004), and
    `c.store("x")` / `c.fetch_add("x")` are E4004.
  - `src/frontend/name-resolution.ts` — `"atomic"` added to `PRELUDE_ITEMS` (last, so the
    symbol ids above it do not move). Scope growth, see below.
  - `tests/typecheck/atomic-type.test.ts` (new) — the acceptance test, one case: "atomic type:
    the counter test is exact" (the atomic.md example checks clean; load/store/fetch_add types;
    E4001 for a string binding of load() and a string initialiser; E4004 for a string argument
    and for passing the atomic where an int is expected; E4010 for arity 0 and 2; E4019 for an
    unknown method; `atomic[bool]` with a bool store/load).
  - `tests/fixtures/name-resolution/*.symbols` (8 files) — regenerated with
    `UPDATE_NAME_SNAPSHOTS=1 npm test`: the new prelude symbol shifts the module symbol ids by
    one. Mechanical, no other change.
  - `CHANGELOG.md` — one line under Unreleased.
- failing test first: the test file was written and run before the change —
  `node --test dist/tests/typecheck/atomic-type.test.js` failed with
  `['E3008', 'E4001', 'E4019', 'E4019', 'E4019']` (unknown type `atomic`); after the change it
  passes (1 of 1).
- reading recorded (brief §7, open questions):
  - `atomic` is a standard generic type in `STANDARD_TYPE_ARITY` and a prelude type name (like
    `list` and `map`), not a std.sync module type: the Syntax line uses it with no import.
  - generic over its element `T` (like `queue[T]`), so `atomic[bool]` works and the element is
    the method's type; the plan's "int, bool and pointer-sized values" is not narrowed to int.
  - methods: `load()` -> value, `store(v)` -> unit, `fetch_add(n)` -> the old value (int); no
    `memory_order` argument (WP-5.4.2) and no Result/LockError (an atomic is infallible).
  - type-level only: no lowering, no backend emit (WP-5.4.3), no runtime shim. The SIR opcode
    `atomic_rmw` is untouched.
  - the witness is `analyzeSource` (the typechecker), the only green path needed here.
- scope growth (brief §3 named `src/typecheck/decls.ts`, `check.ts`, `types.ts`,
  `tests/typecheck/atomic-type.test.ts`, `CHANGELOG.md`):
  - `src/frontend/name-resolution.ts` — `atomic[int]` was E3008 "the type `atomic` is not in
    scope" from PASS-006 before the typechecker ever saw it, so the type name had to be added
    to `PRELUDE_ITEMS`. `set`, `queue` and `deque` have the same gap in that list today (they
    are in `STANDARD_TYPE_ARITY` only); not fixed here, noted for a later package.
  - the 8 `.symbols` snapshots — the direct consequence of that prelude symbol.
  - `src/types/types.ts` was not changed: `atomic[T]` is a named type with one argument.
- docs: no docs page outside `docs/setu-plan` documents the standard generic type table, and
  the brief forbids editing `docs/setu-plan/**`, so the only documentation change is the
  CHANGELOG line; the plan acceptance line "the docs page is updated" is covered by the
  CHANGELOG here and by WP-5.4.4 (the memory-model page) for the rest.

## Notes for the next lane

- WP-5.4.2 (Ordering annotations) is the next `briefed` package; WP-5.4.3 - WP-5.5.4 remain
  `briefed`. WP-5.2.1 and WP-5.2.4 are in needs-fix from round 036 review.
- Verify lane: the atomic type is type-level only — `setuc run` of `counter.fetch_add(1)` has
  no JS emit yet (WP-5.4.3); do not expect a run on the JS backend for this package.
- The `tools/__pycache__/ledger.cpython-312.pyc` file is tracked and changes whenever
  `tools/ledger.py` runs; it was reverted in this run and is not part of the diff.
