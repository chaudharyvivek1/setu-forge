# Determinism and replay

**Doc ID:** GUIDE-005 | **Type:** guide | **Owner:** [WP-5.5.4](../setu-plan/07-engineering/workpackages/WP-5.5.4.md) | **Sources:** [principles.md](../setu-plan/00-overview/principles.md) (principle 5), [determinism.md](../setu-plan/06-verification/determinism.md) (VER-009), [replay.md](../setu-plan/06-verification/replay.md) (VER-010), [T-049.md](../setu-plan/08-testing/T-049.md), [random-effect.md](../setu-plan/01-language/reference/random-effect.md) (LANG-093), [rand.md](../setu-plan/03-stdlib/rand.md) (STD-040)

> One page: what Setu Forge guarantees is deterministic, and what it does not. The plan is the
> specification; where this page and the plan disagree, the plan wins. Branch 5.5 mission: "The
> same input produces the same tokens whatever the thread count, so a benchmark number can be
> trusted and a bug reproduced."

## What is guaranteed

**Deterministic by default.** [Principles](../setu-plan/00-overview/principles.md), principle 5:

> The same source and the same compiler version produce byte-identical output. No timestamps, no
> map iteration order, no random names.

The same source compiled by the same compiler version produces the same bytes. The compiler
output carries no timestamp, no map iteration order and no random name. `bash tools/verify.sh`
checks this on every run: the `determinism (build twice, compare)` step builds `dist` twice and
compares the SHA-256 of the file list; a difference fails the gate.

**The same input produces byte-identical output.** That is the claim
[determinism.md](../setu-plan/06-verification/determinism.md) (VER-009) makes, with the method
"two builds compared by hash in CI on every commit" — the gate step above.

**The same input produces the same tokens at any thread count.** Branch 5.5's guarantee, held by
two packages:

- **WP-5.5.1 — fixed reduction order.** The elements of a dot product are cut into fixed blocks
  of `REDUCTION_BLOCK` (64) and the block sums are combined by a pairwise binary tree in index
  order, so the reduction depends only on the length of the input — never on the worker count or
  on which worker finishes first. `dotParallel(a, b, pool)` is bit-identical at 1, 2 and 4
  workers and equals the single-threaded `dotFixed(a, b)`, so the logits and the token ids drawn
  from them match at 1 and 4 threads (`src/stdlib/num/reduce.ts`,
  `tests/stdlib/num/reduction-order.test.ts`).
- **WP-5.5.2 — one seed.** `Rand.fromSeed(seed)` is a seeded xoshiro128** generator (state from
  splitmix32, 32-bit integer arithmetic only — no clock, no `Math.random`), and `sampleToken`
  draws the token id from the logits with that stream. Same seed, same tokens. Each worker's
  stream is derived from the seed and the worker index only, never from the worker count
  (`src/stdlib/rand/seed.ts`, `tests/stdlib/rand/seed.test.ts`).
- **WP-5.5.3 — the repro test.** `tests/stdlib/num/repro.test.ts` runs the same fixed input
  through the model path twice and compares the token-id lists: the two runs at 1 thread match,
  the two runs at 4 threads match, the 1-thread and 4-thread lists match, and a different seed
  gives a different list. The golden list is kept as the regression case
  ([T-049.md](../setu-plan/08-testing/T-049.md): "a failing case is kept as a regression case").

**A recorded run reproduces exactly.** That is the claim
[replay.md](../setu-plan/06-verification/replay.md) (VER-010), with the method "effect handlers
record their answers; the replay harness compares outputs". [T-049.md](../setu-plan/08-testing/T-049.md)
checks that "a replayed run reproduces the same tool outputs". The tests above are the evidence
attached for the token path; the VER-009 and VER-010 claim pages themselves still carry their
plan status, "Open until the evidence is attached to this page", and this guide does not change
the plan.

## What is not guaranteed

The plan names no list of things that are *not* deterministic; it states only the guarantees
above. Read the guarantee as the plan writes it, and do not extend it:

- **Only the same source and the same compiler version.** A different compiler version is a
  different compiler; byte-identical output is promised for the same source *and* the same
  compiler version, not across versions.
- **Randomness is deterministic only when seeded.** The `random` effect is
  [LANG-093](../setu-plan/01-language/reference/random-effect.md): "Tests replace it with a
  seeded handler", "Seeded PRNG injected through the effect handler", and "A pure function may
  not call random; determinism is part of the purity contract." A program whose random handler
  is not seeded is not reproducible by construction — that is what the seeded handler and
  `Rand.fromSeed` (STD-040, [rand.md](../setu-plan/03-stdlib/rand.md)) are for.
- **Nothing outside the claim is promised.** The plan names no guarantee for a run that depends
  on anything the claim does not cover (for example, the wall clock, or an order the program
  does not fix). The guarantee is the one written above: same source and compiler version,
  byte-identical output, no timestamps, no map iteration order, no random names; same input,
  same tokens whatever the thread count; a recorded run replays exactly.

## The evidence today

| Guarantee | Where it is held |
|---|---|
| Byte-identical rebuild | `bash tools/verify.sh`, step `determinism (build twice, compare)` |
| Same tokens at 1 and 4 threads | `tests/stdlib/num/reduction-order.test.ts` (WP-5.5.1) |
| Same seed, same tokens | `tests/stdlib/rand/seed.test.ts` (WP-5.5.2) |
| Same input, same token ids twice | `tests/stdlib/num/repro.test.ts` (WP-5.5.3) |

## Related

- [Principles](../setu-plan/00-overview/principles.md) — principle 5, deterministic by default
- [Determinism claim](../setu-plan/06-verification/determinism.md) — VER-009
- [Replay claim](../setu-plan/06-verification/replay.md) — VER-010
- [Replay determinism test](../setu-plan/08-testing/T-049.md) — T-049
- [The random effect](../setu-plan/01-language/reference/random-effect.md) — LANG-093
- [std.rand](../setu-plan/03-stdlib/rand.md) — STD-040, the seeded generator
- [Guides index](README.md)
