# WP-5.2.2 review

- **Package:** WP-5.2.2 — Work-stealing queue (stdlib-sync, phase 5, risk **high**)
- **Branch:** `ai/phase-4-5` @ 2a165072 — `src/stdlib/sync/deque.ts` (new, 279 lines),
  `tests/stdlib/sync/deque.test.ts` (new, 245 lines), `CHANGELOG.md` one line (implement commit
  eb29401c, 3 files, 525 insertions)
- **Reviewed:** 2027-01-01, round 029, review lane — **re-review**. This is the second time this
  exact code is reviewed; a second reviewer pass (independent reviewer sub-agent, high-risk
  tier, `ops/ROADMAP-PHASE-4-5.md:18` `5.2 thread pool = high`) ran again.
- **Diff note:** the branch diff `git diff main...ai/phase-4-5` is cumulative and also carries
  WP-5.2.3 (`src/stdlib/sync/cores.ts`, `pool.ts`, its `CHANGELOG.md` line, commit c8b7b8bc),
  WP-5.2.4 (`-t N`, commit 2a165072), WP-5.1.4 and other packages' ledger/run notes; those are
  other work packages on the shared branch. This review is of eb29401c's files: deque.ts,
  deque.test.ts, one CHANGELOG line.
- **Why it is back in the queue:** the round-029 review set this package `needs-fix` at 17:31:07
  (commit 560ad13c). At 17:31:51 commit 2a165072 — an implement-lane commit for **WP-5.2.4**
  — also rewrote the WP-5.2.2 entry back to `status: verified`, `cycle: null`,
  `note: "gate green"`, and moved `updated_at` backwards (17:32:26Z -> 17:27:05Z). That is a
  stale-ledger write, not a fix: `git log -- src/stdlib/sync/deque.ts
  tests/stdlib/sync/deque.test.ts` shows only eb29401c, so **no line of the package changed
  since the BLOCK** and no bug-fix round ran. The blockers below are therefore unchanged and
  were re-reproduced at head. The ledger write race is worth a look on its own (two lanes
  writing `ops/ledger.json` from a stale read; `updated_at` went backwards).

## Verdict

**BLOCK** — 3 blockers.

## Findings

- [blocker] `src/stdlib/sync/deque.ts:194–197` — `fromShared` throws a `RangeError` instead of
  returning an `invalid` LockError Result for a buffer whose byte length is not a multiple of
  4. The only length guard is `buffer.byteLength < DEQUE_HEADER_WORDS * 4` (:194), so a
  `SharedArrayBuffer` of 17, 18, 19 or 21 bytes passes it and `new Int32Array(buffer)` (:197)
  throws `RangeError: byte length of Int32Array should be a multiple of 4` — re-reproduced at
  head for 17, 18, 19 and 21 (20 returns `invalid` only by luck: the capacity word reads 0).
  This contradicts the module's own "Nothing here throws: a bad capacity, a bad buffer, a full
  deque and a non-int32 value are err Results, never a panic" (:76–77), the brief's spec quote
  "Every function that can fail returns Result, never a panic" (`ops/briefs/WP-5.2.2.md:19`) and
  fromShared's own doc (:187–188). `fromShared` is the untrusted-buffer entry point and the
  sibling `src/stdlib/sync/channel.ts:367` already guards exactly this (`byteLength % 4 !== 0`).
  Fix: reject a byte length that is not a multiple of 4 before constructing the view, and add a
  `new SharedArrayBuffer(18)` case to the fromShared test (`tests/stdlib/sync/deque.test.ts:242`).

