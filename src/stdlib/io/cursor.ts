/** Setu Forge — the std.io byte cursor (WP-4.3.1, "Byte cursor").
 *
 * Plan: `docs/setu-plan/03-stdlib/io.md` — "Streams, readers, writers, buffering and file
 * handles", error type IoError, "Every function that can fail returns Result, never a panic."
 * The package's scope line: "A cursor with position, limit and a read_u8." Its acceptance line:
 * "Position advances by one."
 * Work package: WP-4.3.1.
 *
 * What this module is
 * -------------------
 * A cursor over bytes: a position in an in-memory `Uint8Array`, a limit it may not read past,
 * and the reads of branch 4.3 that move the position forward.
 *
 *   position   where the next read is (a byte offset into the buffer, 0 at the start)
 *   limit      the first byte the cursor may not read; the buffer's length by default
 *   remaining  limit - position
 *   read_u8()  the byte at `position`; position advances by one
 *
 * The cursor is a class with a private position and getters for the three numbers, so `position`
 * cannot be set to a value the cursor did not reach by reading. `readU8` is the same call under
 * the camelCase name the other stdlib modules use; `read_u8` is the brief's own spelling.
 *
 * The Result
 * ----------
 * The shape the JS runtime and std.fs use (`src/backend/js/runtime.ts`: `{ tag: "ok", value }`,
 * `{ tag: "err", error }`), so a Setu `Result[int, IoError]` value is this value:
 *
 *   { tag: "ok", value: number }     the byte
 *   { tag: "err", error: IoError }   the read past the limit
 *
 * Nothing here throws a read failure. A read at or past the limit is the error value, the
 * position does not move, and the caller can decide whether it was the end of the input or a
 * malformed one. A bad argument to the constructor (a position past the limit, a negative or
 * fractional position or limit) is a programming error and is refused with a `RangeError`.
 *
 * The IoError of the cursor is `{ kind, code, position, message }`:
 *   kind "out-of-range"  the read would pass the limit          code "EIO"
 *   kind "invalid"       a bad argument                         code "EINVAL"
 * The cursor has no path, so the field that names the source is the byte `position`, not a path
 * as in `src/stdlib/fs/read-at.ts`. There is no diagnostic code for IO in the 320-code
 * catalogue (docs/setu-plan/02-compiler/diagnostics/INDEX.md); the error type is IoError (io.md).
 *
 * The typed reads (WP-4.3.2, "Typed reads")
 * ------------------------------------------
 * The same cursor reads the fixed-width little-endian values of the package's scope line, each
 * advancing `position` by its width:
 *
 *   read_u16()  -> Result<number>   2 bytes, little-endian   (readU16)
 *   read_u32()  -> Result<number>   4 bytes, little-endian   (readU32)
 *   read_u64()  -> Result<bigint>   8 bytes, little-endian   (readU64)
 *   read_f32()  -> Result<number>   4 bytes, IEEE 754        (readF32)
 *   read_f64()  -> Result<number>   8 bytes, IEEE 754        (readF64)
 *
 * A read that would pass the limit is the IoError Result (`kind: "out-of-range"`) and position
 * does not move. The byte order is little-endian (the seed's branch mission: "typed reads (u8,
 * u32, u64, f32, string) in little-endian order, so a file format can be parsed in Setu");
 * io.md fixes no byte order. `read_u64` returns a `bigint` because the language's `int` is
 * 64-bit and primitive-types.md says "a wider value needs bigint and a target that has it" — a
 * `number` would lose the top bits of a value above 2^53. The smaller widths are `number`s.
 *
 * The string read (WP-4.3.3, "String read")
 * -----------------------------------------
 * The package's scope line is "Length-prefixed string with a length cap" and its acceptance line
 * "A 10 MB claim is rejected". `read_string(max_len?)` reads a little-endian u32 length prefix
 * (a byte count — the same little-endian order as the typed reads), refuses a length above the
 * cap, then reads that many bytes and decodes them as UTF-8:
 *
 *   read_string(max_len = DEFAULT_STRING_MAX_LENGTH) -> Result<string>
 *
 * The default cap is `DEFAULT_STRING_MAX_LENGTH` (1 MiB, 1,048,576 bytes), well below the 10 MB
 * claim the acceptance line rejects. A claim above the cap is an IoError Result
 * (`kind: "out-of-range"`, `code: "EIO"`) returned before any buffer is allocated for it; a
 * claim that runs past the limit is the same kind; bytes that are not valid UTF-8 are
 * `kind: "invalid"` (`code: "EINVAL"`). On every failure `position` does not move — the prefix
 * is only consumed when the whole string was read. The UTF-8 decode is strict (`TextDecoder` with
 * `fatal: true`), so a malformed sequence is an error value and not a replacement character.
 * `readString` is the same call under the camelCase name.
 *
 * What is not here
 * ----------------
 * The write side (WP-4.3.4), the std.io Reader/Writer/BufferedReader/copy layer, buffer views
 * and lifetimes (branch 4.5), mmap and the GGUF reader (branch 4.4), and read_at
 * (`src/stdlib/fs/read-at.ts`, WP-4.2.3) — a cursor over bytes already in memory needs no file
 * handle. Nothing in the compiler calls this module yet.
 */

