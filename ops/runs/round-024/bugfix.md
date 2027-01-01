# Bug-fix — round 024

- **Branch:** `ai/phase-4-5`
- **Input:** the `needs-fix` packages in `ops/ledger.json` — WP-4.5.2, WP-4.5.3, WP-4.5.4
  (`python3 tools/ledger.py next --status needs-fix --limit 3`)
- **Fix commit:** `dc0468b0` (code only; ledger in the following commit)
- **Gate:** `bash tools/verify.sh` -> exit 0, `VERIFY PASSED`, 21 of 21 checks ok
  (byte-identical rebuild `c9c54b4f7e749b977fb5ac53ca065a5193ed555652caa8e14b214bb571a3c8bd`)

## WP-4.5.2 — Borrow rules (typecheck, phase 4) — fix round 1

- **Findings** (`ops/reviews/WP-4.5.2.md`, BLOCK, 2 blockers):
  1. [blocker] `src/ownership/check.ts:1113` — the member branch of `isViewCall` takes any
     `x.bufferView(...)` for the constructor (no receiver check, no arity check), so
     `a.bufferView(0, 8)` on a `Buffer` local reported a spurious E6001.
  2. [blocker] `src/ownership/check.ts:1125` — `viewOfTemporary` used `placeOfIdent`, so a parent
     that is a projection (`bufferView(a.x, 0, 8)`, `bufferView(a[0], 0, 8)`) was reported as a
     temporary and recorded no borrow.
- **Fix** (`src/ownership/check.ts` only):
  1. `isViewCall` returns false unless `call.args.length === 3`; a member callee is the
     constructor only on the `std.memory` module path (`std.memory.bufferView`,
     `std.memory.buffer_view`).
  2. `viewOfTemporary` and the view branch of `borrowOperation` resolve the parent through
     `basePlaceOf`, so a projection of a live place is a place, not a temporary.
- **Check:** at head, `let v = a.bufferView(0, 8)` on a `Buffer` local -> `[]`;
  `bufferView(a.x, 0, 8)` then `a.x = 2` -> `E6002` (the shared borrow is recorded);
  `std.memory.bufferView(a, 0, 8)` returned from the owner's function -> `E6001`.
  `node --test dist/tests/ownership/view-borrow.test.js` -> 2 of 2 pass.
- **Verdict:** **fixed** — package set `implemented` (back to verify). The nits were not
  blockers and were left alone.

## WP-4.5.3 — Pass to a kernel (typecheck, phase 4) — fix round 1

- **Findings** (`ops/reviews/WP-4.5.3.md`, BLOCK, 2 blockers):
  1. [blocker] `src/typecheck/check.ts:487–488` — the `buffer_view` -> `buffer` rule fired at
     every call argument and erased view-ness at the call boundary: `id(v)` with
     `fn id(w: buffer[float]) -> buffer[float]` typechecked with no diagnostic and the borrow
     was laundered into an owned `buffer[float]` (E6001 missed).
  2. [blocker] `src/typecheck/check.ts:1174` — `structCtorType` checks fields through the same
     `unifyArgument`, so `Holder(v)` with a `buffer[float]` field was accepted.
- **Fix** (`src/typecheck/check.ts` only): `unifyArgument` takes `allowView` (default false) and
  runs `unifyBufferViewArgument` only when it is true. `userCallType` passes it per argument
  from `viewArgumentAllowed(decl, index)`: the callee must be a same-file `fn` (found through
  `calleeFnDecl`, matched by symbol declaration span) whose body only reads that parameter
  (`escapesByName`: any use other than a member or index base counts as an escape). Struct
  fields, builtins and pipes pass false.
- **Check:** at head, `id(v)` -> `E4004: Found buffer_view[float], expected buffer[float].`;
  `Holder(v)` -> the same E4004; a kernel whose body only reads its parameters still accepts the
  view (`node --test dist/tests/stdlib/memory/kernel-view.test.js` -> 2 of 2 pass).
- **Verdict:** **fixed** — package set `implemented` (back to verify). The nits were not
  blockers and were left alone.

## WP-4.5.4 — Copy-count test (typecheck, phase 4) — fix round 1

- **Findings** (`ops/reviews/WP-4.5.4.md`, BLOCK, 2 blockers):
  1. [blocker] `tests/stdlib/memory/copy-count.test.ts:201` — the zero-copy assertion was
     vacuous: `recordCopy` is called only from `Arena.read` and `HeapAllocator.read`, neither on
     the forward pass's path.
  2. [blocker] `src/stdlib/memory/arena.ts:45` / `allocator.ts:61` — the "no global state"
     headers stayed false after the copy counter was wired in.
- **Fix:**
  1. `src/stdlib/memory/copy-count.ts` header states plainly what the counter observes
     (`Arena.read`, `HeapAllocator.read`, `HeapAllocator.realloc`, `ensureCapacity`) and that a
     view that allocated would be caught by the aliasing identity, not the count.
     `tests/stdlib/memory/copy-count.test.ts`: the forward pass builds the window from
     `tensor.value.bytes()` and asserts the aliasing identity on the tensor view and the window;
     a third test is the negative case (a view's bytes share the parent's ArrayBuffer, a `slice`
     copy has its own and fails that check; `Arena.read` is the copy the counter does see);
     `allocator.realloc` and `ensureCapacity` now record their copies.
  2. The arena and allocator headers name the copy-counter exception (it holds no bytes and no
     pointers; every other call is pure).
- **Check:** `node --test dist/tests/stdlib/memory/copy-count.test.js` -> 3 of 3 pass.
- **Verdict:** **fixed** — package set `implemented` (back to verify). The nits were not
  blockers and were left alone.

## Fixed / not fixed

- WP-4.5.2 — blocker 1, member `bufferView` taken for the constructor: fixed
- WP-4.5.2 — blocker 2, projection parent reported as a temporary: fixed
- WP-4.5.3 — blocker 1, view-ness erased at the call boundary: fixed
- WP-4.5.3 — blocker 2, struct fields accepted a view: fixed
- WP-4.5.4 — blocker 1, vacuous zero-copy assertion: fixed
- WP-4.5.4 — blocker 2, false "no global state" headers: fixed
