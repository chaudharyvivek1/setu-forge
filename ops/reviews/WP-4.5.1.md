# WP-4.5.1 review

- **Package:** WP-4.5.1 — View type (`buffer_view`, stdlib-memory, phase 4, risk **high**)
- **Branch:** `ai/phase-4-5` — package diff `git diff main...ai/phase-4-5 --
  src/stdlib/memory/view.ts tests/stdlib/memory/view.test.ts` (+22/−9), fix round 1 = `8eba67d3`
  (base `c307c24a`): `bytes(): Readonly<Uint8Array>` at `view.ts:75` and `:106`, header
  `:25/:27–30/:34–38` rewritten, and the `@ts-expect-error` pin at
  `tests/stdlib/memory/view.test.ts:104–113`.
- **Reviewed:** 2027-01-01, round 024, review lane — re-review after the round-021 BLOCK, then a
  second reviewer pass (independent reviewer sub-agent, high-risk tier,
  ROADMAP-PHASE-4-5.md:15 `4.5 buffer views and lifetimes = high`)

## Verdict

**SHIP** — 0 blockers. Both round-021 blockers are fixed.

## Prior blockers — closed

- [fixed] `src/stdlib/memory/view.ts:75`, `:106–108` — `bytes()` is now typed
  `Readonly<Uint8Array>`, so a write through the view is a compile error (TS2542, confirmed
  against the built declaration). The header at `:36–38` now says plainly that the storage is
  still the parent's own and that forbidding a `.buffer` reach is the borrow checker's job
  (WP-4.5.2), so the "read-only, no write path" acceptance clause is met at the API and the
  residual aliasing is stated, not hidden.
- [fixed] `tests/stdlib/memory/view.test.ts:104–113` — the read-only test now pins the type with
  `// @ts-expect-error` on `view.bytes()[0] = 1` and asserts at `:113` that the cast write does
  reach `parent[4]`. Fails before at `8eba67d3^`: `error TS2578: Unused '@ts-expect-error'
  directive.` (tsc exit 2); passes after (tsc exit 0, 6 of 6).

## Findings

No blockers.

Nits (do not block):

- [nit] `src/stdlib/memory/view.ts:102` — for a zero-length view the refusal message reads
  "an integer in 0 .. -1". Fix: branch on `length === 0`.
- [nit] `tests/stdlib/memory/view.test.ts:96` — the blacklist regex `/write|set|mutate|fill|copy/i`
  contains the bare substring `set`. Fix: assert the exact export surface
  (`Object.keys(module)` is exactly `bufferView`).
- [nit] `tests/stdlib/memory/view.test.ts:132,134` — `bufferView(parent, 33, 0)` and
  `bufferView(parent, parent.length + 1, 0)` are the same call on a 32-byte parent. Fix: make the
  second a distinct edge (offset === parent.length with length 1).
- [nit] `tests/stdlib/memory/view.test.ts:128–151` — the non-`Uint8Array` parent refusal
  (`view.ts:81–83`) is untested. Fix: two lines in the checks test.
- [nit] `src/stdlib/memory/view.ts:84` — `offset = -0` is accepted and stored as `-0`. Cosmetic.
- [nit] `CHANGELOG.md:8` — the WP-4.5.1 line says `bytes()` is "(a subarray, no copy)" and does
  not mention the `Readonly<Uint8Array>` type. Optional.

## Scope check

In brief. `bufferView(parent, offset, length)` returns a frozen read-only window carrying
`offset`, `length`, `parentLength`, `byteAt(i)` and `bytes()`; a non-`Uint8Array` parent, a
negative/fractional/NaN/Infinity offset or length, and a window past the parent's end are
RangeErrors, never clamped; a zero-length view at the parent's end is legal; no copy. No
`src/types/types.ts` edit (the view is not a `Type` kind), no `docs/setu-plan/**` edit, no
lifetime rule (WP-4.5.2), no escape cases (WP-4.5.3), no arena, no mmap, no tensor view, no
kernel. One CHANGELOG line (`CHANGELOG.md:8`). No new dependency, no TODO, no commented-out code,
no clock or randomness.

## Test evidence

Quoted from `ops/verifies/WP-4.5.1.md` (verified 2027-01-01, round 023, branch `ai/phase-4-5`,
implementing commit `8eba67d3`):

```
WP-4.5.1 verify
  gate: bash tools/verify.sh -> exit 0 (20 of 20 checks ok)
  before: tests/stdlib/memory/view.test.ts -> fail (as expected) — `npx tsc -p tsconfig.json` -> exit 2, `tests/stdlib/memory/view.test.ts(107,3): error TS2578: Unused '@ts-expect-error' directive.` (the read-only pin does not hold: bytes() is still Uint8Array); the emitted JS ran 6/6 because the pin is a compile-time assertion
  after:  tests/stdlib/memory/view.test.ts -> pass (tsc --noEmit exit 0; exit 0, `# tests 6 / # pass 6 / # fail 0`)
  code:   node dist/src/main.js --version -> setuc 0.0.4
  failed checks: none
```

The gate: 20 of 20 checks ok, `VERIFY PASSED`, `node --test` 2453 tests / 2447 pass / 0 fail,
byte-identical determinism rebuild. The lane re-ran `tsc --noEmit` exit 0 and the view test
6 of 6 pass.

## Second reviewer pass

Agrees: **SHIP**, same nits. Adversarial probes against the built module: negative, fractional,
NaN, Infinity and string offsets or lengths → RangeError; `2**53+1` and `MAX_SAFE_INTEGER`
sums → RangeError (no clamp, no overflow path); zero-length view legal and empty, `byteAt(0)`
on it → RangeError; offset at the parent's end with length 1 → RangeError; length past the end →
RangeError; the object is frozen (`offset = 99`, `bytes = fn` throw TypeError); the module
exports exactly `bufferView` — no write, set, mutate, fill or copy path. The only residual write
route is the documented live subarray, now a type error and stated in the header.