- [blocker] `src/stdlib/sync/deque.ts:230` (with :162, :42–43, :209–211) — the head/tail
  counters are `Int32Array` words, so they wrap at 2^31, and the doc's "monotonic, never
  wrapped" (:42–43) is false. Once `tail` wraps while `head` is still positive, `tail - head`
  is negative, so the full check `tail - head >= this.capacity` (:230) inverts and a push is
  accepted on a full deque; the slot math then aliases a live ring slot and silently loses a
  task. Re-reproduced at head on a hand-built buffer (capacity 4, head = tail = 2147483645,
  one word short of the wrap): six pushes `[10,20,30,40,50,60]` all return **ok** into a
  capacity-4 deque, the `length` getter returns `-4294967290` (:209–211), and the steals return
  `50, 60, 30, 40, 50, 60` — 10 and 20 lost, 50 and 60 duplicated, exactly the "every task ran
  exactly once" property the acceptance test asserts. A per-worker deque in a long-lived pool
  (2^31 push/pop pairs on one deque) reaches this. Fix: compare unsigned 32-bit differences
  (`((tail - head) >>> 0) >= this.capacity` at :230, and `(tail - head) >>> 0` in the `length`
  getter), which keeps `tail === head` and `i & mask` correct across the wrap, and delete the
  false "never wrapped" claim at :42–43.

- [blocker] `src/stdlib/sync/deque.ts:124–126` (with :171–175, :180) — `isPowerOfTwo` is
  int32-bitwise, so `WorkStealingDeque.new(2**31)` and `new(2**32)` pass the validation and then
  throw `RangeError: Array buffer allocation failed` from the `SharedArrayBuffer` allocation at
  :175 (re-reproduced at head for both), instead of returning the `invalid` LockError Result the
  doc at :168–169 promises; and a capacity of 2^31 does not fit the int32 capacity word (:180
  would store a negative word). Unlike `channel.ts`, there is no `MAX_CAPACITY` bound. Logged
  as a nit in the round-029 pass and escalated to a blocker by this pass's second reviewer: it
  is the same "never a panic" contract as the blocker above, on a caller-supplied capacity.
  Fix: bound the capacity (`n <= 1 << 20` or similar) before any allocation.

Nits (do not block; fix with the blockers if cheap — unchanged from the round-029 pass):

- [nit] `src/stdlib/sync/deque.ts:60` — "the lock is taken in arrival order by the OS's futex
  queue" is not what `acquire` does: :132–136 is a CAS-barging loop, so a newcomer can take the
  lock ahead of threads already parked in `Atomics.wait`. The next clause (no starvation bound)
  is the accurate one; drop the arrival-order sentence.
- [nit] `src/stdlib/sync/deque.ts:59–60` — the header says "the mutex WP-5.1.2 provides is the
  simplest correct choice", but the code implements its own lock word (acquire/release
  :131–147) rather than using `mutex.ts`. Say what the code does.
- [nit] `src/stdlib/sync/deque.ts:134` — `Atomics.wait` throws a `TypeError` on a thread that
  may not block (a browser main thread); "waits … rather than spinning" is environment-dependent.
- [nit] `src/stdlib/sync/deque.ts:209–211` — `length`/`empty` read TAIL then HEAD with two
  unlocked loads and can transiently return a negative count; `(tail - head) >>> 0` fixes it.
- [nit] `src/stdlib/sync/deque.ts:109–113` — a fourth `LockError` interface in `src/stdlib/sync/`
  beside thread.ts, mutex.ts, pool.ts and channel.ts's; sync.md names one LockError.
- [nit] `tests/stdlib/sync/deque.test.ts:173` — `elapsed < longCount * taskMs` is a wall-clock
  bound including four worker spawns and an eval'd dynamic import (~470 ms against 1000 ms at
  head); it can flake on a loaded CI runner even with a correct deque.
- [nit] `tests/stdlib/sync/deque.test.ts:167` — the lower balance bound
  `count >= mean / BALANCE_FACTOR` assumes all four workers get scheduled; the upper bound plus
  `perWorker[0] < longCount` already prove stealing happened.
- [nit] `tests/stdlib/sync/deque.test.ts:221` — `const notInt = deque.steal();` sits under the
  "a value that is not an int32 is refused" comment but only steals a value and asserts
  `tag === "ok"`; a leftover line that tests nothing and drains the deque for the next assertion.
- [nit] `tests/stdlib/sync/deque.test.ts:242` — the only bad buffer tried is 8 bytes; no
  non-multiple-of-4 case, which is why blocker 1 passed verify.

