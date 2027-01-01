/** WP-4.5.2 acceptance test — the borrow rules for a buffer view.
 *
 * Plan: `ops/ROADMAP-PHASE-4-5.md` — branch 4.5 "Buffer views and lifetime safety", risk high.
 * `docs/setu-plan/02-compiler/passes/borrow-checker.md`: "Checks that references do not outlive
 * their owners and that mutation is exclusive." — "A reference is used after the value it points
 * to is dropped." (`diagnostics/E6001.md`), "Move, double move, borrow outlives owner" (T-012).
 * The package's scope line: "A view cannot outlive its owner; checked." Its acceptance line:
 * "An escaping view reports." The branch mission (seed): "Views that borrow a slice of a mapping
 * or an arena and cannot outlive it, so a kernel can read weights with no copy and no unsafe
 * code."
 * Work package: WP-4.5.2 (borrow rules).
 *
 * A `buffer_view` (WP-4.5.1, `bufferView(parent, offset, length)` in
 * `src/stdlib/memory/view.ts`) is a borrow of its parent: the view reads the parent's bytes and
 * cannot outlive it. The borrow checker treats the call as a shared borrow of the parent place,
 * so the existing borrow rules apply to a view unchanged, and a view that outlives its owner is
 * E6001 — "Borrow outlives its owner", the code and the wording already in the pass.
 *
 * The four cases of the acceptance test ("Cases 4"):
 *   1. a view read inside its owner's block is accepted;
 *   2. a view returned from the function that owns the parent reports E6001;
 *   3. a view bound outside the owner's block reports E6001;
 *   4. a view used after the owner is dropped reports E6001 — the owner's block has ended, and
 *      the parent is a temporary that was dropped at the end of the statement that made the view.
 *
 * Sections of the test:
 *   - "borrow rules: an escaping view reports" — the acceptance test, the four cases;
 *   - "borrow rules: a view is a shared borrow of its parent" — what follows from the same rule:
 *     a mutation while a view is live is E6002, a move of a viewed parent is E6005, and a view
 *     of a parameter may be returned (as a borrow of a parameter may).
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { checkOwnershipSource } from "../../src/ownership/check.js";
import type { OwnershipDiagnosticCode } from "../../src/ownership/check.js";

/** A type that owns its value and a name for a view of one. */
const PRELUDE = `struct Buffer {
  size: int,
}

type View = Buffer
`;

/** Check one source text that starts with the shared prelude. */
function check(body: string) {
  return checkOwnershipSource(`${PRELUDE}\n${body}\n`);
}

/** The codes of the ownership diagnostics, in the order the pass reports them. */
function codes(result: ReturnType<typeof check>): OwnershipDiagnosticCode[] {
  return result.diagnostics.map((d) => d.code);
}

test("borrow rules: an escaping view reports", () => {
  // (1) A view read inside its owner's block is accepted: the view ends with the block that
  // declares it, before the parent does.
  const inside = check(`fn main() -> unit {
  let a: Buffer = Buffer.new()
  if true {
    let v = bufferView(a, 0, 8)
    print(v.byteAt(0))
  }
  print(a.size)
}`);
  assert.deepEqual(codes(inside), []);
  assert.equal(inside.functions[0]?.borrows, 1, "the view is a borrow of its parent");

  // (2) A view returned from the function that owns the parent reports E6001 — through a
  // binding, and directly from the call.
  const viaBinding = check(`fn leak() -> View {
  let a: Buffer = Buffer.new()
  let v = bufferView(a, 0, 8)
  return v
}`);
  assert.deepEqual(codes(viaBinding), ["E6001"]);
  assert.equal(
    viaBinding.diagnostics[0]?.detail,
    "`a` is borrowed in `leak` and the borrow is returned through `v`, but `a` is a local of `leak`.",
  );

  const direct = check(`fn leak() -> View {
  let a: Buffer = Buffer.new()
  return bufferView(a, 0, 8)
}`);
  assert.deepEqual(codes(direct), ["E6001"]);
  assert.equal(
    direct.diagnostics[0]?.detail,
    "`a` is borrowed in `leak` and the borrow is returned, but `a` is a local of `leak`.",
  );

  // (3) A view bound outside the owner's block reports E6001: `v` outlives `a`.
  const bound = check(`fn main() -> unit {
  let mut v: View = Buffer.new()
  if true {
    let a: Buffer = Buffer.new()
    v = bufferView(a, 0, 8)
  }
  print(v)
}`);
  assert.deepEqual(codes(bound), ["E6001"]);
  assert.equal(
    bound.diagnostics[0]?.detail,
    "`v` holds a borrow of `a` in `main` after `a`'s block ends.",
  );

  // (4) A view used after the owner is dropped reports E6001. Two shapes of "dropped": the
  // owner's block has ended and the view is read after it, and the parent is a temporary that
  // was dropped at the end of the statement that made the view.
  const usedAfterBlock = check(`fn main() -> unit {
  let mut v: View = Buffer.new()
  if true {
    let a: Buffer = Buffer.new()
    v = bufferView(a, 0, 8)
  }
  let x = v.byteAt(0)
  print(x)
}`);
  assert.deepEqual(codes(usedAfterBlock), ["E6001"]);

  const ofTemporary = check(`fn main() -> unit {
  let v = bufferView(Buffer.new(), 0, 8)
  print(v.byteAt(0))
}`);
  assert.deepEqual(codes(ofTemporary), ["E6001"]);
  assert.equal(
    ofTemporary.diagnostics[0]?.detail,
    "the view in `main` is taken of a temporary, which is dropped at the end of the statement.",
  );
});

