/** Setu Forge — the std.memory buffer view (WP-4.5.1, "View type").
 *
 * Plan: `ops/ROADMAP-PHASE-4-5.md` — branch 4.5 (WP-4.5.1 - WP-4.5.4). The package's scope line:
 * "buffer_view[T] with offset and length." Its acceptance line: "A view reads the parent's
 * bytes." The branch mission (seed): "Views that borrow a slice of a mapping or an arena and
 * cannot outlive it, so a kernel can read weights with no copy and no unsafe code."
 * `docs/setu-plan/02-compiler/passes/borrow-checker.md`: "Checks that references do not outlive
 * their owners and that mutation is exclusive."
 * Work package: WP-4.5.1.
 *
 * What this module is
 * -------------------
 * One call, the window on a parent buffer:
 *
 *   bufferView(parent, offset, length) -> BufferView
 *
 * A `BufferView` is a `Uint8Array` parent (the arena buffer of `src/stdlib/memory/arena.ts`, a
 * mapping of `src/stdlib/io/mmap.ts`, a file read into memory) and a byte offset and length into
 * it. It reads the parent's bytes through that window and nothing else:
 *
 *   view.offset       the byte offset the view starts at in the parent
 *   view.length       the number of bytes in the window
 *   view.parentLength the size of the parent it was taken from
 *   view.byteAt(i)    the parent's byte at `offset + i`
 *   view.bytes()      the parent's bytes of the window, as a `Readonly<Uint8Array>` subarray — no copy
 *
 * There is no write path in the view's API: the view object carries no `write` and no `set`, it
 * is frozen, the module exports no function that writes into a view or a buffer, and `bytes()`
 * is typed `Readonly<Uint8Array>`, so a write through it is a type error. A kernel reads weights
 * through a view; mutation is exclusive to the owner ("mutation is exclusive").
 *
 * No copy
 * -------
 * `bytes()` is `parent.subarray(offset, offset + length)`: the same `ArrayBuffer` as the parent,
 * so a write to the parent is visible through the view at once. The view is a window, not a
 * snapshot. The read-only guarantee is the type — `bytes()` hands out a `Readonly<Uint8Array>` —
 * and the storage is still the parent's own: a caller who reaches `.buffer` can write it.
 * Forbidding that is the borrow checker's job, not this module's.
 *
 * The checks
 * ----------
 * There is no diagnostic code for a view in the 320-code catalogue, so a refused call throws a
 * `RangeError` with a message and no view is made — never a clamp: an `offset` or a `length`
 * that is not a non-negative integer, a `parent` that is not a `Uint8Array`, and a window that
 * would run past the parent's end (`offset + length > parent.length`). A zero-length view at the
 * parent's end is legal; a `byteAt` index outside `0 .. length - 1` is refused the same way.
 *
 * What is not here
 * ----------------
 * The lifetime rule that a view cannot outlive its owner (WP-4.5.2) and the escape cases
 * (WP-4.5.3) are the borrow checker's, not this module's: nothing here holds an owner reference
 * and nothing here runs at compile time. `src/types/types.ts` is not touched — the plan fixes no
 * `Type` kind for a view, so `buffer_view[T]` is a stdlib object, as the tensor view of
 * WP-4.4.4 (`src/stdlib/io/gguf.ts`, `tensorView`) is. The element type `T` is not read here:
 * the view is over bytes. The arena (WP-4.1.2), the mapping (WP-4.4.1) and the tensor view
 * (WP-4.4.4) are not touched.
 *
 * Determinism and purity
 * ----------------------
 * No I/O, no clock, no randomness, no global state: the same parent and the same offset and
 * length give a view that reads the same bytes.
 */

/** A read-only window of `length` bytes at `offset` into a parent buffer. */
export interface BufferView {
  /** The byte offset the view starts at in the parent. */
  readonly offset: number;
  /** The number of bytes in the window. */
  readonly length: number;
  /** The size of the parent buffer the view was taken from. */
  readonly parentLength: number;
  /** The parent's byte at `offset + index`. A `RangeError` outside 0 .. length - 1. */
  byteAt(index: number): number;
  /** The parent's bytes of the window as a `Readonly<Uint8Array>` subarray — a window, no copy. */
  bytes(): Readonly<Uint8Array>;
}

/** A read-only view of `length` bytes at `offset` into `parent`: the buffer view of WP-4.5.1.
 *  An offset or length past the parent's end is a `RangeError`, never a clamp. */
export function bufferView(parent: Uint8Array, offset: number, length: number): BufferView {
  if (!(parent instanceof Uint8Array)) {
    throw new RangeError("buffer_view: the parent must be a Uint8Array");
  }
  if (!Number.isInteger(offset) || offset < 0) {
    throw new RangeError(`buffer_view: an offset must be a non-negative integer (got ${offset})`);
  }
  if (!Number.isInteger(length) || length < 0) {
    throw new RangeError(`buffer_view: a length must be a non-negative integer (got ${length})`);
  }
  if (offset + length > parent.length) {
    throw new RangeError(
      `buffer_view: a view of ${length} bytes at ${offset} runs past the end of the ${parent.length}-byte parent`,
    );
  }

  const view: BufferView = {
    offset,
    length,
    parentLength: parent.length,
    byteAt(index: number): number {
      if (!Number.isInteger(index) || index < 0 || index >= length) {
        throw new RangeError(`buffer_view: a byte index must be an integer in 0 .. ${length - 1} (got ${index})`);
      }
      return parent[offset + index]!;
    },
    bytes(): Readonly<Uint8Array> {
      return parent.subarray(offset, offset + length);
    },
  };
  return Object.freeze(view);
}
