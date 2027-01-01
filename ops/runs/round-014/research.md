# Research — round 014

- WP-5.4.2 — picked pending; brief `ops/briefs/WP-5.4.2.md`; acceptance test `tests/typecheck/atomic-ordering.test.ts` — "ordering annotations: each ordering compiles on both backends" (each of the 3 orderings on `fetch_add(1, memory_order.<name>)` typechecks, lowers to SIR and emits with the matching `Ordering::*` / `std::memory_order_*` name; an unknown name is rejected; omitting it still means seq_cst).
- WP-5.4.3 — picked pending; brief `ops/briefs/WP-5.4.3.md`; acceptance test `tests/backend/rust-atomics.test.ts` and `tests/backend/cpp-atomics.test.ts` — "backend emit: parity test on both" (one `atomic[int]` fixture emits `core::sync::atomic` on Rust and `std::atomic` on C++ with the same ordering; where rustc/g++ is on PATH both compile and print the same result).
- WP-5.4.4 — picked pending; brief `ops/briefs/WP-5.4.4.md`; acceptance test `tests/docs/memory-model.test.ts` — "memory model: the page is published and its links resolve" (`docs/guides/memory-model.md` with an Owner link to the WP page, listed in docs/guides/README.md, states seq_cst default, the memory_order argument and the E8xxx rule; `python3 tools/check_docs_extra.py` exits 0).

All three briefs existed in seeded form and were tightened, not rewritten: verified against
ops/ROADMAP-PHASE-4-5.md (branch 5.4 atomics, risk medium), docs/setu-plan/07-engineering/
workpackages/WP-5.4.2-4.md (now on ai/phase-4-5 since c244051f), docs/setu-plan/01-language/
reference/atomic.md (LANG-077), docs/setu-plan/03-stdlib/sync.md (STD-042), docs/setu-plan/
02-compiler/ir/atomic_rmw.md (IR-075), docs/setu-plan/04-backends/rust.md and cpp.md (threads
row std::thread; no atomics row), docs/guides/README.md (owner link rule), docs/README.md, and
the code on ai/phase-4-5: no atomic code in src/typecheck (grepped), no src/stdlib/sync
directory, no backend emits atomic_rmw (src/sir/instructions.ts:1598-1604, verify.ts:569
regex takes two operands). Each brief is 60 lines or fewer.

Round note: `python3 tools/cycle.py round` on ai/phase-4-5 prints 13 (branch state.json lags
main, which is at round 14, last_round 13 ended 11:40:06Z); round-013/research.md already
exists, so this log is filed as round-014. No code here; no plan document edited.
