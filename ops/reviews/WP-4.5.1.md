# WP-4.5.1 review

- **Package:** WP-4.5.1 — View type (stdlib-memory, phase 4, risk **high**)
- **Branch:** `ai/phase-4-5` @ 0e68cd6b — `src/stdlib/memory/view.ts` (109 lines, new),
  `tests/stdlib/memory/view.test.ts` (158 lines, new), `CHANGELOG.md:10`
- **Reviewed:** 2027-01-01, round 022, review lane — first pass, then a second reviewer pass
  (reviewer sub-agents, high-risk tier, ROADMAP-PHASE-4-5.md:15
  `4.5 buffer views and lifetimes = high`)

## Verdict

**BLOCK** — 1 blocker.

## Findings

- [blocker] `src/stdlib/memory/view.ts:104–106` — `bytes()` returns
  `parent.subarray(offset, offset + length)`, a live, fully writable `Uint8Array` over the
  owner's storage, so the view *does* hand out a write path. Verified at head: after
  `const v = bufferView(p, 4, 8)`, `v.bytes()[0] = 0xff` sets `p[4]` to 255 and `v.byteAt(0)`
  then returns 255. The brief's acceptance line is "the view is read-only (no write path)"
  (brief §4) and the module's own header at `view.ts:27–29` says "There is no write path: …
  it hands out no way to write", while `:33–36` concedes the subarray is the parent's own
  storage — the two sentences contradict each other, and `Object.freeze` at `:108` freezes the
  wrapper, not the bytes. On a high-risk memory-safety package whose seed mission is "no copy
  and no unsafe code" and whose quoted spec line is "mutation is exclusive", a caller holding
  only the view can mutate the owner's buffer. Fix (no copy is lost): type the return
  `bytes(): Readonly<Uint8Array>` in the `BufferView` interface at `view.ts:73` and correct
  the header to state the residual aliasing honestly (a caller who reaches `.buffer` can still
  write; forbidding that is the borrow checker's job), or return a read-only view type.
- [blocker] `tests/stdlib/memory/view.test.ts:83–103` — the test named "the view is read-only
  — no write path" cannot fail for that clause: it asserts the wrapper is frozen, that
  `"write"`/`"set"` are absent and that no export name matches `/write|set|mutate|fill|copy/i`,
  then reads the view and checks the parent is unchanged (a read cannot change anything). It
  passes verbatim against the current module, which does have a write path through `bytes()`
  (`:104–106`). Fix: once the return type is read-only, pin it — a `// @ts-expect-error` on
  `view.bytes()[0] = 1` so the build fails if the type widens back, plus an assertion that
  records whatever runtime aliasing is kept.

Nits (do not block; fix with the blocker if cheap):

- [nit] `src/stdlib/memory/view.ts:100` — for a zero-length view (legal at `:43–44` and tested
  at `view.test.ts:72`) the message reads "a byte index must be an integer in 0 .. -1 (got 0)".
  Fix: branch on `length === 0` and say the view is empty.
- [nit] `tests/stdlib/memory/view.test.ts:96` — the blacklist regex contains the bare substring
  `set`, which would also match a future export named `offset`; the module exports only
  `bufferView` today. Fix: assert the exact export surface,
  `assert.deepEqual(Object.keys(viewModule).sort(), ["bufferView"])`.
- [nit] `tests/stdlib/memory/view.test.ts:121` and `:123` — `bufferView(parent, 33, 0)` and
  `bufferView(parent, parent.length + 1, 0)` are the same call (parent is 32 bytes). Fix: make
  the second a different edge, e.g. `offset === parent.length` with `length === 1`.
- [nit] `src/stdlib/memory/view.ts:79–81` — the non-`Uint8Array` parent refusal is untested;
  it works (`bufferView([1,2,3], 0, 1)` throws the RangeError). Fix: two lines in the checks
  test.
- [nit] `src/stdlib/memory/view.ts:50–53` — the scope line says `buffer_view[T]` and the view
  is over bytes with no element type. Deliberate and documented (the brief's open question 3
  leaves `T` open); record the deviation in the package note.

## Scope check

In brief: `src/stdlib/memory/view.ts` — `bufferView(parent, offset, length) -> BufferView`
with `offset`, `length`, `parentLength`, `byteAt(i)` and `bytes()` (`:63–108`); a parent that
is not a `Uint8Array`, a negative/fractional/NaN offset or length, and a window past the
parent's end are refused with a `RangeError` and never clamped (`:79–92`), a zero-length view
at the parent's end is legal (`:88`), and `byteAt` refuses an index outside the window
(`:99–101`). No new diagnostic code (none exists for a view; the refusals are `RangeError`,
recorded at `:40–44`), no `src/types/types.ts` edit (brief allows it only "if the view must be
a Type kind"; it is not — `:50–53`). Out-of-scope list respected: no lifetime rule (WP-4.5.2),
no escape cases (WP-4.5.3), no arena, no mmap, no tensor view, no kernel, no plan document.
One `CHANGELOG.md` line (CHANGELOG.md:10). No new dependency, no TODO, no commented-out code,
no clock, no randomness, no global state; `Object.freeze` and a pure closure only.

Out of brief: the `parentLength` field and the `parent instanceof Uint8Array` guard are not
spelled out in the brief but follow from "carries its offset and length and reads the parent's
bytes" — not scope creep. The blocker is the reverse: one acceptance clause ("read-only, no
write path") is not met.

Lane check: `npx tsc -p tsconfig.json` -> exit 0; `node --test
dist/tests/stdlib/memory/view.test.js` -> 6 of 6 pass, 0 fail (re-run at head 0e68cd6b).

## Second reviewer pass (high-risk tier)

An independent reviewer sub-agent, given only `view.ts`, `view.test.ts`, the brief and the
roadmap, returned **BLOCK** on the same clause — `bytes()` hands out a writable view of the
parent (`view.ts:104–106`) and the read-only test (`view.test.ts:83–103`) cannot detect it —
with the same `byteAt` message nit and the same export-regex nit. It re-ran the module and
confirmed `view.bytes()[0] = 0xff` writes `parent[4]`. Both passes agree on BLOCK.

## Verifier block (quoted)

```
WP-4.5.1 verify
  gate: bash tools/verify.sh -> exit 0 (20 of 20 checks ok)
  before: tests/stdlib/memory/view.test.ts -> fail (as expected) — tsc: `error TS2307: Cannot find module '../../../src/stdlib/memory/view.js' or its corresponding type declarations.`; `node --test dist/tests/stdlib/memory/view.test.js` -> exit 1, `# tests 1 / # pass 0 / # fail 1`, first failure `not ok 1` (ERR_MODULE_NOT_FOUND: dist/src/stdlib/memory/view.js)
  after:  tests/stdlib/memory/view.test.ts -> pass (exit 0, `# tests 6 / # pass 6 / # fail 0`)
  code:   node dist/src/main.js --version -> setuc 0.0.4
  failed checks: none
```

(`ops/verifies/WP-4.5.1.md`, verified 2027-01-01 round 017.)

Note on the diff: `git diff main...ai/phase-4-5 -- src/stdlib/memory/view.ts` is empty —
`main`'s snapshot already carries the same blob (0fa84f3e) via the squashed snapshot commit
6398a96b (the merge-clobber class noted in `ops/runs/round-020.md`). The review is of the
file at branch head 0e68cd6b, byte-identical to main's copy.
