/** Setu Forge — the std.io GGUF header parse (WP-4.4.2, "GGUF header parse").
 *
 * Plan: `docs/setu-plan/03-stdlib/io.md` — "Streams, readers, writers, buffering and file
 * handles", error type IoError, "Every function that can fail returns Result, never a panic."
 * `docs/setu-plan/01-language/reference/primitive-types.md` — "int is 64-bit on every target".
 * The package's scope line: "Magic, version, tensor count, metadata count." Its acceptance
 * line: "Matches a reference parser." Work package: WP-4.4.2.
 *
 * What this module is
 * -------------------
 * One call, the header of a GGUF file:
 *
 *   parseHeader(bytes) -> Result<GgufHeader, IoError>
 *
 * The GGUF header is the first 24 bytes of the file, little-endian, in the order the package's
 * scope line names:
 *
 *   0..4    magic              the four ASCII bytes "GGUF"     (GGUF_MAGIC)
 *   4..8    version            u32
 *   8..16   tensor_count       u64
 *   16..24  metadata_kv_count  u64
 *
 * `GgufHeader` is those four fields — `magic` (a 4-character string), `version`, `tensorCount`
 * and `metadataCount` — the "Fields 4" metric of the package. The parse reads through the
 * std.io `Cursor` (`src/stdlib/io/cursor.ts`, WP-4.3.1 - WP-4.3.3), whose typed reads are
 * little-endian, so a file format is parsed with the same cursor std.io already ships: no
 * second cursor, no second byte-order rule.
 *
 * The Result
 * ----------
 * The shape std.fs and std.io use (`src/backend/js/runtime.ts`: `{ tag: "ok", value }`,
 * `{ tag: "err", error }`), and the cursor's own `IoError` — imported from there, not
 * redefined, because the input is bytes in memory and has no path:
 *
 *   { tag: "ok", value: GgufHeader }    the four fields
 *   { tag: "err", error: IoError }      what went wrong, with the byte `position` it failed at
 *
 *   kind "invalid"      the magic is not "GGUF", or a count is above Number.MAX_SAFE_INTEGER
 *                       code "EINVAL", position 0 (or the field's offset)
 *   kind "out-of-range" the buffer is shorter than the header the field needs
 *                       code "EIO", position where the read stopped
 *
 * Nothing here throws. A bad magic, a file cut short inside the header, an empty buffer — each
 * is the err value, never a throw ("Every function that can fail returns Result, never a
 * panic"). There is no diagnostic code for a format error in the 320-code catalogue
 * (docs/setu-plan/02-compiler/diagnostics/INDEX.md); the error type is `IoError` (io.md).
 *
 * The counts
 * ----------
 * `tensor_count` and `metadata_count` are u64 on disk. They are returned as `number`s, the
 * language's 64-bit `int`, so a count above 2^53 (Number.MAX_SAFE_INTEGER) could not be held
 * exactly; such a count is refused with the `invalid` IoError rather than silently rounded. A
 * real file's counts are far below that. `version` is a u32 and always fits.
 *
 * What is not here
 * ----------------
 * The metadata key/value section itself (this package names only its count), the mmap shim
 * (WP-4.4.1) and the cursor (branch 4.3) — both are depended on, not rebuilt here — writing a
 * GGUF file, and the tensor data. The tensor table (WP-4.4.3) and the tensor view (WP-4.4.4)
 * are the two sections below. The
 * input is a `Uint8Array`: a mapping's bytes come from `mapping.bytes()` (WP-4.4.1) and are
 * passed straight in, so no copy of the weights is made here either.
 */
import { Cursor } from "./cursor.js";
import type { IoError, Result } from "./cursor.js";

/** The four magic bytes of a GGUF file. */
export const GGUF_MAGIC = "GGUF";

/** The size of the GGUF header in bytes: 4 (magic) + 4 (version) + 8 + 8 (the two counts). */
export const GGUF_HEADER_SIZE = 24;