## What was verified

- At head 2a165072: `npx tsc -p tsconfig.json` clean (exit 0), `node --test
  dist/tests/stdlib/sync/deque.test.js` -> `# tests 4 / # pass 4 / # fail 0` (~461 ms). The test
  suite is green because none of the three defects is exercised by it.
- Blocker 1 re-reproduced at head: `fromShared(new SharedArrayBuffer(17|18|19|21))` ->
  `RangeError`, 20 -> `err invalid`.
- Blocker 2 re-reproduced at head: hand-built buffer, capacity 4, head = tail = 2147483645;
  six pushes all `ok`, `length` `-4294967290`, steals `50,60,30,40,50,60`.
- Blocker 3 re-reproduced at head: `new(2**31)` and `new(2**32)` -> `RangeError: Array buffer
  allocation failed`.
- Protocol review (unchanged code, re-read): every push/pop/steal runs under the one lock word;
  head and tail move only under it, so a task cannot be lost or taken twice below the 2^31 wrap;
  the ring slot math `4 + (i & (capacity - 1))` is right across wraparound; `acquire`'s
  CAS-then-`Atomics.wait(…,1)` with `release` storing 0 before notifying cannot lose a wakeup.
- Second reviewer pass (high-risk tier): independent sub-agent over the diff, the brief and the
  verify block; it returned **BLOCK** with the same two blockers still present and escalated the
  `isPowerOfTwo` capacity panic to a third blocker. Its one open question — the type-only
  `Result` import from `../fs/read-at.js` (:88) — is resolved: the file exists and the build
  typechecks.

## Scope check

In brief: `src/stdlib/sync/deque.ts` new, `tests/stdlib/sync/deque.test.ts` new, one
`CHANGELOG.md` line (implement commit eb29401c). No new diagnostic code (the module's header
discloses the "| threads | no |" E8xxx question as a backend-shim matter, not a silent
omission), no `docs/setu-plan/**` edit, no new dependency (only the type-only `Result` import),
no commented-out code, no TODO; `src/concurrency/check.ts` and `stringPool` in
`src/backend/wasm/emit.ts` are named in the header prose only and not reused; `pool.ts` is not
changed by this package (its diff is WP-5.2.3's). Acceptance test meets the brief: four
workers each own a deque, worker 0 gets 1000 long tasks and the other three one short task
each, they steal, every task ran exactly once (`ran[i] === 1`), counts sum to the total and
each worker is within `BALANCE_FACTOR = 2` of the mean, and `perWorker[0] < longCount`.
Fairness and memory order are documented (:51–65). Out of brief and untouched: the pool and
`submit`/`shutdown` (WP-5.2.1), the physical-core default (WP-5.2.3), the sizing setting
(WP-5.2.4), the WP-5.1.x primitives, the concurrency checker, parallel matmul (WP-5.3.x), any
plan document.

## Verifier block (ops/verifies/WP-5.2.2.md, quoted)

```
WP-5.2.2 verify
  gate: bash tools/verify.sh -> exit 0 (21 of 21 checks ok)
  before: tests/stdlib/sync/deque.test.ts -> fail (as expected) — `npx tsc -p tsconfig.json --noEmit` -> exit 2, `tests/stdlib/sync/deque.test.ts(41,35): error TS2307: Cannot find module '../../../src/stdlib/sync/deque.js' or its corresponding type declarations.` (followed by TS2339 'push' does not exist on type '{}' and TS18046 'deque' is of type 'unknown')
  after:  tests/stdlib/sync/deque.test.ts -> pass (exit 0, `# tests 4 / # pass 4 / # fail 0`)
  code:   node dist/src/main.js --version -> setuc 0.0.4
  failed checks: none
```

The verify block is the round-029 one (commit 0aea0dbb); it is unchanged and still accurate for
the code at head, since the code has not changed since it was produced. It proves the acceptance
test fails before and passes after; it does not cover the three blocker cases above.