/** The Result shape of the Setu runtime: `{ tag: "ok", value }` or `{ tag: "err", error }`. */
export type Result<T, E> =
  | { readonly tag: "ok"; readonly value: T }
  | { readonly tag: "err"; readonly error: E };

/** What kind of IO failure an IoError is. */
export type IoErrorKind = "out-of-range" | "invalid";

/** The default length cap of `read_string`: 1 MiB (1,048,576 bytes), below the 10 MB claim the
 *  WP-4.3.3 acceptance line rejects. */
export const DEFAULT_STRING_MAX_LENGTH = 1024 * 1024;

/** The error value of the cursor: what failed, the system code, the byte position, a message. */
export interface IoError {
  readonly kind: IoErrorKind;
  /** "EIO" for a read past the limit, "EINVAL" for a bad argument. */
  readonly code: string;
  /** The byte position the cursor was at when the call failed. */
  readonly position: number;
  readonly message: string;
}

function ok<T>(value: T): Result<T, never> {
  return { tag: "ok", value };
}

function err(error: IoError): Result<never, IoError> {
  return { tag: "err", error };
}

/** The options a cursor takes. Every field is optional; the defaults are position 0 and the
 *  buffer's length as the limit. */
export interface CursorOptions {
  /** Where the first read is. Default 0. */
  readonly position?: number;
  /** The first byte the cursor may not read. Default (and at most) the buffer's length. */
  readonly limit?: number;
}

/** A cursor over bytes: a position, a limit and the reads that advance it. */
export class Cursor {
  /** The bytes the cursor reads; never modified by the cursor. */
  readonly bytes: Uint8Array;
  private readonly lim: number;
  private pos: number;
  /** A little-endian view of `bytes` for the typed reads; never used to write. */
  private readonly view: DataView;

