/** Setu compiler — the WASM runtime: linear memory, the bump allocator and the helpers the
 *  emitted module calls (WP-093).
 *
 * The WASM backend targets a linear-memory module (BACK-015: "Emits a linear-memory module with a
 * small runtime for strings and lists"). This file is that runtime, as WebAssembly Text format
 * (.wat) lines that the emitter places in the module, plus the names and the memory layout the
 * emitter and the runtime agree on.
 *
 * ## Why a string of .wat and not TypeScript
 *
 * The runtime is *emitted text*, not compiler code: the compiler never imports it, the emitted
 * module does. Keeping it as text keeps the emitted module a single self-contained .wat file and
 * keeps the shim free of any dependency on the compiler's own module graph. The same choice the
 * JavaScript backend makes for its runtime shim (`src/backend/js/runtime.ts`).
 *
 * ## The memory layout
 *
 * One linear memory, one bump pointer, no garbage collector (there is no free, as in the plan's
 * "linear memory" target):
 *
 *   byte 0 .. 7            reserved, so that address 0 is never a live pointer
 *   DATA_BASE .. heapBase  the string constants of the module, one record each
 *   heapBase ..            every allocation, bump-allocated by $__setu_alloc, 8-byte aligned
 *
 * A string is an i32 pointer to a record:
 *
 *   +0   i32  the byte length of the string (not counting this header)
 *   +4   the bytes of the string, UTF-8, padded with zeroes to a multiple of 4
 *
 * A struct value is an i32 pointer to its fields, in declaration order, each aligned to its own
 * size (an int and a float are 8 bytes, a bool, a string and a struct pointer are 4). A list
 * would be an i32 pointer to `[len:i32][elements...]`; this work package emits no list value, so
 * the layout is recorded here and nothing writes it yet.
 *
 * ## The helpers
 *
 *   $__setu_alloc(size) -> ptr     the bump allocator: returns the old heap pointer and advances
 *                                  it by `size` rounded up to 8 bytes
 *   $__setu_str_eq(a, b) -> i32    structural equality of two string records (Setu `==` on a
 *                                  string; a pointer comparison alone would miss two equal
 *                                  constants in two places)
 *   $__setu_call_indirect(index, a0, a1, a2, a3) -> i64
 *                                  the table dispatch of the plan's feature matrix ("dynamic
 *                                  dispatch: table dispatch"): a call through the module's
 *                                  function table, under one uniform signature
 *
 * ## The host imports
 *
 * `print` is the one built-in the emitter lowers, and it lowers to a host function of the `env`
 * module, one per value type, because a WASM module has no I/O of its own: the host writes the
 * value, and for a string reads the length header and the bytes at the pointer. The imports are
 * emitted only when the module calls `print`.
 *
 * ## What this runtime is not
 *
 * No allocator that frees, no bounds check on a load (a WASM trap is the plan's "exceptions: trap
 * plus Result"), no list or Option helpers, no WASI. The stdlib and the WASI preview 2 surface are
 * a later work package; `src/backend/wasm/emit.ts` reports every construct they would cover.
 *
 * Plan: BACK-015 (WebAssembly backend), PASS-035 (runtime shim selector), WP-093.
 */

/** The size of one WebAssembly memory page, in bytes. */
export const WASM_PAGE_BYTES = 65536;

/** The first byte a string record may occupy. Bytes 0..7 stay reserved so that address 0 is never
 *  a live pointer (a null pointer is how the emitted code spells "no string"). */
export const DATA_BASE = 8;

/** The size of a string record's header: the i32 length that precedes the bytes. */
export const STRING_HEADER_BYTES = 4;

/** The global that holds the bump pointer. */
export const HEAP_GLOBAL = "$__setu_heap";

/** The bump allocator. */
export const ALLOC_FUNC = "$__setu_alloc";

/** Structural equality of two string records. */
export const STR_EQUAL_FUNC = "$__setu_str_eq";

/** The module's function table (the plan's "dynamic dispatch: table dispatch"). */
export const TABLE_NAME = "$__setu_table";

/** The signature every entry of the table is called under. */
export const INDIRECT_SIG = "$__setu_fn_sig";

/** The table-dispatch helper: `call_indirect` under `INDIRECT_SIG`. */
export const CALL_INDIRECT_FUNC = "$__setu_call_indirect";

/** The host function that writes an int (`i64`). */
export const PRINT_I64 = "$__setu_print_i64";

/** The host function that writes a bool (`i32`, printed `true`/`false` as every other backend's
 *  runtime shim prints it — printing `1`/`0` was a bug found by the A-08 probes). */
export const PRINT_BOOL = "$__setu_print_bool";

/** The host function that writes a float (`f64`). */
export const PRINT_F64 = "$__setu_print_f64";

/** The host function that writes a string: it takes the i32 pointer of the record. */
export const PRINT_STR = "$__setu_print_str";

/** One host import the emitted module may declare: the `env` module, the field name, the wat
 *  function id and the parameter type. */
export interface WasmHostImport {
  readonly module: string;
  readonly name: string;
  readonly wat: string;
  readonly param: "i64" | "i32" | "f64";
  /** The Setu value type the import writes, as the emitter names it. */
  readonly forType: "int" | "bool" | "float" | "string";
}