/** The four header fields the package names: magic, version, tensor count, metadata count. */
export interface GgufHeader {
  /** The magic: "GGUF" for a GGUF file. */
  readonly magic: string;
  /** The format version, a u32 (3 in the files llama.cpp writes today). */
  readonly version: number;
  /** How many tensors the tensor table holds. */
  readonly tensorCount: number;
  /** How many metadata key/value pairs the metadata section holds. */
  readonly metadataCount: number;
}

function ok<T>(value: T): Result<T, never> {
  return { tag: "ok", value };
}

function err(error: IoError): Result<never, IoError> {
  return { tag: "err", error };
}

/** A u64 count as a `number`, or the invalid IoError when it is above the safe integer range. */
function count(value: bigint, name: string, position: number): Result<number, IoError> {
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) {
    return err({
      kind: "invalid",
      code: "EINVAL",
      position,
      message: `parseHeader: ${name} ${value.toString()} is above the safe integer range (2^53 - 1)`,
    });
  }
  return ok(Number(value));
}

/** Parse the 24-byte GGUF header of `bytes`: magic, version, tensor count, metadata count.
 *  Little-endian; an IoError Result for a bad magic or a buffer cut short, never a throw. */
export function parseHeader(bytes: Uint8Array): Result<GgufHeader, IoError> {
  const cursor = new Cursor(bytes);

  let magic = "";
  for (let i = 0; i < 4; i += 1) {
    const byte = cursor.readU8();
    if (byte.tag === "err") return byte;
    magic += String.fromCharCode(byte.value);
  }
  if (magic !== GGUF_MAGIC) {
    return err({
      kind: "invalid",
      code: "EINVAL",
      position: 0,
      message: `parseHeader: bad magic ${JSON.stringify(magic)} — a GGUF file starts with ${JSON.stringify(GGUF_MAGIC)}`,
    });
  }

  const version = cursor.readU32();
  if (version.tag === "err") return version;

  const tensors = cursor.readU64();
  if (tensors.tag === "err") return tensors;
  const tensorCount = count(tensors.value, "tensor_count", 8);
  if (tensorCount.tag === "err") return tensorCount;

  const metadata = cursor.readU64();
  if (metadata.tag === "err") return metadata;
  const metadataCount = count(metadata.value, "metadata_kv_count", 16);
  if (metadataCount.tag === "err") return metadataCount;

  return ok({
    magic,
    version: version.value,
    tensorCount: tensorCount.value,
    metadataCount: metadataCount.value,
  });
}

// ---------------------------------------------------------------------------------------------
// The tensor table (WP-4.4.3, "Tensor table")
//
// Plan: `docs/setu-plan/03-stdlib/io.md` — IoError, "Every function that can fail returns
// Result, never a panic." The package's scope line: "Name, dims, type, offset for every
// tensor." Its acceptance line: "Count and names match the reference."
//
// The table follows the metadata key/value section the header's `metadata_kv_count` counts.
// Each of the `tensor_count` entries, little-endian:
//
//   name    a GGUF string — a u64 byte length, then that many UTF-8 bytes
//   n_dims  u32 — how many dims follow
//   dims    n_dims × u64
//   type    u32 — the ggml type id as the file stores it (no named enum: the plan defines none)
//   offset  u64 — a byte offset into the file
//
// The cursor's `readString` is the std.io string of WP-4.3.3 (a u32 length prefix), not the
// GGUF string (a u64 length prefix), so a GGUF string is read here from the cursor's own u64
// and byte reads — the same cursor, the same byte order, no second cursor.
// ---------------------------------------------------------------------------------------------

/** One entry of the GGUF tensor table: the package's four fields. */
export interface GgufTensor {
  /** The tensor's name, e.g. "blk.0.attn_q.weight". */
  readonly name: string;
  /** The dimensions, in file order: 4096 × 4096 for a matrix, one entry for a vector. */
  readonly dims: readonly number[];
  /** The ggml type id, as the file stores it (0 = F32, 1 = F16, ...). No named enum: the plan defines none. */
  readonly type: number;
  /** A byte offset into the file. */
  readonly offset: number;
}

