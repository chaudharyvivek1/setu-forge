# implement — round 018

Lane: implement (`ops/lanes/implement.md`). Branch: `ai/phase-4-5` (one shared branch, no branch
per package). Scope: phases 4-5.

`python3 tools/ledger.py next --status briefed,in-progress --limit 2` (on `ai/phase-4-5`, after
`git fetch origin && git pull`) returned WP-4.5.2 (borrow rules, branch 4.5, risk high) and
WP-4.5.3 (pass to a kernel, branch 4.5, risk high). A high-risk package takes the run alone, so
WP-4.5.2 is this run's one package; WP-4.5.3 is left for the next run.

Note: origin/ai/phase-4-5 was rewritten several times while this run was in flight (round 018
merged WP-4.1.2, WP-4.1.3, WP-4.1.4 and WP-4.2.3). The run's commit was cherry-picked onto the
newest tip (`b0d23dba`) before the push, and the gate was re-run on that base.

## WP-4.5.2 — Borrow rules

- status: `briefed` -> `in-progress` -> `implemented` (cycle 18)
- commit: `784adcfd` on `ai/phase-4-5` (code, test, CHANGELOG); the ledger and this report in
  the `chore(ledger)` commit that follows it
- files: `src/ownership/check.ts` (edit, +52 lines), `tests/ownership/view-borrow.test.ts` (new,
  2 tests, 4 acceptance cases), `CHANGELOG.md` (one line)
- test: `tests/ownership/view-borrow.test.ts` — "borrow rules: an escaping view reports" (the
  acceptance test, the four cases) and "borrow rules: a view is a shared borrow of its parent"
- failing-first evidence: `node --test dist/tests/ownership/view-borrow.test.js` before the
  change — `# tests 2 / # pass 0 / # fail 2` (`expected [] to deep-equal ['E6001']` on the
  escaping cases). After: `# tests 2 / # pass 2 / # fail 0`; full suite 2444 tests, 2438 pass,
  0 fail, 6 skipped.
- what it is: a `bufferView(parent, offset, length)` call (WP-4.5.1, `src/stdlib/memory/view.ts`)
  — and its `buffer_view` spelling, and a qualified `std.memory.bufferView(...)` — is read as a
  **shared borrow of its parent place** (`VIEW_OPERATIONS`, exported beside `BORROW_OPERATIONS`).
  The view then goes through the pass's existing borrow rules with no new code and no new
  wording: a view returned from the function that owns the parent, a view bound outside the
  owner's block, and a view taken of a temporary are E6001; a mutation of a viewed parent is
  E6002, a move of it is E6005; a view of a parameter may be returned, as a borrow of a
  parameter may. A callee name that resolves to a declaration of the file is a user function,
  not the constructor (same guard as `borrow`).
- the four cases ("Cases 4"), as written in the test:
  1. a view read inside its owner's block is accepted — clean, 1 borrow counted;
  2. a view returned from the function that owns the parent reports E6001 — through a binding
     (`return v`) and directly (`return bufferView(a, 0, 8)`);
  3. a view bound outside the owner's block reports E6001 — `v = bufferView(a, 0, 8)` inside
     the `if` block, `v` declared outside it;
  4. a view used after the owner is dropped reports E6001 — the owner's block has ended and the
     view is read after it, and the parent is a temporary (`bufferView(Buffer.new(), 0, 8)`)
     dropped at the end of the statement that made the view.
- answers to the brief's open questions: the surface is the call `bufferView(parent, offset,
  length)` (the name WP-4.5.1 exported; `buffer_view` also recognised), read by name — the
  checker has no signature table, exactly as it reads `borrow`/`borrow_mut` by name; a view of a
  parameter may escape, as a borrow of a parameter may; E6001 keeps its existing record and
  wording (the only new detail text is for a view of a temporary: "the view in `<fn>` is taken of
  a temporary, which is dropped at the end of the statement."); no diagnostic code was added.
- out of scope, untouched: `src/stdlib/memory/view.ts` (WP-4.5.1), the escape cases of WP-4.5.3
  and WP-4.5.4, the arena, the mapping, the tensor view, the concurrency checks, `docs/setu-plan/**`.

## Gate

`bash tools/verify.sh` -> exit 0, **VERIFY PASSED**, 2444 tests, 2438 pass, 0 fail (6 skipped),
every check ok, byte-identical rebuild, on `ai/phase-4-5` at `784adcfd` (base `b0d23dba`).

## Handoff payload

- files changed: `src/ownership/check.ts`, `tests/ownership/view-borrow.test.ts`, `CHANGELOG.md`,
  `ops/ledger.json`, `ops/runs/round-018/implement.md`
- test evidence: before — 0/2 in `tests/ownership/view-borrow.test.ts`; after — 2/2, full suite
  2438/2444, 0 fail, gate exit 0
- next briefed package: WP-4.5.3 (pass to a kernel, branch 4.5, risk high — one package per run),
  then WP-4.5.4
- open question: none blocking.
