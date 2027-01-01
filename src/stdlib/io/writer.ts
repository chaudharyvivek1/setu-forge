/** Setu Forge — the std.io byte writer (WP-4.3.4, "Writer").
 *
 * Plan: `docs/setu-plan/03-stdlib/io.md` — "Streams, readers, writers, buffering and file
 * handles", "Reader, Writer, BufferedReader, copy", error type IoError, "Every function that
 * can fail returns Result, never a panic."
 * The package's scope line: "The matching write side." Its acceptance line: "Round-trip read
 * then write is byte-identical."
 * Work package: WP-4.3.4.
 *
 * What this module is
 * -------------------
 * The write side of the cursor of branch 4.3 (`src/stdlib/io/cursor.ts`): a growable byte
 * buffer with the mirror of the cursor's typed reads, each appending in little-endian order.
 *
 *   write_u8(n)       1 byte                              (writeU8)
 *   write_u16(n)      2 bytes, little-endian              (writeU16)
 *   write_u32(n)      4 bytes, little-endian              (writeU32)
 *   write_u64(n)      8 bytes, little-endian, a bigint    (writeU64)
 *   write_f32(n)      4 bytes, IEEE 754                   (writeF32)
 *   write_f64(n)      8 bytes, IEEE 754                   (writeF64)
 *   write_string(s)   a little-endian u32 byte length, then that many UTF-8 bytes (writeString)
 *   toUint8Array()    a copy of the bytes written so far
 *   length            how many bytes were written
 *   capacity          how many bytes the buffer holds before it grows
 *
 * The byte order is the cursor's: little-endian, the branch mission's order ("typed reads (u8,
 * u32, u64, f32, string) in little-endian order"); io.md fixes no byte order. `write_u64` takes
 * a `bigint` because `read_u64` returns one — a `number` above 2^53 would lose the top bits.
 * `write_string` writes the same shape `read_string` reads: a u32 byte count (not a character
 * count), then the UTF-8 bytes.
 *
 * The Result
 * ----------
 * Nothing here can fail at run time: the buffer grows when it is full, so a write has no "full"
 * error value to return, and the string has no length cap on the write side (the cap belongs to
 * the reader, WP-4.3.3 — `read_string(max_len?)`). A bad argument — a u8 above 255 or below 0, a
 * u32 that is negative or fractional, a negative u64, a capacity that is not a positive integer —
 * is a programming error and is refused with a `RangeError`, the way `Cursor`'s constructor
 * refuses a bad position or limit. A refused write leaves the buffer unchanged: the argument is
 * checked before any byte is appended. The io.md line "Every function that can fail returns
 * Result" is therefore met with nothing that can fail; there is no IoError value in this module.
 * No diagnostic code exists for IO in the 320-code catalogue
 * (docs/setu-plan/02-compiler/diagnostics/INDEX.md).
 *
 * What is not here
 * ----------------
 * The cursor and its reads (WP-4.3.1 - WP-4.3.3), the std.io Reader/BufferedReader/copy layer,
 * flushing to a file handle (`src/stdlib/fs/file.ts`, WP-4.2.1) or to a file
 * (`src/stdlib/fs/read-at.ts`, WP-4.2.3), buffer views and lifetimes (branch 4.5), mmap and the
 * GGUF reader (branch 4.4). Nothing in the compiler calls this module yet.
 */

/** The first capacity of a writer: 64 bytes, enough for the small headers a format starts with. */
export const DEFAULT_WRITER_CAPACITY = 64;

/** A growable byte buffer with the cursor's typed writes, little-endian. */
export class Writer {
  /** The backing buffer; `length` is how much of it is written. */
  private buffer: Uint8Array;
  /** A little-endian view over `buffer`; rebuilt when the buffer grows. */
  private view: DataView;
  /** How many bytes have been written. */
  private written: number;

  /** A writer with `capacity` bytes (default `DEFAULT_WRITER_CAPACITY`, 64). The buffer grows on
   *  its own; the capacity is only the first allocation. A capacity that is not a positive
   *  integer is a RangeError. */
  constructor(capacity: number = DEFAULT_WRITER_CAPACITY) {
    if (!Number.isInteger(capacity) || capacity < 1) {
      throw new RangeError(`Writer: capacity ${String(capacity)} is not a positive integer`);
    }
    this.buffer = new Uint8Array(capacity);
    this.view = new DataView(this.buffer.buffer, this.buffer.byteOffset, this.buffer.byteLength);
    this.written = 0;
  }

  /** How many bytes have been written. */
  get length(): number {
    return this.written;
  }

  /** The same number under the cursor's name: the offset the next write is at. */
  get position(): number {
    return this.written;
  }

