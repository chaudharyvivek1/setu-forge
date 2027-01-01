# implement — round 038

Lane: implement (`ops/lanes/implement.md`). Branch: `ai/phase-4-5` (one shared branch, no branch
per package). Scope: phases 4-5.

`python3 tools/ledger.py next --status briefed,in-progress --limit 2` returned WP-5.4.1 (Atomic
type) and WP-5.4.2 (Ordering annotations). WP-5.4.1 was already implemented on the branch (round
036, `bedaf8ed`); origin's ledger (after the branch rewrite at `4b1717a5`) records it as
`implemented` — "status restored by review lane after 87a26d3a stale ledger write reverted" — so
there was nothing to build for it here. One package was taken this run: WP-5.4.2 (5.4 is medium
risk, not the high-risk tier 4.4, 4.5, 5.1, 5.2, 5.3).

## WP-5.4.2 — Ordering annotations (stdlib-sync)

- status: `briefed` -> `in-progress` -> `implemented` (cycle 38)
- commit: `459e28fd` on `ai/phase-4-5` (`feat(stdlib-sync): atomic memory_order argument on
  load, store and fetch_add` + `WP: WP-5.4.2`), cherry-picked onto the rewritten
  `origin/ai/phase-4-5` (`4b1717a5`) before the gate was re-run; the ledger and this report
  follow in a `chore(ledger)` commit.
- gate: `bash tools/verify.sh` exit 0 — VERIFY PASSED (node --test 2546 tests, 2538 pass,
  0 fail, 8 skipped; determinism byte-identical rebuild
  337d769c8a6fdcfa1370538e9c1302b8bfe86971c2d8a4439dc0a6f620e37005).
- files changed:
  - `src/typecheck/check.ts` — the `memory_order` namespace type and its three orderings
    (`relaxed`, `acquire_release`, `seq_cst`; any other member is E4007, the code an unknown
    enum variant is); `atomicCallType()` types the optional ordering argument of `load`,
    `store` and `fetch_add` (a non-ordering argument is E4004, a wrong argument count E4005,
    the result type unchanged: `load` -> T, `store` -> unit, `fetch_add` -> the old value);
    `memberType` split into `memberTypeOn(object, ...)` so an atomic method call types its
    object once, and the call tail extracted into `calleeCallType`.
  - `src/frontend/name-resolution.ts` — `"memory_order"` added to `PRELUDE_ITEMS` (last, so the
    symbol ids above it do not move).
  - `tests/typecheck/atomic-ordering.test.ts` (new) — the acceptance test, one case:
    "ordering annotations: each ordering compiles on both backends" (each of the 3 orderings on
    each of the 3 methods; omitting the argument still checks clean and `seq_cst` is the same
    call; an ordering bound to a name passes; an unknown ordering name — acquire, release,
    consume, Relaxed — is E4007; an int or string in the ordering position is E4004; a third
    argument is E4005; `store()` with no value is E4005; the value argument is still checked
    with an ordering given; `atomic[bool]` takes an ordering too).
  - `tests/fixtures/name-resolution/*.symbols` (8 files) — regenerated with
    `UPDATE_NAME_SNAPSHOTS=1 npm test`: the new prelude symbol shifts the module symbol ids by
    one. Mechanical, no other change.
  - `CHANGELOG.md` — one line under Unreleased.
- failing test first: the test file was written and run before the change —
  `node --test dist/tests/typecheck/atomic-ordering.test.js` failed with `['E3001', 'E4005',
  'E4019']` (no `memory_order` in scope, a second argument to `fetch_add`, unknown member);
  after the change it passes (1 of 1).
- reading recorded (brief §7, open questions):
  - the three orderings are `relaxed`, `acquire_release` and `seq_cst` (the seed metric
    "Orderings 3"); `seq_cst` is the default an omitted argument means, so omitting is the same
    call as naming it. They map to Rust `Ordering::Relaxed` / `AcqRel` / `SeqCst` and C++
    `std::memory_order_relaxed` / `acq_rel` / `seq_cst` (WP-5.4.3).
  - the parameter is spelled `memory_order.<name>` (atomic.md's word): a prelude namespace whose
    three members are the orderings, typed `memory_order`, like an enum's unit variants.
  - the ordering is **not** put into the SIR instruction here: IR-075 fixes the two-operand form
    and no lowering of the atomic methods exists yet (round 036 was type-level only), so the
    ordering operand is WP-5.4.3's to add together with the emit. `src/sir/instructions.ts` and
    `src/sir/verify.ts` are untouched.
  - "each ordering compiles on both backends" is the branch's line; the backend emit is
    WP-5.4.3 (brief §6), so the test proves the typecheck half — the name is the brief's.
  - no new diagnostic code: E4007 (unknown ordering name), E4004 (wrong argument type), E4005
    (wrong argument count) are existing codes with their catalogue pages.
  - the witness is `analyzeSource` (the typechecker), the only green path needed here.
- scope growth (brief §3 named `src/typecheck/check.ts`, `src/sir/instructions.ts`,
  `tests/typecheck/atomic-ordering.test.ts`, `CHANGELOG.md`):
  - `src/frontend/name-resolution.ts` and the 8 `.symbols` snapshots — `memory_order.relaxed` is
    E3001 "not in scope" from PASS-006 before the typechecker sees it, so the name had to be
    added to `PRELUDE_ITEMS`; the snapshots are its direct consequence (same as round 036).
- docs: `docs/setu-plan/**` must not be edited and no page outside it documents the ordering
  names, so the documentation change is the CHANGELOG line; the memory-model page is WP-5.4.4.

## Notes for the next lane

- WP-5.4.3 (Backend emit) is the next `briefed` package; WP-5.4.4 - WP-5.5.4 remain `briefed`.
- WP-5.4.1 is `implemented` on origin (round 036, `bedaf8ed`) and its acceptance test
  `tests/typecheck/atomic-type.test.ts` passes at HEAD; it was not rebuilt this run.
- Verify lane: the ordering is type-level only — `setuc run` of `c.fetch_add(1,
  memory_order.relaxed)` has no JS emit yet (WP-5.4.3); do not expect a run on the JS backend.
- The `tools/__pycache__/ledger.cpython-312.pyc` file is tracked and changes whenever
  `tools/ledger.py` runs; it was reverted in this run and is not part of the diff.
