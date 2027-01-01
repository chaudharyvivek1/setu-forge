# WP-5.1.3 review

- **Package:** WP-5.1.3 — Channels (stdlib-sync, phase 5, risk **high**)
- **Branch:** `ai/phase-4-5` @ e6f43c75 — `src/stdlib/sync/channel.ts` (new, 401 lines),
  `tests/stdlib/sync/channel.test.ts` (new, 303 lines, 3 tests), `CHANGELOG.md:8`
- **Reviewed:** 2027-01-01, round 027, review lane — first pass, then a second reviewer pass
  (independent reviewer sub-agent, high-risk tier, ROADMAP-PHASE-4-5.md:15
  `5.1 std.sync = high`)
- **Diff note:** `main` already contains `channel.ts` / `channel.test.ts` identically (the
  integrate lane squash-merged the branch files under 738feb29), so
  `git diff main...ai/phase-4-5` is empty for them and shows only the `CHANGELOG.md` line; the
  branch-head files were reviewed directly.

## Verdict

**SHIP** — 0 blockers, 7 nits.

## Findings

No blockers. The ring protocol is sound: every state change (send channel.ts:251, recv :311,
close :267) happens under the internal short lock and bumps the version word via `wake()`
(:178–181) after unlocking; a waiter reads the version while still holding the lock (:255,
:319) and sleeps on that value (:189–191), so a bump between unlock and wait returns
"not-equal" at once — no lost wakeup. Nothing blocks while holding the lock (:241, :256, :310,
:320). head/tail stay mod capacity (:248, :308) with capacity >= 1 (:372, :391), count is
updated in the same critical section (:249, :309), recv checks count before closed (:305
before :314) so a closed channel drains then returns none, and send on closed is a `closed`
LockError Result (:240–243). Both reviewer passes built the package (tsc clean) and ran the
acceptance test: `node --test dist/tests/stdlib/sync/channel.test.js` -> `# tests 3 / # pass 3
/ # fail 0` (1000 items at capacity 4, exact, in order). The second pass stress-ran 4 and 8
producers at capacity 1–4, a blocked sender woken by recv and by close, a blocked receiver
woken by close, and ring wrap at capacity 1 with 10000 items, and mutated send/recv/close to
confirm the test catches an overfilled ring, a non-draining recv and a send that ignores the
closed flag.

Nits (do not block):

- [nit] `src/stdlib/sync/channel.ts:234` — `String(value)` in the invalid-value message throws
  for a value whose string conversion throws (`tx.send(Object.create(null))` -> TypeError;
  `tx.send({toString(){throw ...}})` -> Error), so a bad value panics instead of returning the
  `invalid` LockError Result promised at :60–61. Report `typeof value` or guard the conversion.
- [nit] `src/stdlib/sync/channel.ts:363–382` — `Channel.fromShared` validates byte length and
  the capacity word (:367, :372, :375) but not head/tail/count: a hand-made buffer with
  capacity 4, head=99, tail=99, count=1 is accepted and the next `rx.recv()` throws
  `RangeError: Invalid atomic access index` instead of returning a Result. Reject
  head/tail >= capacity and count > capacity.
- [nit] `src/stdlib/sync/channel.ts:363–381` — no magic/version tag in the header: any
  SharedArrayBuffer of >= 28 bytes whose word 5 happens to be 1..1_000_000 is accepted as a
  channel, so a buffer belonging to another primitive can be attached and then corrupted.
- [nit] `tests/stdlib/sync/channel.test.ts:185` — the acceptance test cannot detect a broken
  wakeup path: mutating `wake()` (:178–181) to a no-op still passes all 3 tests (13.0 s vs
  0.34 s baseline), because the 50 ms poll slice (:115, :190) recovers every lost notify.
  A wall-clock bound (e.g. the 1000-item run under 5 s) would close the gap.
- [nit] `tests/stdlib/sync/channel.test.ts:185, 224` — "recv blocks while empty" has no direct
  test: no case asserts a recv on an open, empty channel blocks, nor that `close()` wakes a
  receiver already blocked. The send-blocks-on-full path is covered at :224.
- [nit] `tests/stdlib/sync/channel.test.ts:261` — the third test passes no `timeout` option
  (tests 1 and 2 set 120_000 / 30_000), so a regression that makes `recv` block would hang the
  suite instead of failing it.
- [nit] `src/stdlib/sync/channel.ts:232` — `send(value: T)` is generic in T while the ring
  stores only int32, so `channel<string>(4).tx.send("x")` type-checks and fails only at runtime
  with `invalid`; `recv()` (:300) is typed `Result<Option<T>, LockError>` but has no err path.
  Also `channel.ts:123–127` exports a second `LockError` interface (kind `closed` | `invalid`)
  distinct from `thread.ts`'s and `mutex.ts`'s.

## Scope check

In brief. Files: `src/stdlib/sync/channel.ts` (new), `tests/stdlib/sync/channel.test.ts`
(new), one `CHANGELOG.md` line. No `docs/setu-plan/**` edit, no `src/sir/instructions.ts`, no
`src/concurrency/check.ts`, no `src/async/**`, no select/actor, no atomics, no thread pool, no
new dependency (`package.json` untouched; only the type-only `Result` import at :93). Fairness
and memory order are documented at :74–82 (sequentially consistent Atomics, FIFO per channel,
no fairness between blocked senders). Capacity 0 is refused as `invalid` (:70–72) — a
disclosed answer to the brief's open question 2, not a silent omission. Out of scope, untouched:
spawn/join (WP-5.1.1), mutex (WP-5.1.2), backend emit (WP-5.1.4), atomics (WP-5.4.x), thread
pool (WP-5.2.x), parallel matmul (WP-5.3.x).

## Verifier block (ops/verifies/WP-5.1.3.md, quoted)

```
WP-5.1.3 verify
  gate: bash tools/verify.sh -> exit 0 (20 of 20 checks ok)
  before: tests/stdlib/sync/channel.test.ts -> fail (as expected) — tsc build exit 2, `tests/stdlib/sync/channel.test.ts(277,20): error TS18046: 'ch' is of type 'unknown'`; `node --test` exit 1, `# tests 1 / # pass 0 / # fail 1`, `ERR_MODULE_NOT_FOUND: Cannot find module '.../dist/src/stdlib/sync/channel.js'`
  after:  tests/stdlib/sync/channel.test.ts -> pass (exit 0, `# tests 3 / # pass 3 / # fail 0`)
  code:   node dist/src/main.js --version -> setuc 0.0.4
  failed checks: none
```