  /** How many bytes the buffer holds before it has to grow. */
  get capacity(): number {
    return this.buffer.byteLength;
  }

  /** Make room for `width` more bytes at `written`; the buffer doubles until it fits. */
  private reserve(width: number): void {
    const need = this.written + width;
    if (need <= this.buffer.byteLength) return;
    let size = this.buffer.byteLength;
    while (size < need) size *= 2;
    const grown = new Uint8Array(size);
    grown.set(this.buffer.subarray(0, this.written));
    this.buffer = grown;
    this.view = new DataView(grown.buffer, grown.byteOffset, grown.byteLength);
  }

  /** A copy of the bytes written so far (not the backing buffer, so later writes do not change
   *  a buffer already handed out). */
  toUint8Array(): Uint8Array {
    return this.buffer.slice(0, this.written);
  }

  /** One byte, 0..255. A value outside that range, or a fractional one, is a RangeError. */
  writeU8(value: number): void {
    if (!Number.isInteger(value) || value < 0 || value > 0xff) {
      throw new RangeError(`write_u8: ${String(value)} is not an integer in 0..255`);
    }
    this.reserve(1);
    this.view.setUint8(this.written, value);
    this.written += 1;
  }

  /** The brief's own name for `writeU8`: `write_u8(n)`. */
  write_u8(value: number): void {
    this.writeU8(value);
  }

  /** A little-endian u16, 0..65535. */
  writeU16(value: number): void {
    if (!Number.isInteger(value) || value < 0 || value > 0xffff) {
      throw new RangeError(`write_u16: ${String(value)} is not an integer in 0..65535`);
    }
    this.reserve(2);
    this.view.setUint16(this.written, value, true);
    this.written += 2;
  }

  /** The brief's own name for `writeU16`: `write_u16(n)`. */
  write_u16(value: number): void {
    this.writeU16(value);
  }

  /** A little-endian u32, 0..4294967295. */
  writeU32(value: number): void {
    if (!Number.isInteger(value) || value < 0 || value > 0xffffffff) {
      throw new RangeError(`write_u32: ${String(value)} is not an integer in 0..4294967295`);
    }
    this.reserve(4);
    this.view.setUint32(this.written, value, true);
    this.written += 4;
  }

  /** The brief's own name for `writeU32`: `write_u32(n)`. */
  write_u32(value: number): void {
    this.writeU32(value);
  }

  /** A little-endian u64, 0..2^64-1, as a bigint (the type `read_u64` returns). */
  writeU64(value: bigint): void {
    if (typeof value !== "bigint" || value < 0n || value > 0xffffffffffffffffn) {
      throw new RangeError(`write_u64: ${String(value)} is not a bigint in 0..2^64-1`);
    }
    this.reserve(8);
    this.view.setBigUint64(this.written, value, true);
    this.written += 8;
  }

  /** The brief's own name for `writeU64`: `write_u64(n)`. */
  write_u64(value: bigint): void {
    this.writeU64(value);
  }

  /** A little-endian IEEE 754 f32. */
  writeF32(value: number): void {
    if (typeof value !== "number") {
      throw new RangeError(`write_f32: ${String(value)} is not a number`);
    }
    this.reserve(4);
    this.view.setFloat32(this.written, value, true);
    this.written += 4;
  }

  /** The brief's own name for `writeF32`: `write_f32(n)`. */
  write_f32(value: number): void {
    this.writeF32(value);
  }

  /** A little-endian IEEE 754 f64. */
  writeF64(value: number): void {
    if (typeof value !== "number") {
      throw new RangeError(`write_f64: ${String(value)} is not a number`);
    }
    this.reserve(8);
    this.view.setFloat64(this.written, value, true);
    this.written += 8;
  }

  /** The brief's own name for `writeF64`: `write_f64(n)`. */
  write_f64(value: number): void {
    this.writeF64(value);
  }

  /** A length-prefixed UTF-8 string: a little-endian u32 byte count, then that many bytes of
   *  UTF-8 — the shape `Cursor.read_string` reads. A string whose UTF-8 is longer than a u32
   *  (4 GiB) is a RangeError. */
  writeString(value: string): void {
    if (typeof value !== "string") {
      throw new RangeError(`write_string: ${String(value)} is not a string`);
    }
    const bytes = new TextEncoder().encode(value);
    if (bytes.length > 0xffffffff) {
      throw new RangeError(`write_string: ${bytes.length} bytes do not fit a u32 length prefix`);
    }
    this.reserve(4 + bytes.length);
    this.view.setUint32(this.written, bytes.length, true);
    this.buffer.set(bytes, this.written + 4);
    this.written += 4 + bytes.length;
  }

  /** The brief's own name for `writeString`: `write_string(s)`. */
  write_string(value: string): void {
    this.writeString(value);
  }
}