/** The tensor table: the count the header promised and its entries, in file order. */
export interface GgufTensorTable {
  /** How many tensors: the header's `tensor_count`. */
  readonly count: number;
  /** The entries, in the order the file lists them. */
  readonly tensors: readonly GgufTensor[];
}

/** The GGUF metadata value types (llama.cpp `gguf.h`), the ids the metadata section uses. */
const GGUF_TYPE_UINT8 = 0;
const GGUF_TYPE_INT8 = 1;
const GGUF_TYPE_UINT16 = 2;
const GGUF_TYPE_INT16 = 3;
const GGUF_TYPE_UINT32 = 4;
const GGUF_TYPE_INT32 = 5;
const GGUF_TYPE_FLOAT32 = 6;
const GGUF_TYPE_BOOL = 7;
const GGUF_TYPE_STRING = 8;
const GGUF_TYPE_ARRAY = 9;
const GGUF_TYPE_UINT64 = 10;
const GGUF_TYPE_INT64 = 11;
const GGUF_TYPE_FLOAT64 = 12;

/** Skip `width` bytes of the cursor: an out-of-range IoError Result when they run past the
 *  limit, never a throw. */
function skipBytes(cursor: Cursor, width: number, what: string): Result<null, IoError> {
  if (width > cursor.remaining) {
    return err({
      kind: "out-of-range",
      code: "EIO",
      position: cursor.position,
      message: `parseTensorTable: ${what} needs ${width} bytes at position ${cursor.position}, past the limit ${cursor.limit}`,
    });
  }
  for (let i = 0; i < width; i += 1) {
    const byte = cursor.readU8();
    if (byte.tag === "err") return byte;
  }
  return ok(null);
}

/** A GGUF string: a little-endian u64 byte length, then that many UTF-8 bytes. A length past
 *  the cursor's limit is an out-of-range IoError Result before anything is allocated for it;
 *  bytes that are not UTF-8 are `invalid`. */
function readGgufString(cursor: Cursor): Result<string, IoError> {
  const start = cursor.position;
  const length = cursor.readU64();
  if (length.tag === "err") return length;
  if (length.value > BigInt(cursor.remaining)) {
    return err({
      kind: "out-of-range",
      code: "EIO",
      position: start,
      message: `parseTensorTable: a string of ${length.value.toString()} bytes at position ${start} is past the limit ${cursor.limit}`,
    });
  }
  const n = Number(length.value);
  const raw = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) {
    const byte = cursor.readU8();
    if (byte.tag === "err") return byte;
    raw[i] = byte.value;
  }
  try {
    return ok(new TextDecoder("utf-8", { fatal: true }).decode(raw));
  } catch {
    return err({
      kind: "invalid",
      code: "EINVAL",
      position: start,
      message: `parseTensorTable: the ${n} bytes of a string at position ${start} are not valid UTF-8`,
    });
  }
}

/** Skip one metadata value of `type` — the metadata section stands between the header and the
 *  tensor table, and only its size matters here. An array is walked element by element; an
 *  unknown type id is `invalid` rather than a guess at its width. A GGUF array holds scalar or
 *  string elements, never arrays, so an ARRAY element type is `invalid` and the elements are
 *  walked in a loop: the depth is bounded by the buffer, not by the JS call stack. */