/** Every host import the emitter may declare, in the fixed order the module declares them. */
export const HOST_IMPORTS: readonly WasmHostImport[] = Object.freeze([
  { module: "env", name: "print_i64", wat: PRINT_I64, param: "i64", forType: "int" },
  { module: "env", name: "print_bool", wat: PRINT_BOOL, param: "i32", forType: "bool" },
  { module: "env", name: "print_f64", wat: PRINT_F64, param: "f64", forType: "float" },
  { module: "env", name: "print_str", wat: PRINT_STR, param: "i32", forType: "string" },
]);

/** The `(import ...)` line of one host import. */
export function hostImportLine(host: WasmHostImport): string {
  return `  (import "${host.module}" "${host.name}" (func ${host.wat} (param ${host.param})))`;
}

/** The runtime's module-level .wat lines, in the order the emitter writes them: the bump
 *  allocator, string equality, and the table-dispatch helper.
 *
 * The lines carry their own indentation: they are complete module-level items of a `(module ...)`
 * whose body is indented by two spaces. `runtime: "none"` leaves them out, for a caller that
 * provides the runtime itself; the type `INDIRECT_SIG` they refer to is declared by the emitter
 * beside the table, so a module emitted with `runtime: "none"` still declares it. */
export function runtimeLines(): readonly string[] {
  return [...ALLOC_LINES, ...STR_EQUAL_LINES, ...CALL_INDIRECT_LINES];
}

/** `$__setu_alloc`: the bump allocator. Returns the old heap pointer, then advances the heap
 *  global by `size` rounded up to 8 bytes, so every allocation is 8-byte aligned and a struct's
 *  fields keep their natural alignment. */
const ALLOC_LINES: readonly string[] = Object.freeze([
  "  ;; the bump allocator: no free, every allocation is 8-byte aligned",
  `  (func ${ALLOC_FUNC} (param $size i32) (result i32)`,
  "    (local $ptr i32)",
  `    global.get ${HEAP_GLOBAL}`,
  "    local.set $ptr",
  `    global.get ${HEAP_GLOBAL}`,
  "    local.get $size",
  "    i32.const 7",
  "    i32.add",
  "    i32.const -8",
  "    i32.and",
  "    i32.add",
  `    global.set ${HEAP_GLOBAL}`,
  "    local.get $ptr",
  "  )",
]);

/** `$__setu_str_eq`: structural equality of two string records — the same pointer, or the same
 *  length and the same bytes. Returns 1 for equal and 0 for different. */
const STR_EQUAL_LINES: readonly string[] = Object.freeze([
  "  ;; structural equality of two string records: length, then bytes",
  `  (func ${STR_EQUAL_FUNC} (param $a i32) (param $b i32) (result i32)`,
  "    (local $len i32)",
  "    (local $i i32)",
  "    local.get $a",
  "    local.get $b",
  "    i32.eq",
  "    if",
  "      i32.const 1",
  "      return",
  "    end",
  "    local.get $a",
  "    i32.load",
  "    local.tee $len",
  "    local.get $b",
  "    i32.load",
  "    i32.ne",
  "    if",
  "      i32.const 0",
  "      return",
  "    end",
  "    block $done",
  "      loop $next",
  "        local.get $i",
  "        local.get $len",
  "        i32.ge_u",
  "        br_if $done",
  "        local.get $a",
  "        i32.const 4",
  "        i32.add",
  "        local.get $i",
  "        i32.add",
  "        i32.load8_u",
  "        local.get $b",
  "        i32.const 4",
  "        i32.add",
  "        local.get $i",
  "        i32.add",
  "        i32.load8_u",
  "        i32.ne",
  "        if",
  "          i32.const 0",
  "          return",
  "        end",
  "        local.get $i",
  "        i32.const 1",
  "        i32.add",
  "        local.set $i",
  "        br $next",
  "      end",
  "    end",
  "    i32.const 1",
  "  )",
]);

/** `$__setu_call_indirect`: a call through the module's function table, under the uniform
 *  signature `INDIRECT_SIG`. A function value in this target is its index in the table. */
const CALL_INDIRECT_LINES: readonly string[] = Object.freeze([
  "  ;; table dispatch: a function value is its index in the module's function table",
  `  (func ${CALL_INDIRECT_FUNC} (param $index i32) (param $a0 i64) (param $a1 i64) (param $a2 f64) (param $a3 i32) (result i64)`,
  "    local.get $a0",
  "    local.get $a1",
  "    local.get $a2",
  "    local.get $a3",
  "    local.get $index",
  `    call_indirect (type ${INDIRECT_SIG})`,
  "  )",
]);

/** The `(type ...)` line the table dispatch is called under: one uniform signature, `(i64, i64,
 *  f64, i32) -> i64`. The emitter writes it beside the table, whether or not the runtime is
 *  inlined, because the table itself is the module's. */
export const INDIRECT_SIG_LINE = `  (type ${INDIRECT_SIG} (func (param i64 i64 f64 i32) (result i64)))`;