  /** A cursor over `bytes`, starting at `options.position` (0) and stopping at
   *  `options.limit` (the buffer's length). A limit past the buffer is the buffer's length.
   *  A position past the limit, or a negative or fractional position or limit, is a RangeError. */
  constructor(bytes: Uint8Array, options: CursorOptions = {}) {
    const limit = options.limit ?? bytes.length;
    const position = options.position ?? 0;
    if (!Number.isInteger(limit) || limit < 0) {
      throw new RangeError(`Cursor: limit ${String(limit)} is not a non-negative integer`);
    }
    if (!Number.isInteger(position) || position < 0) {
      throw new RangeError(`Cursor: position ${String(position)} is not a non-negative integer`);
    }
    const capped = Math.min(limit, bytes.length);
    if (position > capped) {
      throw new RangeError(
        `Cursor: position ${position} is past the limit ${capped} of the ${bytes.length}-byte buffer`,
      );
    }
    this.bytes = bytes;
    this.lim = capped;
    this.pos = position;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  /** Where the next read is: a byte offset into the buffer. */
  get position(): number {
    return this.pos;
  }

  /** The first byte the cursor may not read. */
  get limit(): number {
    return this.lim;
  }

  /** How many bytes are left before the limit. */
  get remaining(): number {
    return this.lim - this.pos;
  }

  /** The byte at `position`, and position advances by one. A read at the limit is an IoError
   *  Result (`kind: "out-of-range"`, `code: "EIO"`) and position does not move. */
  readU8(): Result<number, IoError> {
    if (this.pos >= this.lim) {
      return err({
        kind: "out-of-range",
        code: "EIO",
        position: this.pos,
        message: `read_u8: position ${this.pos} is at the limit ${this.lim} — read past the limit`,
      });
    }
    const value = this.bytes[this.pos] ?? 0;
    this.pos += 1;
    return ok(value);
  }

  /** The brief's own name for `readU8`: `read_u8()`. */
  read_u8(): Result<number, IoError> {
    return this.readU8();
  }

  /** The offset of the next `width` bytes, and position advances by `width`; or the IoError of
   *  a read that would pass the limit, position unchanged. */
  private take(width: number, name: string): Result<number, IoError> {
    if (this.pos + width > this.lim) {
      return err({
        kind: "out-of-range",
        code: "EIO",
        position: this.pos,
        message: `${name}: a ${width}-byte read at position ${this.pos} is past the limit ${this.lim}`,
      });
    }
    const at = this.pos;
    this.pos += width;
    return ok(at);
  }

  /** A little-endian u16, and position advances by 2. */
  readU16(): Result<number, IoError> {
    const at = this.take(2, "read_u16");
    if (at.tag === "err") return at;
    return ok(this.view.getUint16(at.value, true));
  }

  /** The brief's own name for `readU16`: `read_u16()`. */
  read_u16(): Result<number, IoError> {
    return this.readU16();
  }

  /** A little-endian u32, and position advances by 4. */
  readU32(): Result<number, IoError> {
    const at = this.take(4, "read_u32");
    if (at.tag === "err") return at;
    return ok(this.view.getUint32(at.value, true));
  }

  /** The brief's own name for `readU32`: `read_u32()`. */
  read_u32(): Result<number, IoError> {
    return this.readU32();
  }

  /** A little-endian u64 as a bigint, and position advances by 8. */
  readU64(): Result<bigint, IoError> {
    const at = this.take(8, "read_u64");
    if (at.tag === "err") return at;
    return ok(this.view.getBigUint64(at.value, true));
  }

  /** The brief's own name for `readU64`: `read_u64()`. */
  read_u64(): Result<bigint, IoError> {
    return this.readU64();
  }

  /** A little-endian IEEE 754 f32, and position advances by 4. */
  readF32(): Result<number, IoError> {
    const at = this.take(4, "read_f32");
    if (at.tag === "err") return at;
    return ok(this.view.getFloat32(at.value, true));
  }

  /** The brief's own name for `readF32`: `read_f32()`. */
  read_f32(): Result<number, IoError> {
    return this.readF32();
  }

  /** A little-endian IEEE 754 f64, and position advances by 8. */
  readF64(): Result<number, IoError> {
    const at = this.take(8, "read_f64");
    if (at.tag === "err") return at;
    return ok(this.view.getFloat64(at.value, true));
  }

  /** The brief's own name for `readF64`: `read_f64()`. */
  read_f64(): Result<number, IoError> {
    return this.readF64();
  }

  /** A length-prefixed UTF-8 string: a little-endian u32 byte length, then that many bytes of
   *  UTF-8, and position advances past both.
   *
   *  A claimed length above `maxLen` (default `DEFAULT_STRING_MAX_LENGTH`, 1 MiB) is refused
   *  before anything is allocated for it; a claim that runs past the limit is refused too; bytes
   *  that are not valid UTF-8 are `kind: "invalid"`. Every failure is an IoError Result and
   *  position does not move. */
  readString(maxLen: number = DEFAULT_STRING_MAX_LENGTH): Result<string, IoError> {
    if (!Number.isInteger(maxLen) || maxLen < 0) {
      return err({
        kind: "invalid",
        code: "EINVAL",
        position: this.pos,
        message: `read_string: the length cap ${String(maxLen)} is not a non-negative integer`,
      });
    }
    if (this.pos + 4 > this.lim) {
      return err({
        kind: "out-of-range",
        code: "EIO",
        position: this.pos,
        message: `read_string: the 4-byte length prefix at position ${this.pos} is past the limit ${this.lim}`,
      });
    }
    const length = this.view.getUint32(this.pos, true);
    if (length > maxLen) {
      return err({
        kind: "out-of-range",
        code: "EIO",
        position: this.pos,
        message: `read_string: the length prefix claims ${length} bytes, above the length cap ${maxLen}`,
      });
    }
    const start = this.pos + 4;
    if (start + length > this.lim) {
      return err({
        kind: "out-of-range",
        code: "EIO",
        position: this.pos,
        message: `read_string: the length prefix claims ${length} bytes at position ${start}, past the limit ${this.lim}`,
      });
    }
    const bytes = this.bytes.subarray(start, start + length);
    let text: string;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      return err({
        kind: "invalid",
        code: "EINVAL",
        position: this.pos,
        message: `read_string: the ${length} bytes at position ${start} are not valid UTF-8`,
      });
    }
    this.pos = start + length;
    return ok(text);
  }

  /** The brief's own name for `readString`: `read_string(max_len?)`. */
  read_string(maxLen?: number): Result<string, IoError> {
    return this.readString(maxLen);
  }
}