function skipMetadataValue(cursor: Cursor, type: number): Result<null, IoError> {
  if (type !== GGUF_TYPE_ARRAY) return skipScalarValue(cursor, type);

  const typeAt = cursor.position;
  const elementType = cursor.readU32();
  if (elementType.tag === "err") return elementType;
  if (elementType.value === GGUF_TYPE_ARRAY) {
    return err({
      kind: "invalid",
      code: "EINVAL",
      position: typeAt,
      message: `parseTensorTable: a metadata array at position ${typeAt} has an ARRAY element type; a GGUF array holds scalar or string elements`,
    });
  }
  const at = cursor.position;
  const count = cursor.readU64();
  if (count.tag === "err") return count;
  if (count.value > BigInt(cursor.remaining)) {
    return err({
      kind: "out-of-range",
      code: "EIO",
      position: at,
      message: `parseTensorTable: an array of ${count.value.toString()} elements at position ${at} is past the limit ${cursor.limit}`,
    });
  }
  for (let i = 0; i < Number(count.value); i += 1) {
    const skipped = skipScalarValue(cursor, elementType.value);
    if (skipped.tag === "err") return skipped;
  }
  return ok(null);
}

/** Skip one scalar or string metadata value of `type`: its fixed width, or its GGUF string. An
 *  unknown type id is `invalid` rather than a guess at its width. */
function skipScalarValue(cursor: Cursor, type: number): Result<null, IoError> {
  switch (type) {
    case GGUF_TYPE_UINT8:
    case GGUF_TYPE_INT8:
    case GGUF_TYPE_BOOL:
      return skipBytes(cursor, 1, "a metadata value");
    case GGUF_TYPE_UINT16:
    case GGUF_TYPE_INT16:
      return skipBytes(cursor, 2, "a metadata value");
    case GGUF_TYPE_UINT32:
    case GGUF_TYPE_INT32:
    case GGUF_TYPE_FLOAT32:
      return skipBytes(cursor, 4, "a metadata value");
    case GGUF_TYPE_UINT64:
    case GGUF_TYPE_INT64:
    case GGUF_TYPE_FLOAT64:
      return skipBytes(cursor, 8, "a metadata value");
    case GGUF_TYPE_STRING: {
      const value = readGgufString(cursor);
      return value.tag === "err" ? value : ok(null);
    }
    default:
      return err({
        kind: "invalid",
        code: "EINVAL",
        position: cursor.position,
        message: `parseTensorTable: metadata value type ${type} is not a GGUF value type (0-12)`,
      });
  }
}

/** Parse the GGUF tensor table of `bytes`: the header (WP-4.4.2), the metadata section the
 *  header counts, then `tensor_count` entries of name, dims, type and offset, in file order.
 *  Little-endian, through the std.io cursor; an IoError Result for a table cut short, a
 *  string that is not UTF-8, or an offset past the end of the buffer — never a throw. */
export function parseTensorTable(bytes: Uint8Array): Result<GgufTensorTable, IoError> {
  const header = parseHeader(bytes);
  if (header.tag === "err") return header;

  const cursor = new Cursor(bytes, { position: GGUF_HEADER_SIZE });

  // 1. The metadata key/value section: a string key, a u32 type, then a value of that type.
  for (let i = 0; i < header.value.metadataCount; i += 1) {
    const key = readGgufString(cursor);
    if (key.tag === "err") return key;
    const type = cursor.readU32();
    if (type.tag === "err") return type;
    const skipped = skipMetadataValue(cursor, type.value);
    if (skipped.tag === "err") return skipped;
  }

  // 2. The tensor table: tensor_count entries of name, dims, type, offset.
  const tensors: GgufTensor[] = [];
  for (let i = 0; i < header.value.tensorCount; i += 1) {
    const name = readGgufString(cursor);
    if (name.tag === "err") return name;

    const nDims = cursor.readU32();
    if (nDims.tag === "err") return nDims;

    const dims: number[] = [];
    for (let d = 0; d < nDims.value; d += 1) {
      const dim = cursor.readU64();
      if (dim.tag === "err") return dim;
      if (dim.value > BigInt(Number.MAX_SAFE_INTEGER)) {
        return err({
          kind: "invalid",
          code: "EINVAL",
          position: cursor.position - 8,
          message: `parseTensorTable: dim ${dim.value.toString()} of ${JSON.stringify(name.value)} is above the safe integer range (2^53 - 1)`,
        });
      }
      dims.push(Number(dim.value));
    }

    const type = cursor.readU32();
    if (type.tag === "err") return type;

    const offsetAt = cursor.position;
    const offset = cursor.readU64();
    if (offset.tag === "err") return offset;
    if (offset.value > BigInt(Number.MAX_SAFE_INTEGER)) {
      return err({
        kind: "invalid",
        code: "EINVAL",
        position: offsetAt,
        message: `parseTensorTable: the offset ${offset.value.toString()} of ${JSON.stringify(name.value)} is above the safe integer range (2^53 - 1)`,
      });
    }
    const at = Number(offset.value);
    if (at >= bytes.length) {
      return err({
        kind: "invalid",
        code: "EINVAL",
        position: offsetAt,
        message: `parseTensorTable: tensor ${JSON.stringify(name.value)} has offset ${at}, past the end of the ${bytes.length}-byte buffer`,
      });
    }

    tensors.push({ name: name.value, dims, type: type.value, offset: at });
  }

  return ok({ count: tensors.length, tensors });
}

