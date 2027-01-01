# WP-5.2.2 review

- **Package:** WP-5.2.2 — Work-stealing queue (stdlib-sync, phase 5, risk **high**)
- **Branch:** `ai/phase-4-5` @ 4b06dfb2 — `src/stdlib/sync/deque.ts` (new, 295 lines),
  `tests/stdlib/sync/deque.test.ts` (new, 268 lines, 5 tests), `CHANGELOG.md` one line.
  Fix round 1: 0296d79c (fromShared byte length), 11ffe2c0 (unsigned 32-bit counters),
  97158a9a (capacity bound)
- **Reviewed:** 2027-01-01, round 035, review lane — re-review after fix round 1, with a second
  reviewer pass (independent reviewer sub-agent, high-risk tier, `ops/ROADMAP-PHASE-4-5.md`
  `5.2 thread pool = high`)
- **Diff note:** `git diff main...ai/phase-4-5` is cumulative over the whole branch; this review
  is of `deque.ts` and its test at head 4b06dfb2. The previous review (round 029) returned BLOCK
  on 3 blockers; all three are closed at head (below).

## Verdict

**SHIP** — no blocker; nits only.

## Prior blockers — re-checked at head

- **`fromShared` byte length** (`src/stdlib/sync/deque.ts:207-209`) — fixed: `byteLength % 4 !== 0`
  is rejected before the `Int32Array` view. Probed `fromShared(new SharedArrayBuffer(b))` for
  b = 0,4,8,12,16,17,18,19,20,21,23,80,81: every one an `err` Result, `kind "invalid"`,
  `code "ELOCK"`, no throw.
- **int32 wrap of head/tail** (`deque.ts:226`, `:246`, and `pop`/`steal` empty checks) — fixed:
  `((tail - head) >>> 0)` is used for the length and the full check; `pop`/`steal` compare
  `tail === head` on the same int32 representation. Hand-built buffers with head = tail =
  2147483645 / 2147483647 / -3 / -1 pushed ok, then `full`, length 4, steals in FIFO order and
  `undefined` when empty; no aliasing.
- **Huge capacity** (`deque.ts:100`, checked at `:181` and `:215`) — fixed: `MAX_DEQUE_CAPACITY
  = 1 << 20`; `new()` at 2^20 ok, at 2^20+1 / 2^21 / 2^30 / 2^31 / 2^32 / 2^40 / 2^53 /
  Infinity / 0 / 3 / 1.5 / -2 / NaN an `invalid` Result, no `RangeError`.

## Findings

Nits only (do not block):

- [nit] `src/stdlib/sync/deque.ts:63-64` — says the lock "is taken in arrival order by the OS's
  futex queue"; `acquire()` (`:138-142`) is a CAS-barging loop, so a newcomer can barge ahead of
  a parked thread. The no-starvation-bound sentence that follows is the accurate one.
- [nit] `src/stdlib/sync/deque.ts:62-63` — says the mutex WP-5.1.2 provides is used, but the code
  has its own lock word (`acquire`/`release`, `:138-148`); say what the code does.
- [nit] `src/stdlib/sync/deque.ts:140` — `Atomics.wait` throws on a thread that may not block;
  the "waits rather than spins" claim is environment-dependent.
- [nit] `src/stdlib/sync/deque.ts:225-232` — `length`/`empty` do two unlocked loads, so a snapshot
  taken across a concurrent push can be off (the doc at `:224` already calls it a snapshot).
- [nit] `src/stdlib/sync/deque.ts:130-132` — `isPowerOfTwo` is int32-bitwise, so `2**32` passes
  it; correct only because the `MAX_DEQUE_CAPACITY` bound runs after it — a comment would help.
- [nit] `src/stdlib/sync/deque.ts:115-119` — a fourth distinct `LockError` interface in
  `src/stdlib/sync/`; `sync.md` names one.
- [nit] `tests/stdlib/sync/deque.test.ts:221-222` — `const notInt = deque.steal(); assert.ok(...)`
  sits under the "not an int32 is refused" comment but only drains the deque; the real check is
  `push(1.5)` at `:223`.
- [nit] `tests/stdlib/sync/deque.test.ts:173` — the wall-clock bound includes four worker spawns
  and an eval'd import (~450-476 ms against a 1000 ms budget here); can flake on a loaded host.

## Scope check

In brief: `src/stdlib/sync/deque.ts` new (push/pop/steal over one `SharedArrayBuffer`, documented
fairness and memory order, Result/LockError throughout, no throw), `tests/stdlib/sync/deque.test.ts`
new, one `CHANGELOG.md` line. No change to `pool.ts`'s public shape, no new diagnostic code, no
`docs/setu-plan/**` edit, no new dependency, no commented-out code, no TODO. Out of brief and
untouched: the pool (WP-5.2.1), the core default (WP-5.2.3), the thread-count setting (WP-5.2.4),
WP-5.1.x primitives, the concurrency checker, parallel matmul (WP-5.3.x).

The brief's acceptance test is present and green: "work stealing: uneven tasks finish in balanced
time" — four workers, worker 0 gets 1000 long tasks and the others one short task each, the idle
workers steal, every task ran exactly once and the per-worker counts are within a stated factor
of the mean. A randomized single-thread fuzz (200 trials x 500 ops) and a 4-thread / 20000-id
stress run found no missing or duplicated id.

## Verifier block (quoted)

```
WP-5.2.2 verify
  gate: bash tools/verify.sh -> exit 0 (21 of 21 checks ok)
  before: tests/stdlib/sync/deque.test.ts -> fail (as expected) — npx tsc exit 0, node --test exit 1,
          `# tests 5 / # pass 2 / # fail 3`; first failure `not ok 3 - deque: a full deque and a bad
          capacity are LockError Results` — `capacity 2097152 should be refused` (`'ok' !== 'err'`)
  after:  tests/stdlib/sync/deque.test.ts -> pass (exit 0, `# tests 5 / # pass 5 / # fail 0`)
  code:   node dist/src/main.js --version -> setuc 0.0.4
  failed checks: none
```

(`ops/verifies/WP-5.2.2.md`, verified 2027-01-01 round 031, re-verified after fix round 1.)

## Lane run

At head 4b06dfb2: `npx tsc -p tsconfig.json` exit 0; `node --test dist/tests/stdlib/sync/deque.test.js`
-> exit 0, 5 tests, 5 pass, 0 fail (5 runs, all green).

## Second reviewer pass (high-risk tier)

An independent reviewer sub-agent, given the brief and the files at `ai/phase-4-5`, probed all
three fixed blockers, ran a 200 x 500 randomized fuzz and a 4-thread / 20000-id steal stress
(6067/11233/2600/100 tasks taken, 0 missing, 0 duplicated, final length 0), and checked value
validation and the acceptance test: no blocker, 8 nits (fairness prose, the self-written lock,
`Atomics.wait`, the unlocked length snapshot, `isPowerOfTwo` ordering, the duplicate LockError
type, a leftover assertion line, the wall-clock bound). Verdict SHIP, folded in above.