test("borrow rules: a view is a shared borrow of its parent", () => {
  // A mutation of the parent while a view of it is live is E6002 — mutation is exclusive.
  const mutate = check(`fn main() -> unit {
  let mut a: Buffer = Buffer.new()
  let v = bufferView(a, 0, 8)
  a.size = 4
  print(v.byteAt(0))
}`);
  assert.deepEqual(codes(mutate), ["E6002"]);
  assert.equal(
    mutate.diagnostics[0]?.detail,
    "`a` is assigned in `main` while `v` holds a shared borrow of it.",
  );

  // Moving the parent while a view of it is live is E6005.
  const move = check(`fn main() -> unit {
  let a: Buffer = Buffer.new()
  let v = bufferView(a, 0, 8)
  let b = a
  print(v.byteAt(0))
  print(b.size)
}`);
  assert.deepEqual(codes(move), ["E6005"]);
  assert.equal(
    move.diagnostics[0]?.detail,
    "`a` is moved in `main` while `v` holds a shared borrow of it.",
  );

  // A view of a parameter may be returned: the caller owns the parent, as for a borrow.
  const fromParam = check(`fn first(p: Buffer) -> View {
  return bufferView(p, 0, 8)
}`);
  assert.deepEqual(codes(fromParam), []);

  // Two views of one parent are two shared borrows of it, and both are accepted.
  const two = check(`fn main() -> unit {
  let a: Buffer = Buffer.new()
  let v = bufferView(a, 0, 8)
  let w = bufferView(a, 8, 8)
  print(v.byteAt(0))
  print(w.byteAt(0))
}`);
  assert.deepEqual(codes(two), []);
  assert.equal(two.functions[0]?.borrows, 2);
});

test("borrow rules: only std.memory.bufferView is the view constructor", () => {
  // A method named `bufferView` on some other receiver is an ordinary call: no borrow.
  const other = check(`struct Holder {
  memory: Buffer
}

fn main() -> unit {
  let mut a: Buffer = Buffer.new()
  let x: Holder = Holder.new()
  let v = x.memory.bufferView(a, 0, 8)
  a.size = 4
  print(v)
}`);
  assert.deepEqual(codes(other), []);
  assert.equal(other.functions[0]?.borrows, 0);

  // `std.bufferView` is not the module path either.
  const bareStd = check(`fn main() -> unit {
  let mut a: Buffer = Buffer.new()
  let v = std.bufferView(a, 0, 8)
  a.size = 4
  print(v)
}`);
  assert.deepEqual(codes(bareStd), []);
  assert.equal(bareStd.functions[0]?.borrows, 0);

  // The qualified `std.memory.bufferView` is the constructor: the view is a borrow of `a`.
  const qualified = check(`fn main() -> unit {
  let mut a: Buffer = Buffer.new()
  let v = std.memory.bufferView(a, 0, 8)
  a.size = 4
  print(v)
}`);
  assert.deepEqual(codes(qualified), ["E6002"]);
  assert.equal(qualified.functions[0]?.borrows, 1);
});