// ---------------------------------------------------------------------------------------------
// The tensor view (WP-4.4.4, "Tensor view")
//
// Plan: `docs/setu-plan/03-stdlib/io.md` — IoError, "Every function that can fail returns
// Result, never a panic." `docs/setu-plan/01-language/reference/primitive-types.md` — "int is
// 64-bit on every target". The package's scope line: "A typed view over one tensor's bytes."
// Its acceptance line: "A weight read matches the reference value."
//
// One call, the view of one tensor-table entry (WP-4.4.3):
//
//   tensorView(bytes, entry) -> Result<TensorView, IoError>
//
// The view is over the tensor's slice at `entry.offset` in the same buffer — `bytes()` is a
// `subarray` of `bytes`, so no copy of the weights is made. Its `length` is the element count,
// the product of the entry's dims (an empty dims list is the scalar, 1 element), and `read(i)`
// returns element i as a little-endian number at the entry's ggml type:
//
//   type 0  F32   4 bytes, IEEE 754 float32   (GGML_TYPE_F32)
//   type 1  F16   2 bytes, IEEE 754 float16   (GGML_TYPE_F16)
//
// The plan fixes no element-type list, so the two float types a weight is read as are the ones
// this view reads; any other type id (the quantised blocks) is the `invalid` IoError rather
// than a guess at its block layout. Dequantisation is out of scope.
//
// The Result
// ----------
//   { tag: "ok", value: TensorView }   the view over the tensor's bytes
//   { tag: "err", error: IoError }     kind "out-of-range" (EIO) — offset + byte length passes
//                                      the end of the mapping; kind "invalid" (EINVAL) — a
//                                      negative or fractional offset, a type the view does not
//                                      read, or a dim whose product is not a safe integer
//
// Nothing here throws a read failure. An index outside the view in `read(i)` is a programming
// error, refused with the `RangeError` the cursor's constructor also raises.
// ---------------------------------------------------------------------------------------------

/** The ggml type id of an F32 tensor: 4 bytes an element, little-endian. */
export const GGML_TYPE_F32 = 0;

/** The ggml type id of an F16 tensor: 2 bytes an element, little-endian. */
export const GGML_TYPE_F16 = 1;

/** A typed view over one tensor's bytes: its shape, and a read of element i. */
export interface TensorView {
  /** The tensor's name, from its table entry. */
  readonly name: string;
  /** The ggml type id, as the table entry holds it (0 = F32, 1 = F16). */
  readonly type: number;
  /** The dimensions, in file order. */
  readonly dims: readonly number[];
  /** The byte offset of the view in the buffer it was taken from. */
  readonly offset: number;
  /** The number of elements: the product of the dims. */
  readonly length: number;
  /** The bytes an element takes: 4 for F32, 2 for F16. */
  readonly elementSize: number;
  /** The bytes of the view: `length` × `elementSize`. */
  readonly byteLength: number;
  /** Element `index`, little-endian, as a number. A `RangeError` outside 0 .. length-1. */
  read(index: number): number;
  /** The tensor's bytes as a `Uint8Array` over the same buffer — a view, no copy. */
  bytes(): Uint8Array;
}

/** The bytes an element of `type` takes, or null for a type the view does not read. */
function elementSizeOf(type: number): number | null {
  if (type === GGML_TYPE_F32) return 4;
  if (type === GGML_TYPE_F16) return 2;
  return null;
}

/** A little-endian IEEE 754 float16 bit pattern as a number. */
function halfToFloat(bits: number): number {
  const sign = (bits & 0x8000) === 0 ? 1 : -1;
  const exponent = (bits >> 10) & 0x1f;
  const mantissa = bits & 0x3ff;
  if (exponent === 0) return sign * mantissa * 2 ** -24;
  if (exponent === 31) return mantissa === 0 ? sign * Infinity : Number.NaN;
  return sign * (1 + mantissa / 1024) * 2 ** (exponent - 15);
}

/** The element count of a tensor: the product of its dims, 1 for an empty dims list.
 *  Null when a dim is negative or the product is above the safe integer range. */
function elementCount(dims: readonly number[]): number | null {
  let count = 1;
  for (const dim of dims) {
    if (!Number.isSafeInteger(dim) || dim < 0) return null;
    count *= dim;
    if (!Number.isSafeInteger(count)) return null;
  }
  return count;
}

/** Take the typed view over the tensor of `bytes` that the table entry `entry` describes:
 *  `entry.offset` for `length` elements at `entry.type`, over the same buffer (no copy of the
 *  weights). An IoError Result for a view that passes the end of the mapping or a type the
 *  view does not read — never a throw. */
export function tensorView(bytes: Uint8Array, entry: GgufTensor): Result<TensorView, IoError> {
  const { name, type, dims, offset } = entry;

  if (!Number.isSafeInteger(offset) || offset < 0) {
    return err({
      kind: "invalid",
      code: "EINVAL",
      position: 0,
      message: `tensorView: tensor ${JSON.stringify(name)} has offset ${offset}, which is not a byte offset`,
    });
  }

  const elementSize = elementSizeOf(type);
  if (elementSize === null) {
    return err({
      kind: "invalid",
      code: "EINVAL",
      position: offset,
      message: `tensorView: tensor ${JSON.stringify(name)} has type ${type}, which this view does not read (0 = F32, 1 = F16)`,
    });
  }

  const length = elementCount(dims);
  if (length === null) {
    return err({
      kind: "invalid",
      code: "EINVAL",
      position: offset,
      message: `tensorView: tensor ${JSON.stringify(name)} has dims ${JSON.stringify(dims)}, which do not give a safe element count`,
    });
  }

  const byteLength = length * elementSize;
  if (offset + byteLength > bytes.length) {
    return err({
      kind: "out-of-range",
      code: "EIO",
      position: offset,
      message: `tensorView: tensor ${JSON.stringify(name)} spans ${byteLength} bytes at offset ${offset}, past the end of the ${bytes.length}-byte buffer`,
    });
  }

  // The view over the same memory: a DataView on the buffer's own bytes at the tensor's
  // offset, and a subarray for `bytes()` — neither copies the weights.
  const data = new DataView(bytes.buffer, bytes.byteOffset + offset, byteLength);

  return ok<TensorView>({
    name,
    type,
    dims: [...dims],
    offset,
    length,
    elementSize,
    byteLength,
    read(index: number): number {
      if (!Number.isInteger(index) || index < 0 || index >= length) {
        throw new RangeError(
          `tensorView: index ${index} is outside the ${length}-element view of tensor ${JSON.stringify(name)}`,
        );
      }
      return type === GGML_TYPE_F32
        ? data.getFloat32(index * 4, true)
        : halfToFloat(data.getUint16(index * 2, true));
    },
    bytes(): Uint8Array {
      return bytes.subarray(offset, offset + byteLength);
    },
  });
}
