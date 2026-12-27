/** Setu compiler — the WebAssembly backend: a linear-memory module in the WebAssembly Text
 *  format (WP-093).
 *
 * `emitWasmModule(hir)` lowers one HIR module to a WebAssembly Text format (`.wat`) module: one
 * linear memory, a bump allocator, one `(func ...)` per Setu function, and the string constants
 * of the module in a data segment. It is the target `docs/setu-plan/04-backends/wasm.md`
 * describes — "Emits a linear-memory module with a small runtime for strings and lists" — for
 * sandboxed plugins and edge functions.
 *
 * ## Input: the HIR
 *
 * The input is a `HirModule` from `src/hir/lower.ts`, not a SIR module: there is no `hir-to-sir`
 * pass yet, so the HIR is the lowest representation the pipeline actually produces. The lowering
 * is a pure function of its input: the same module and options always give the same text and
 * the same diagnostics, and the text ends in one newline.
 *
 * ## Why `.wat` and not binary `.wasm`
 *
 * The plan asks for a module; it does not name an encoding. This work package emits the text
 * format: it is readable, reviewable in a pull request, and needs no encoder in the compiler (no
 * new dependency). Any assembler (`wat2wasm`, `wasm-tools parse`) turns the text into the binary
 * module; the text and the binary are the same module. `src/backend/wasm/emit.ts` holds no
 * assembler, and no test runs one: the test checks the text structurally (balanced parentheses, a
 * module, a memory, a func per Setu function) — the gap is recorded in the work package summary.
 *
 * ## The value model
 *
 * | Setu type     | WebAssembly            | in linear memory                          |
 * |---------------|------------------------|-------------------------------------------|
 * | `int`         | `i64`                  | 8 bytes, aligned 8                        |
 * | `float`       | `f64`                  | 8 bytes, aligned 8                        |
 * | `bool`        | `i32` (0 or 1)         | 4 bytes, aligned 4                        |
 * | `string`      | `i32` pointer          | `[len:i32][bytes, utf-8, padded to 4]`    |
 * | `struct Name` | `i32` pointer          | its fields in declaration order           |
 * | `unit`        | nothing                | —                                         |
 *
 * A string, a list and a struct are an `i32` pointer into the linear memory, as the plan's
 * mapping says. A struct's fields keep their natural alignment, so a field load is aligned and
 * needs no `align=` override. The layout constants and the memory map live in
 * `src/backend/wasm/runtime.ts`.
 *
 * ## What is emitted
 *
 *   - the host imports the module uses: `print` lowers to one `env` import per value type
 *     (`print_i64`, `print_bool`, `print_f64`, `print_str`), declared only when the module calls
 *     `print`. A module that declares its own `print` function keeps it: the module's function
 *     wins;
 *   - `(memory (export "memory") N)` — one page (64 KiB) by default, or `options.memoryPages`,
 *     and always enough pages to hold the string constants plus one page of heap;
 *   - `(global $__setu_heap (mut i32) (i32.const <heap base>))` — the bump pointer, starting
 *     after the string constants, 8-byte aligned;
 *   - the table dispatch of the plan's feature matrix ("dynamic dispatch: table dispatch"): one
 *     `(type $__setu_fn_sig ...)` of a uniform signature, `(table $__setu_table N funcref)` with
 *     one slot per Setu function in declaration order, the matching `(elem ...)`, and the runtime
 *     helper `$__setu_call_indirect`. This work package emits no lambda value yet, so nothing
 *     calls through the table; the table is the slot the lambda and trait work packages fill;
 *   - `(data (i32.const 8) "...")` — the string constants of the module, one record each, in the
 *     order they are first interned (the emission order, so it is deterministic);
 *   - the runtime: `$__setu_alloc` (the bump allocator) and `$__setu_str_eq` (structural string
 *     equality), unless `runtime: "none"`;
 *   - one `(func $name ...)` per Setu function, with `(param $p <type>)` per parameter and
 *     `(local $x <type>)` per `let`; a function marked `exported` gets `(export "name" ...)`;
 *   - a module-level `const` is a zero-argument function `(func $NAME (result <type>) ...)`, so a
 *     constant may be any expression the emitter lowers, and a reference to it is `call $NAME`;
 *   - the module initialiser: the top-level statements become `(func $__setu_init ...)`, exported
 *     as `__setu_init`, because the module has no start function in the text this package emits;
 *   - the statement mapping: `let` is a local, `if`/`else` is `if`/`else`/`end`, `while` is
 *     `block`/`loop`/`br_if`, `guard c else { b }` is `if` (not c) { b }, `return` is `return`,
 *     a nested block is its statements (WebAssembly locals are function-scoped, so a block needs
 *     no scope of its own in the output; the emitter keeps a scope stack for name lookup);
 *   - the expression mapping: `+ - * / %` on `int` are `i64.add`/`sub`/`mul`/`div_s`/`rem_s` and
 *     on `float` `f64.add`/`sub`/`mul`/`div`; comparisons are `i64.lt_s`-style and `f64.lt`-style,
 *     both yielding a `bool` (i32); `and`/`or` short-circuit with an `if (result i32)`; `!` is
 *     `i32.eqz`; unary `-` on `int` is `i64.const -1 i64.mul` and on `float` `f64.neg`;
 *     `==`/`!=` on a string call `$__setu_str_eq`; an assignment is `local.tee` (so it is an
 *     expression, as in Setu), `+=`/`-=` read, combine and `local.tee`; `p.x` is a field load at
 *     the field's offset and `p.x = v` a field store; a struct constructor `Point(1, 2)` is
 *     `$__setu_alloc` plus one store per field; an `if` expression is `if (result T)`;
 *     `a |> f` is `f(a)`; a `let` without an annotation takes the type of its initialiser;
 *   - types, generics and effect annotations are erased: a type alias is a comment, and a
 *     generic parameter is outside this package (E8945).
 *
 * ## What is not emitted (each reported, never silent)
 *
 * A construct outside this work package's scope is left out of the module and reported with a
 * stable E894x diagnostic (the table is `src/backend/wasm/diagnostics.ts`), so the caller can see
 * that the output is incomplete. The rest of the module is still emitted, with a placeholder
 * `i64.const 0` where the construct would have been.
 *
 *   E8941  a declaration this package does not emit (trait, impl, agent, task, enum)
 *   E8942  an expression or statement this package does not emit: `match`, `defer`, a for loop,
 *          `try`/`catch`, `throw` (emitted as `unreachable`, the plan's "trap"), a lambda, an
 *          index read, a method call, an Option or Result value, string concatenation,
 *          structural equality of two structs, an assignment to a non-place, a pipe into a
 *          non-callable, a `char` literal, a literal that cannot be read
 *   E8943  a named call argument (WebAssembly has no named parameters; the value is passed in
 *          place, the name is dropped)
 *   E8944  an operator with no WebAssembly mapping
 *   E8945  a type the target cannot represent (`list[T]`, `map[K, V]`, `set[T]`, `Option[T]`,
 *          `Result[T, E]`, `T?`, `A | B`, a function type, `bytes`, a generic parameter, a name
 *          that is not a type of this module) or a type the emitter cannot determine
 *   E8946  an import (the WASI preview 2 surface is not wired to the module yet; the import is
 *          a comment in the text)
 *   E8947  a name that is not bound in the module (not a local, a parameter, a constant, a
 *          function or a struct), or a name the emitted module reserves (`__setu...`)
 *   E8948  a value whose type does not match the position it fills (an argument, a branch, a
 *          return value, a constant) and no conversion fits
 *   E8949  a member access the emitter cannot lower: the object is not a struct of this module,
 *          or the struct declares no such field
 *
 * ## The plan's feature matrix (`docs/setu-plan/04-backends/wasm.md`)
 *
 * | Feature | How this target does it | This package |
 * |---|---|---|
 * | async | host calls | not yet: an `async` function is emitted as an ordinary one |
 * | threads | shared memory (optional) | not yet: the memory is not shared |
 * | generics | monomorphised | no: a generic parameter is E8945 |
 * | dynamic dispatch | table dispatch | the table, its elem segment and `$__setu_call_indirect` are emitted; a lambda value is E8942 |
 * | reflection | no | no |
 * | filesystem | wasi | not yet: an import is E8946 |
 * | network | wasi sockets | not yet: an import is E8946 |
 * | exceptions | trap plus Result | half: `throw` is `unreachable`, the Result half is E8942 |
 * | defer | Drop in the runtime | not yet: E8942 |
 * | source map | full | not yet: the .wat text carries no source map |
 *
 * The plan's limits rule is the one this backend keeps: "Any construct the target cannot express
 * is a compile error naming the target (E8xxx), never a silent change."
 *
 * ## Gaps (what a reader of the emitted module should know)
 *
 *   - the text is not assembled: there is no `.wasm` encoder here and no new dependency, so a
 *     consumer runs `wat2wasm` (or `wasm-tools parse`) first;
 *   - there is no garbage collector and no `free`: the bump allocator only advances, so a loop
 *     that allocates a struct every iteration grows the memory without bound;
 *   - `match` is E8942 and an `enum` is E8941, so no tagged union is emitted;
 *   - an index read is E8942: Setu `x[i]` on a string yields a character, and the runtime has no
 *     character type yet, so the emitter reports it rather than reading a byte and calling it a
 *     character;
 *   - `list[T]` is E8945: the layout is recorded in the runtime (`[len:i32][elements...]`) but no
 *     value is built or read, because the language has no list literal in an expression yet;
 *   - exceptions are E8942 and `throw` emits `unreachable`: the plan's "exceptions: trap plus
 *     Result" needs the Option/Result runtime, which is a later work package;
 *   - an `async` function is emitted as an ordinary one (its body is lowered as written, with no
 *     suspension point), and its effect annotation is erased;
 *   - `print` is a host import of the `env` module, not WASI: `print_str` receives the i32
 *     pointer and reads the length header and the bytes itself;
 *   - a `const` is a function, so a constant used in a `let` is evaluated at each reference; the
 *     emitter's type for a constant is inferred, and a constant whose type cannot be inferred is
 *     E8948;
 *   - a module initialiser is a function exported as `__setu_init`, not a WASM start function, so
 *     the host calls it after instantiating the module.
 *
 * Plan: BACK-015 (WebAssembly backend), PASS-036 (code emitter), WP-093.
 */

import type { Diagnostic, Span } from "../../frontend/token.js";
import type {
  HirArg,
  HirAssign,
  HirBinary,
  HirBlock,
  HirCall,
  HirConst,
  HirDeclaration,
  HirExpr,
  HirFunction,
  HirIfExpr,
  HirIfStmt,
  HirLiteral,
  HirMember,
  HirModule,
  HirParam,
  HirPipe,
  HirStmt,
  HirStruct,
  HirType,
  HirUnary,
} from "../../hir/hir.js";
import { WASM_BACKEND_DIAGNOSTIC_RECORDS, type WasmBackendDiagnosticCode } from "./diagnostics.js";
import {
  ALLOC_FUNC,
  DATA_BASE,
  HEAP_GLOBAL,
  HOST_IMPORTS,
  INDIRECT_SIG_LINE,
  STR_EQUAL_FUNC,
  TABLE_NAME,
  WASM_PAGE_BYTES,
  hostImportLine,
  runtimeLines,
  type WasmHostImport,
} from "./runtime.js";

export type { WasmBackendDiagnosticCode } from "./diagnostics.js";
export { WASM_BACKEND_DIAGNOSTIC_RECORDS } from "./diagnostics.js";

// ---- the value model --------------------------------------------------------------------------

/** The WebAssembly scalar a Setu type lowers to: `int` is `i64`, `float` is `f64`, `bool` is
 *  `i32`, and a string is an `i32` pointer into the linear memory. `unit` has no value and
 *  `unknown` is what the emitter could not determine (it is lowered as `i64` and reported). */
export type WasmScalarType = "int" | "float" | "bool" | "string" | "unit" | "unknown";

/** The type of a Setu value in the emitted module: a scalar, or `struct:<Name>` for a pointer to
 *  a struct of this module. */
export type WasmValueType = WasmScalarType | `struct:${string}`;

/** The prefix that makes a struct type out of a struct name. */
const STRUCT_PREFIX = "struct:";

/** Whether `type` is a struct of this module. */
function isStructType(type: WasmValueType): type is `struct:${string}` {
  return type.startsWith(STRUCT_PREFIX);
}

/** The struct name of a struct type. */
function structTypeName(type: `struct:${string}`): string {
  return type.slice(STRUCT_PREFIX.length);
}

/** The WebAssembly value type of a Setu type, or `null` for `unit`, which pushes nothing. */
function wasmValType(type: WasmValueType): "i64" | "f64" | "i32" | null {
  switch (type) {
    case "int":
      return "i64";
    case "float":
      return "f64";
    case "bool":
    case "string":
      return "i32";
    case "unit":
      return null;
    case "unknown":
      return "i64";
    default:
      return "i32";
  }
}

/** The size in bytes of one value of `type` in the linear memory. */
function sizeOf(type: WasmValueType): number {
  switch (type) {
    case "int":
    case "float":
      return 8;
    case "unknown":
      return 8;
    default:
      return 4;
  }
}

/** `value` rounded up to a multiple of `alignment`. */
function alignTo(value: number, alignment: number): number {
  return Math.ceil(value / alignment) * alignment;
}

/** The zero value of a type, as instructions that push it: what the emitter writes where a
 *  value is missing (a branch with no value, a `let` with no initialiser, a placeholder). */
function zeroOf(type: WasmValueType): string[] {
  const wasm = wasmValType(type);
  if (wasm === null) return [];
  return [`${wasm}.const 0`];
}

/** The `load` instruction of a field of `type` at `offset`. */
function loadInstr(type: WasmValueType, offset: number): string {
  const wasm = wasmValType(type) ?? "i64";
  return `${wasm}.load offset=${offset}`;
}

/** The `store` instruction of a field of `type` at `offset`. */
function storeInstr(type: WasmValueType, offset: number): string {
  const wasm = wasmValType(type) ?? "i64";
  return `${wasm}.store offset=${offset}`;
}

/** One field of a struct in linear memory. */
interface FieldLayout {
  readonly name: string;
  readonly type: WasmValueType;
  readonly offset: number;
  readonly size: number;
}

/** A struct's memory layout: its fields in declaration order, each aligned to its own size. */
interface StructLayout {
  readonly name: string;
  readonly fields: readonly FieldLayout[];
  readonly size: number;
}

/** One local of the function being emitted: its wat id and its WebAssembly type. */
interface LocalDecl {
  readonly wat: string;
  readonly wasm: string;
}

/** What one name of a scope is bound to: the local that holds it and its Setu type. */
interface Binding {
  readonly wat: string;
  readonly type: WasmValueType;
}

/** One emitted expression: the instructions that leave its value on the stack, and its type. */
interface Emitted {
  readonly instrs: string[];
  readonly type: WasmValueType;
}

/** Options of one emit run. */
export interface WasmEmitOptions {
  /** `"inline"` (the default) puts the runtime helpers (`$__setu_alloc`, `$__setu_str_eq`,
   *  `$__setu_call_indirect`) in the module; `"none"` omits them, for a caller that links a
   *  runtime of its own. The host imports, the memory and the table are the module's own and are
   *  emitted either way. */
  readonly runtime?: "inline" | "none";
  /** The number of 64 KiB memory pages the module declares, before the emitter adds the pages the
   *  string constants and the heap need. Default 1. */
  readonly memoryPages?: number;
}

/** The result of emitting one module: the .wat text and the pass's own diagnostics. */
export interface WasmEmitResult {
  readonly code: string;
  readonly diagnostics: readonly Diagnostic[];
}

// ---- operator tables ---------------------------------------------------------------------------

/** The binary operators that keep their Setu spelling, mapped to the WebAssembly instruction of
 *  each numeric type. `==`/`!=` and `and`/`or` are handled by `binary` itself. */
const ARITH_INT: Readonly<Record<string, string>> = {
  "+": "i64.add",
  "-": "i64.sub",
  "*": "i64.mul",
  "/": "i64.div_s",
  "%": "i64.rem_s",
  "<": "i64.lt_s",
  "<=": "i64.le_s",
  ">": "i64.gt_s",
  ">=": "i64.ge_s",
  "==": "i64.eq",
  "!=": "i64.ne",
};

const ARITH_FLOAT: Readonly<Record<string, string>> = {
  "+": "f64.add",
  "-": "f64.sub",
  "*": "f64.mul",
  "/": "f64.div",
  "<": "f64.lt",
  "<=": "f64.le",
  ">": "f64.gt",
  ">=": "f64.ge",
  "==": "f64.eq",
  "!=": "f64.ne",
};

/** The operators whose result is a bool, whatever the operands are. */
const COMPARISON_OPS: ReadonlySet<string> = new Set([
  "<",
  "<=",
  ">",
  ">=",
  "==",
  "!=",
  "and",
  "or",
]);

/** The assignment operators the emitter lowers. */
const ASSIGN_OPS: ReadonlySet<string> = new Set(["=", "+=", "-="]);

/** The names the emitted module binds itself: a Setu declaration may not take one (E8947). */
const RESERVED_PREFIX = "__setu";

/** The placeholder the emitter writes where it reported a construct it does not lower: one `i64`
 *  so the stack stays balanced. */
function placeholder(): Emitted {
  return { instrs: ["i64.const 0"], type: "int" };
}

/** `lines`, indented one more level: how a nested branch of an `if`, `block` or `loop` is
 *  written in the .wat text. */
function indentLines(lines: readonly string[], levels: number): string[] {
  if (levels === 0) return [...lines];
  const pad = "  ".repeat(levels);
  return lines.map((line) => (line.length === 0 ? line : `${pad}${line}`));
}

/** The emitter of one module. One instance per call: no state is shared between runs. */
class WasmEmitter {
  readonly diagnostics: Diagnostic[] = [];

  /** The struct layouts, by struct name. */
  private readonly structs = new Map<string, StructLayout>();

  /** The functions of the module, by name. */
  private readonly functions = new Map<string, HirFunction>();

  /** The return type of each function, resolved once. */
  private readonly functionReturns = new Map<string, WasmValueType>();

  /** The parameter types of each function, resolved once. */
  private readonly functionParams = new Map<string, readonly WasmValueType[]>();

  /** The module constants, by name. */
  private readonly consts = new Map<string, HirConst>();

  /** The type of each constant, inferred before the bodies are emitted. */
  private readonly constTypes = new Map<string, WasmValueType>();

  /** The string constants, in intern order, and the offset of each in the data segment. */
  private readonly stringPool: string[] = [];
  private readonly stringOffsets = new Map<string, number>();

  /** The bytes of the data segment (from DATA_BASE on) and the next free offset. */
  private readonly dataBytes: number[] = [];
  private dataCursor = DATA_BASE;

  /** The `(func ...)` blocks of the module, in emission order. */
  private readonly funcBlocks: string[] = [];

  /** The `(export ...)` lines. */
  private readonly exportsList: string[] = [];

  /** The comment lines of declarations that emit no code (a struct's layout, a type alias). */
  private readonly notes: string[] = [];

  /** The wat ids of the functions, by Setu name: the table lists them in declaration order. */
  private readonly functionOrder: string[] = [];

  /** The host imports the emitted code calls. */
  private readonly usedHosts = new Set<WasmHostImport["forType"]>();

  /** The scope stack of the function being emitted, innermost last. */
  private readonly scopes: Array<Map<string, Binding>> = [];

  /** The locals of the function being emitted (not its parameters), in declaration order. */
  private locals: LocalDecl[] = [];

  /** Every wat id already taken in the function being emitted. */
  private readonly usedLocalIds = new Set<string>();

  private scratchCounter = 0;
  private labelCounter = 0;

  constructor(
    private readonly inlineRuntime: boolean,
    private readonly memoryPages: number,
  ) {}

  // ---- the module ---------------------------------------------------------------------------

  emitModule(module: HirModule): string {
    this.collect(module);
    for (const imported of module.imports) {
      this.report("E8946", imported.span, `import ${imported.path}`);
      this.notes.push(`;; import ${imported.path} is not mapped by the WASM backend yet.`);
    }
    for (const declaration of module.declarations) this.emitDeclaration(declaration);
    this.emitInit(module);
    return this.assemble(module);
  }

  /** Register every declaration before any body is emitted, so a forward reference resolves:
   *  the struct layouts first (a struct field may name a struct declared later), then the
   *  function signatures, then the types of the module constants. */
  private collect(module: HirModule): void {
    for (const declaration of module.declarations) {
      if (declaration.kind === "struct") {
        this.structs.set(declaration.name, { name: declaration.name, fields: [], size: 8 });
      }
    }
    for (const declaration of module.declarations) {
      if (declaration.kind === "struct") {
        this.structs.set(declaration.name, this.layoutStruct(declaration));
      }
    }
    for (const declaration of module.declarations) {
      if (declaration.kind !== "function") continue;
      this.functions.set(declaration.name, declaration);
      this.functionReturns.set(
        declaration.name,
        this.resolveType(declaration.returnType, declaration.span, false),
      );
      this.functionParams.set(
        declaration.name,
        declaration.params.map((param) =>
          param.type === null ? "unknown" : this.resolveType(param.type, param.span, false),
        ),
      );
    }
    for (const declaration of module.declarations) {
      if (declaration.kind === "const") this.consts.set(declaration.name, declaration);
    }
    // The type of a constant may name another constant, so infer until nothing changes.
    for (const declaration of module.declarations) {
      if (declaration.kind !== "const") continue;
      this.constTypes.set(declaration.name, "unknown");
    }
    for (let round = 0; round <= this.consts.size; round += 1) {
      let changed = false;
      for (const declaration of module.declarations) {
        if (declaration.kind !== "const") continue;
        const known = this.constTypes.get(declaration.name) ?? "unknown";
        if (known !== "unknown") continue;
        this.scopes.length = 0;
        const inferred = this.inferType(declaration.value);
        if (inferred !== "unknown") {
          this.constTypes.set(declaration.name, inferred);
          changed = true;
        }
      }
      if (!changed) break;
    }
  }

  /** The memory layout of one struct: its fields in declaration order, each aligned to its own
   *  size, the whole padded to 8 bytes (so an allocation is never empty). */
  private layoutStruct(declaration: HirStruct): StructLayout {
    let offset = 0;
    const fields: FieldLayout[] = [];
    for (const field of declaration.fields) {
      const type = this.resolveType(field.type, field.span, false);
      const size = sizeOf(type);
      offset = alignTo(offset, size);
      fields.push({ name: field.name, type, offset, size });
      offset += size;
    }
    return { name: declaration.name, fields, size: Math.max(8, alignTo(offset, 8)) };
  }

  private emitDeclaration(declaration: HirDeclaration): void {
    switch (declaration.kind) {
      case "function":
        this.emitFunction(declaration);
        return;
      case "const":
        this.emitConst(declaration);
        return;
      case "struct": {
        const layout = this.structs.get(declaration.name);
        for (const field of declaration.fields) this.resolveType(field.type, field.span);
        const fields =
          layout === undefined
            ? ""
            : layout.fields
                .map((field) => `${field.name}@${field.offset}:${wasmValType(field.type) ?? "void"}`)
                .join(" ");
        this.notes.push(
          `;; struct ${declaration.name}: ${layout?.size ?? 8} bytes in linear memory${fields.length > 0 ? ` (${fields})` : ""}`,
        );
        return;
      }
      case "typeAlias":
        this.notes.push(`;; type ${declaration.name} is erased by the WASM backend.`);
        return;
      case "enum":
      case "trait":
      case "impl":
      case "agent":
        this.report("E8941", declaration.span, `${declaration.kind} '${declaration.name}'`);
        this.notes.push(
          `;; ${declaration.kind} '${declaration.name}' is not emitted by the WASM backend yet.`,
        );
        return;
    }
  }

  /** A function: one `(func ...)` with a named parameter per Setu parameter, a local per `let`,
   *  and the body's value as the result. */
  private emitFunction(fn: HirFunction): void {
    const wat = this.watId(fn.name, fn.span);
    this.functionOrder.push(wat);
    this.beginFunction();
    const params: string[] = [];
    for (const param of fn.params) {
      const type =
        param.type === null ? this.missingParamType(param) : this.resolveType(param.type, param.span);
      const id = this.declareParam(param.name);
      params.push(`(param ${id} ${wasmValType(type) ?? "i64"})`);
      this.bind(param.name, { wat: id, type });
    }
    const returnType = this.resolveType(fn.returnType, fn.span);
    const body = this.blockInstrs(fn.body, "return", returnType);
    this.funcBlocks.push(
      ...this.funcBlock(wat, params, wasmValType(returnType), this.localLines(), body),
    );
    if (fn.exported) this.exportsList.push(`  (export ${quote(fn.name)} (func ${wat}))`);
  }

  /** A parameter whose annotation the source left out (a lambda parameter, before the type
   *  checker fills it) has no type the emitter can use. */
  private missingParamType(param: HirParam): WasmValueType {
    this.report("E8945", param.span, `type of parameter \`${param.name}\``);
    return "int";
  }

  /** A module-level `const` becomes a zero-argument function, so its value may be any
   *  expression the emitter lowers; a reference to the constant is `call $NAME`. */
  private emitConst(declaration: HirConst): void {
    const wat = this.watId(declaration.name, declaration.span);
    const known = this.constTypes.get(declaration.name) ?? "unknown";
    if (known === "unknown") {
      this.report("E8948", declaration.span, `type of constant \`${declaration.name}\``);
    }
    const type = known === "unknown" ? "int" : known;
    this.beginFunction();
    const value = this.coerce(this.expr(declaration.value), type, declaration.value.span);
    this.funcBlocks.push(
      ...this.funcBlock(wat, [], wasmValType(type), this.localLines(), value.instrs),
    );
  }

  /** The module initialiser: the top-level statements, as a function the host calls after
   *  instantiating the module. */
  private emitInit(module: HirModule): void {
    if (module.init.statements.length === 0 && module.init.value === null) return;
    this.beginFunction();
    const body = this.blockInstrs(module.init, "discard", "unit");
    this.funcBlocks.push(...this.funcBlock("$__setu_init", [], null, this.localLines(), body));
    this.exportsList.push(`  (export "__setu_init" (func $__setu_init))`);
  }

  // ---- one function's state ------------------------------------------------------------------

  /** Start a fresh function: no scope, no locals, no labels. */
  private beginFunction(): void {
    this.scopes.length = 0;
    this.locals = [];
    this.usedLocalIds.clear();
    this.scratchCounter = 0;
    this.pushScope();
  }

  /** The `(local $x <type>)` lines of the function being emitted. */
  private localLines(): string[] {
    return this.locals.map((local) => `(local ${local.wat} ${local.wasm})`);
  }

  /** The .wat block of one function, indented for a module body. */
  private funcBlock(
    wat: string,
    params: readonly string[],
    result: "i64" | "f64" | "i32" | null,
    locals: readonly string[],
    instrs: readonly string[],
  ): string[] {
    const head = [`(func ${wat}`, ...params, ...(result === null ? [] : [`(result ${result})`])];
    const lines = [`  ${head.join(" ")}`];
    for (const local of locals) lines.push(`    ${local}`);
    for (const instr of instrs) lines.push(instr.length === 0 ? "" : `    ${instr}`);
    lines.push("  )");
    return lines;
  }

  // ---- statements ---------------------------------------------------------------------------

  /** A block: its statements, then its value, in the mode the position needs. `"return"` ends
   *  with a `return` (a function body), `"value"` leaves the value on the stack (a branch of an
   *  `if` expression) and `"discard"` drops it (a control-flow body or a plain block). */
  private blockInstrs(
    block: HirBlock,
    mode: "return" | "value" | "discard",
    resultType: WasmValueType,
  ): string[] {
    return this.withScope(() => {
      const lines: string[] = [];
      for (const statement of block.statements) lines.push(...this.stmt(statement));
      if (mode === "discard") {
        if (block.value !== null) {
          const value = this.expr(block.value);
          lines.push(...value.instrs);
          if (value.type !== "unit") lines.push("drop");
        }
        return lines;
      }
      if (block.value !== null) {
        lines.push(...this.coerce(this.expr(block.value), resultType, block.value.span).instrs);
      }
      // A body that ends in its own `return` or trap needs neither a zero nor a second `return`;
      // one that falls off the end needs both, because WebAssembly has no implicit return.
      const last = lines[lines.length - 1];
      const ended = last === "return" || last === "unreachable";
      if (block.value === null && !ended && wasmValType(resultType) !== null) {
        lines.push(...zeroOf(resultType));
      }
      if (mode === "return" && !ended) lines.push("return");
      return lines;
    });
  }

  private stmt(node: HirStmt): string[] {
    switch (node.kind) {
      case "letStmt": {
        const initializer = node.initializer === null ? null : this.expr(node.initializer);
        let type: WasmValueType;
        if (node.type !== null) {
          type = this.resolveType(node.type, node.span);
        } else {
          type = initializer?.type ?? "unknown";
          if (type === "unknown") {
            this.report("E8945", node.span, `type of \`${node.name}\``);
          }
        }
        if (type === "unknown") type = "int";
        const wat = this.declareLocal(node.name, type);
        const lines: string[] = [];
        if (initializer !== null) {
          lines.push(...this.coerce(initializer, type, node.span).instrs);
          lines.push(`local.set ${wat}`);
        }
        this.bind(node.name, { wat, type });
        return lines;
      }
      case "exprStmt": {
        const value = this.expr(node.expression);
        if (value.type === "unit") return value.instrs;
        return [...value.instrs, "drop"];
      }
      case "ifStmt":
        return this.ifStmt(node);
      case "whileStmt": {
        const breakLabel = this.newLabel("break");
        const loopLabel = this.newLabel("loop");
        const condition = this.coerceToBool(this.expr(node.condition), node.condition.span);
        const body = this.blockInstrs(node.body, "discard", "unit");
        return [
          `block ${breakLabel}`,
          `  loop ${loopLabel}`,
          ...indentLines(condition.instrs, 2),
          "    i32.eqz",
          `    br_if ${breakLabel}`,
          ...indentLines(body, 2),
          `    br ${loopLabel}`,
          "  end",
          "end",
        ];
      }
      case "returnStmt": {
        if (node.value === null) return ["return"];
        const value = this.expr(node.value);
        return [...value.instrs, "return"];
      }
      case "block":
        return this.blockInstrs(node, "discard", "unit");
      case "guardStmt": {
        const condition = this.coerceToBool(this.expr(node.condition), node.condition.span);
        const body = this.blockInstrs(node.body, "discard", "unit");
        return [...condition.instrs, "i32.eqz", "if", ...indentLines(body, 1), "end"];
      }
      case "throwStmt": {
        // The plan's "exceptions: trap plus Result": the trap half is `unreachable`, the Result
        // half needs the Option/Result runtime, which is a later work package.
        this.report("E8942", node.span, "'throw'");
        return [...this.expr(node.value).instrs, "drop", "unreachable"];
      }
      case "forStmt":
        this.report("E8942", node.span, "'for' loop");
        return [];
      case "tryStmt":
        this.report("E8942", node.span, "'try'");
        return [];
      case "deferStmt":
        this.report("E8942", node.span, "'defer'");
        return [];
      case "breakStmt":
      case "continueStmt":
        // GAP-17 gives `break` and `continue` to the JavaScript target; this backend does not
        // lower them yet, and reports that rather than dropping the statement.
        this.report("E8942", node.span, `'${node.kind === "breakStmt" ? "break" : "continue"}'`);
        return [];
    }
  }

  private ifStmt(node: HirIfStmt): string[] {
    const condition = this.coerceToBool(this.expr(node.condition), node.condition.span);
    const thenBody = this.blockInstrs(node.then, "discard", "unit");
    const lines = [...condition.instrs, "if", ...indentLines(thenBody, 1)];
    if (node.else !== null) {
      const elseBody =
        node.else.kind === "ifStmt" ? this.ifStmt(node.else) : this.blockInstrs(node.else, "discard", "unit");
      lines.push("else", ...indentLines(elseBody, 1));
    }
    lines.push("end");
    return lines;
  }

  // ---- expressions --------------------------------------------------------------------------

  private expr(node: HirExpr): Emitted {
    switch (node.kind) {
      case "literal":
        return this.literal(node);
      case "ident":
        return this.ident(node.name, node.span);
      case "call":
        return this.call(node);
      case "binary":
        return this.binary(node);
      case "unary":
        return this.unary(node);
      case "ifExpr":
        return this.ifExpr(node);
      case "pipe":
        return this.pipe(node);
      case "assign":
        return this.assign(node);
      case "member":
        return this.member(node);
      case "lambda":
        this.report("E8942", node.span, "'fn' lambda");
        return placeholder();
      case "listLiteral":
        this.report("E8942", node.span, "list literal");
        return placeholder();
      case "matchExpr":
        this.report("E8942", node.span, "'match'");
        return placeholder();
      case "index":
        this.report("E8942", node.span, "index read");
        return placeholder();
    }
  }

  /** A literal: `int` as `i64.const`, `float` as `f64.const`, `bool` as `i32.const`, a string as
   *  the address of its record in the data segment, a byte literal as its numeric value. */
  private literal(node: HirLiteral): Emitted {
    switch (node.literalKind) {
      case "int": {
        const value = intLiteralValue(node.text);
        if (value === null) {
          this.report("E8942", node.span, `int literal ${node.text}`);
          return placeholder();
        }
        return { instrs: [`i64.const ${value}`], type: "int" };
      }
      case "float": {
        const value = floatLiteralValue(node.text);
        if (value === null) {
          this.report("E8942", node.span, `float literal ${node.text}`);
          return placeholder();
        }
        return { instrs: [`f64.const ${value}`], type: "float" };
      }
      case "bool":
        return { instrs: [`i32.const ${node.text === "true" ? 1 : 0}`], type: "bool" };
      case "string": {
        const value = decodeEscapes(stripQuotes(node.text));
        return this.stringValue(value);
      }
      case "rawString": {
        const value = decodeRawString(node.text);
        return this.stringValue(value);
      }
      case "multilineString": {
        const value = decodeEscapes(stripTripleQuotes(node.text));
        return this.stringValue(value);
      }
      case "byte": {
        const value = decodeByte(node.text);
        if (value === null) {
          this.report("E8942", node.span, `byte literal ${node.text}`);
          return placeholder();
        }
        return { instrs: [`i64.const ${value}`], type: "int" };
      }
      case "char":
        this.report("E8942", node.span, "char literal");
        return placeholder();
      case "none":
        this.report("E8942", node.span, "'none'");
        return placeholder();
    }
  }

  /** A string value: its address in the data segment, interned once per distinct value. */
  private stringValue(value: string): Emitted {
    const offset = this.intern(value);
    return { instrs: [`i32.const ${offset}`], type: "string" };
  }

  private ident(name: string, span: Span): Emitted {
    const binding = this.lookup(name);
    if (binding !== undefined) {
      return { instrs: [`local.get ${binding.wat}`], type: binding.type };
    }
    const constant = this.consts.get(name);
    if (constant !== undefined) {
      const wat = this.watId(name, constant.span);
      return { instrs: [`call ${wat}`], type: this.constTypes.get(name) ?? "int" };
    }
    if (this.structs.has(name)) {
      this.report("E8942", span, `struct constructor \`${name}\` used as a value`);
      return placeholder();
    }
    if (this.functions.has(name)) {
      this.report("E8942", span, `function \`${name}\` used as a value`);
      return placeholder();
    }
    this.report("E8947", span, `\`${name}\``);
    return placeholder();
  }

  private call(node: HirCall): Emitted {
    const args = this.argValues(node.args);
    if (node.callee.kind === "ident") {
      const name = node.callee.name;
      const struct = this.structs.get(name);
      if (struct !== undefined) return this.construct(node, struct, args);
      if (name === "print" && !this.functions.has("print")) return this.printCall(node, args);
      if (name === "Some" || name === "Ok" || name === "Err" || name === "None") {
        this.report("E8942", node.span, `\`${name}\``);
        return placeholder();
      }
      const fn = this.functions.get(name);
      if (fn === undefined) {
        this.report("E8947", node.span, `callee \`${name}\``);
        return placeholder();
      }
      const wat = this.watId(name, fn.span);
      const paramTypes = this.functionParams.get(name) ?? [];
      if (args.length !== paramTypes.length) {
        this.report(
          "E8948",
          node.span,
          `${args.length} argument(s) for the ${paramTypes.length} parameter(s) of \`${name}\``,
        );
      }
      const instrs: string[] = [];
      for (let i = 0; i < paramTypes.length; i += 1) {
        const paramType = paramTypes[i] ?? "unknown";
        const arg = args[i];
        if (arg === undefined) {
          instrs.push(...zeroOf(paramType));
          continue;
        }
        instrs.push(...this.coerce(arg, paramType, node.args[i]?.span ?? node.span).instrs);
      }
      instrs.push(`call ${wat}`);
      return { instrs, type: this.functionReturns.get(name) ?? "unknown" };
    }
    if (node.callee.kind === "member") {
      this.report("E8942", node.span, `method call \`${node.callee.name}\``);
      return placeholder();
    }
    this.report("E8942", node.span, "call of a callee that is not a name");
    return placeholder();
  }

  /** The arguments of a call, in order. A named argument keeps its value in place and loses its
   *  name (E8943): WebAssembly has no named parameters. */
  private argValues(args: readonly HirArg[]): Emitted[] {
    const named = args.find((arg) => arg.name !== null);
    if (named !== undefined) {
      this.report("E8943", named.span, `argument \`${named.name}\``);
    }
    return args.map((arg) => this.expr(arg.value));
  }

  /** A struct constructor: allocate the struct and store each argument into its field. */
  private construct(node: HirCall, layout: StructLayout, args: readonly Emitted[]): Emitted {
    if (args.length !== layout.fields.length) {
      this.report(
        "E8948",
        node.span,
        `${args.length} field(s) for the ${layout.fields.length} field(s) of \`${layout.name}\``,
      );
    }
    const pointer = this.scratchRaw("i32");
    const instrs = [`i32.const ${layout.size}`, `call ${ALLOC_FUNC}`, `local.set ${pointer}`];
    for (let i = 0; i < layout.fields.length; i += 1) {
      const field = layout.fields[i];
      if (field === undefined) continue;
      const arg = args[i];
      instrs.push(`local.get ${pointer}`);
      if (arg === undefined) {
        instrs.push(...zeroOf(field.type));
      } else {
        instrs.push(...this.coerce(arg, field.type, node.args[i]?.span ?? node.span).instrs);
      }
      instrs.push(storeInstr(field.type, field.offset));
    }
    instrs.push(`local.get ${pointer}`);
    return { instrs, type: `${STRUCT_PREFIX}${layout.name}` };
  }

  /** `print(value)`: one host import per value type. A module that declares its own `print`
   *  never reaches here (the module's function wins). */
  private printCall(node: HirCall, args: readonly Emitted[]): Emitted {
    const first = args[0];
    if (first === undefined) {
      this.report("E8942", node.span, "`print` with no argument");
      return { instrs: [], type: "unit" };
    }
    if (args.length > 1) {
      this.report("E8942", node.span, `\`print\` with ${args.length} arguments`);
    }
    const type = first.type === "unknown" ? "int" : first.type;
    const host = HOST_IMPORTS.find((candidate) => candidate.forType === type);
    if (host === undefined) {
      this.report("E8945", node.span, `\`print\` of a ${type}`);
      return { instrs: [...first.instrs, "drop"], type: "unit" };
    }
    this.usedHosts.add(host.forType);
    return { instrs: [...first.instrs, `call ${host.wat}`], type: "unit" };
  }

  private binary(node: HirBinary): Emitted {
    if (node.op === "and" || node.op === "or") return this.shortCircuit(node);
    if (node.op === "??") {
      this.report("E8942", node.span, "`??`");
      return placeholder();
    }
    const left = this.expr(node.left);
    const right = this.expr(node.right);
    if (node.op === "==" || node.op === "!=") {
      if (left.type === "string" || right.type === "string") {
        if (left.type !== "string" || right.type !== "string") {
          this.report("E8944", node.span, `operator '${node.op}' on a string and a non-string`);
          return placeholder();
        }
        const instrs = [...left.instrs, ...right.instrs, `call ${STR_EQUAL_FUNC}`];
        if (node.op === "!=") instrs.push("i32.eqz");
        return { instrs, type: "bool" };
      }
      if (isStructType(left.type) || isStructType(right.type)) {
        this.report("E8942", node.span, `structural equality of \`${left.type}\``);
        return placeholder();
      }
      if (left.type === "bool" && right.type === "bool") {
        return {
          instrs: [...left.instrs, ...right.instrs, node.op === "==" ? "i32.eq" : "i32.ne"],
          type: "bool",
        };
      }
    }
    if (node.op === "+" && (left.type === "string" || right.type === "string")) {
      this.report("E8942", node.span, "string concatenation");
      return placeholder();
    }
    const operands = this.numericOperands(left, right);
    if (operands === null) {
      this.report("E8944", node.span, `operator '${node.op}' on ${left.type} and ${right.type}`);
      return placeholder();
    }
    const instruction =
      operands.type === "int" ? ARITH_INT[node.op] : ARITH_FLOAT[node.op];
    if (instruction === undefined) {
      this.report("E8944", node.span, `operator '${node.op}' on ${operands.type}`);
      return placeholder();
    }
    return {
      instrs: [...operands.instrs, instruction],
      type: COMPARISON_OPS.has(node.op) ? "bool" : operands.type,
    };
  }

  /** `and` / `or`: short-circuit, as the JavaScript backend's `&&` / `||`. */
  private shortCircuit(node: HirBinary): Emitted {
    const left = this.coerceToBool(this.expr(node.left), node.left.span);
    const right = this.coerceToBool(this.expr(node.right), node.right.span);
    const thenBranch =
      node.op === "and" ? indentLines(right.instrs, 1) : ["  i32.const 1"];
    const elseBranch =
      node.op === "and" ? ["  i32.const 0"] : indentLines(right.instrs, 1);
    return {
      instrs: [...left.instrs, "if (result i32)", ...thenBranch, "else", ...elseBranch, "end"],
      type: "bool",
    };
  }

  /** The two operands of an arithmetic or comparison operator, converted to one numeric type:
   *  `int` when both are ints, `float` when either is a float. `null` when an operand is not
   *  numeric. */
  private numericOperands(
    left: Emitted,
    right: Emitted,
  ): { instrs: string[]; type: "int" | "float" } | null {
    const numeric = (type: WasmValueType): boolean =>
      type === "int" || type === "float" || type === "unknown";
    if (!numeric(left.type) || !numeric(right.type)) return null;
    if (left.type !== "float" && right.type !== "float") {
      return { instrs: [...left.instrs, ...right.instrs], type: "int" };
    }
    const leftInstrs =
      left.type === "float" ? left.instrs : [...left.instrs, "f64.convert_i64_s"];
    const rightInstrs =
      right.type === "float" ? right.instrs : [...right.instrs, "f64.convert_i64_s"];
    return { instrs: [...leftInstrs, ...rightInstrs], type: "float" };
  }

  private unary(node: HirUnary): Emitted {
    const operand = this.expr(node.operand);
    switch (node.op) {
      case "!":
        return { instrs: [...this.toBool(operand).instrs, "i32.eqz"], type: "bool" };
      case "+":
        return operand;
      case "-": {
        if (operand.type === "float") {
          return { instrs: [...operand.instrs, "f64.neg"], type: "float" };
        }
        if (operand.type === "int" || operand.type === "unknown") {
          return { instrs: [...operand.instrs, "i64.const -1", "i64.mul"], type: "int" };
        }
        this.report("E8944", node.span, `operator '-' on ${operand.type}`);
        return placeholder();
      }
      default:
        this.report("E8944", node.span, `operator '${node.op}'`);
        return placeholder();
    }
  }

  /** An `if` expression: `if (result T)` with the two branches' values. */
  private ifExpr(node: HirIfExpr): Emitted {
    const condition = this.coerceToBool(this.expr(node.condition), node.condition.span);
    const thenType = this.blockType(node.then);
    const elseType =
      node.else.kind === "ifExpr" ? this.inferType(node.else) : this.blockType(node.else);
    const unified = this.unify(thenType, elseType, node.span);
    const resultType = unified === "unknown" ? "int" : unified;
    const thenBody = this.blockInstrs(node.then, "value", resultType);
    const elseBody =
      node.else.kind === "ifExpr"
        ? this.ifExpr(node.else).instrs
        : this.blockInstrs(node.else, "value", resultType);
    const wasm = wasmValType(resultType);
    const lines = [
      ...condition.instrs,
      wasm === null ? "if" : `if (result ${wasm})`,
      ...indentLines(thenBody, 1),
      "else",
      ...indentLines(elseBody, 1),
      "end",
    ];
    return { instrs: lines, type: resultType };
  }

  /** `left |> right`: `right(left)`, or `right(left, args...)` when the right side is a call. */
  private pipe(node: HirPipe): Emitted {
    const first: HirArg = { kind: "arg", name: null, value: node.left, span: node.left.span };
    const right = node.right;
    if (right.kind === "call") {
      return this.call({ kind: "call", span: node.span, callee: right.callee, args: [first, ...right.args] });
    }
    if (right.kind === "ident") {
      return this.call({ kind: "call", span: node.span, callee: right, args: [first] });
    }
    this.report("E8942", node.span, "pipe into a non-callable expression");
    return placeholder();
  }

  private assign(node: HirAssign): Emitted {
    if (!ASSIGN_OPS.has(node.op)) {
      this.report("E8944", node.span, `operator '${node.op}'`);
      return placeholder();
    }
    if (node.target.kind === "ident") {
      const binding = this.lookup(node.target.name);
      if (binding === undefined) {
        this.report("E8947", node.target.span, `\`${node.target.name}\``);
        return placeholder();
      }
      const value = this.coerce(this.expr(node.value), binding.type, node.value.span);
      if (node.op === "=") {
        return { instrs: [...value.instrs, `local.tee ${binding.wat}`], type: binding.type };
      }
      const instruction =
        binding.type === "float"
          ? node.op === "+="
            ? "f64.add"
            : "f64.sub"
          : node.op === "+="
            ? "i64.add"
            : "i64.sub";
      if (binding.type !== "int" && binding.type !== "float") {
        this.report("E8944", node.span, `operator '${node.op}' on ${binding.type}`);
        return placeholder();
      }
      return {
        instrs: [
          `local.get ${binding.wat}`,
          ...value.instrs,
          instruction,
          `local.tee ${binding.wat}`,
        ],
        type: binding.type,
      };
    }
    if (node.target.kind === "member") {
      const field = this.fieldOf(node.target);
      if (field === null) return placeholder();
      if (node.op !== "=") {
        this.report("E8942", node.span, `'${node.op}' on a field`);
        return placeholder();
      }
      const object = this.expr(node.target.object);
      const objectLocal = this.scratchRaw("i32");
      const valueLocal = this.scratchRaw(wasmValType(field.type) ?? "i64");
      const value = this.coerce(this.expr(node.value), field.type, node.value.span);
      return {
        instrs: [
          ...object.instrs,
          `local.set ${objectLocal}`,
          ...value.instrs,
          `local.set ${valueLocal}`,
          `local.get ${objectLocal}`,
          `local.get ${valueLocal}`,
          storeInstr(field.type, field.offset),
          `local.get ${valueLocal}`,
        ],
        type: field.type,
      };
    }
    this.report("E8942", node.span, "assignment to a non-place expression");
    return placeholder();
  }

  private member(node: HirMember): Emitted {
    const field = this.fieldOf(node);
    if (field === null) return placeholder();
    const object = this.expr(node.object);
    return {
      instrs: [...object.instrs, loadInstr(field.type, field.offset)],
      type: field.type,
    };
  }

  /** The field a member access names, or `null` after reporting why it names none. */
  private fieldOf(node: HirMember): FieldLayout | null {
    const objectType = this.inferType(node.object);
    if (!isStructType(objectType)) {
      this.report("E8949", node.span, `\`${node.name}\` on ${objectType}`);
      return null;
    }
    const name = structTypeName(objectType);
    const layout = this.structs.get(name);
    const field = layout?.fields.find((candidate) => candidate.name === node.name);
    if (field === undefined) {
      this.report("E8949", node.span, `struct \`${name}\` has no field \`${node.name}\``);
      return null;
    }
    return field;
  }

  // ---- types --------------------------------------------------------------------------------

  /** The type of a value in an expression position, as far as the emitter can tell without the
   *  type checker. `unknown` when it cannot tell. */
  private inferType(node: HirExpr): WasmValueType {
    switch (node.kind) {
      case "listLiteral":
        return "unknown";
      case "literal":
        return literalType(node);
      case "ident": {
        const binding = this.lookup(node.name);
        if (binding !== undefined) return binding.type;
        if (this.consts.has(node.name)) return this.constTypes.get(node.name) ?? "unknown";
        return "unknown";
      }
      case "call": {
        if (node.callee.kind !== "ident") return "unknown";
        const name = node.callee.name;
        if (this.structs.has(name)) return `${STRUCT_PREFIX}${name}`;
        if (name === "print" && !this.functions.has("print")) return "unit";
        return this.functionReturns.get(name) ?? "unknown";
      }
      case "binary": {
        if (COMPARISON_OPS.has(node.op)) return "bool";
        if (node.op === "??") return "unknown";
        const left = this.inferType(node.left);
        const right = this.inferType(node.right);
        if (left === "unknown") return right;
        if (right === "unknown") return left;
        if (left === "float" || right === "float") return "float";
        return left;
      }
      case "unary":
        return node.op === "!" ? "bool" : this.inferType(node.operand);
      case "ifExpr":
        return this.blockType(node.then);
      case "assign":
        return this.inferType(node.value);
      case "member": {
        const objectType = this.inferType(node.object);
        if (!isStructType(objectType)) return "unknown";
        const layout = this.structs.get(structTypeName(objectType));
        return layout?.fields.find((field) => field.name === node.name)?.type ?? "unknown";
      }
      case "pipe":
        return "unknown";
      case "lambda":
      case "index":
      case "matchExpr":
        return "unknown";
    }
  }

  /** The type of a block used as a value: the type of its value expression, or `unit`. */
  private blockType(block: HirBlock): WasmValueType {
    if (block.value === null) return "unit";
    return this.inferType(block.value);
  }

  /** One type for two branches. `int` and `float` unify to `float` (the int is converted); two
   *  different types with no conversion are E8948. */
  private unify(a: WasmValueType, b: WasmValueType, span: Span): WasmValueType {
    if (a === b) return a;
    if (a === "unknown") return b;
    if (b === "unknown") return a;
    if ((a === "int" && b === "float") || (a === "float" && b === "int")) return "float";
    this.report("E8948", span, `a branch of type ${a} and a branch of type ${b}`);
    return a;
  }

  /** Resolve a Setu type annotation to the type of the emitted value. A type the target cannot
   *  represent is reported (E8945) and becomes `unknown`, which is lowered as `i64`. */
  private resolveType(type: HirType, span: Span, report = true): WasmValueType {
    const unsupported = (detail: string): WasmValueType => {
      if (report) this.report("E8945", span, detail);
      return "unknown";
    };
    if (type.kind === "typeOptional") return unsupported("an optional type `T?`");
    if (type.kind === "typeUnion") return unsupported("a union type `A | B`");
    if (type.kind === "fnType") return unsupported("a function type");
    if (type.args.length > 0) return unsupported(`the type \`${type.name}[...]\``);
    switch (type.name) {
      case "int":
        return "int";
      case "float":
        return "float";
      case "bool":
        return "bool";
      case "string":
      case "Text":
        return "string";
      case "unit":
      case "void":
        return "unit";
      case "bytes":
        return unsupported("`bytes`");
      default:
        break;
    }
    if (this.structs.has(type.name)) return `${STRUCT_PREFIX}${type.name}`;
    return unsupported(`the type \`${type.name}\``);
  }

  // ---- conversions --------------------------------------------------------------------------

  /** Convert an emitted value to `target`, or report E8948 when no conversion fits. */
  private coerce(value: Emitted, target: WasmValueType, span: Span): Emitted {
    if (target === "unknown" || value.type === target) return value;
    if (value.type === "unknown") {
      // The emitter does not know the value's type; it was lowered as i64.
      return this.convertFromInt(value, target, span);
    }
    switch (value.type) {
      case "int":
        return this.convertFromInt(value, target, span);
      case "float":
        if (target === "int") {
          return { instrs: [...value.instrs, "i64.trunc_sat_f64_s"], type: "int" };
        }
        break;
      case "bool":
        if (target === "int") {
          return { instrs: [...value.instrs, "i64.extend_i32_u"], type: "int" };
        }
        if (target === "float") {
          return { instrs: [...value.instrs, "i64.extend_i32_u", "f64.convert_i64_s"], type: "float" };
        }
        break;
      case "unit":
        if (wasmValType(target) !== null) {
          this.report("E8948", span, `a value of type unit where ${target} is needed`);
          return { instrs: zeroOf(target), type: target };
        }
        return value;
      default:
        break;
    }
    this.report("E8948", span, `a value of type ${value.type} where ${target} is needed`);
    return value;
  }

  /** `int` (i64) converted to another type: `float` widens, `bool` tests for non-zero. */
  private convertFromInt(value: Emitted, target: WasmValueType, span: Span): Emitted {
    if (target === "float") {
      return { instrs: [...value.instrs, "f64.convert_i64_s"], type: "float" };
    }
    if (target === "bool") {
      return { instrs: [...value.instrs, "i64.eqz", "i32.eqz"], type: "bool" };
    }
    this.report("E8948", span, `a value of type ${value.type} where ${target} is needed`);
    return value;
  }

  /** A value in a condition position: a `bool` already, or an `int` tested for non-zero. */
  private toBool(value: Emitted): Emitted {
    if (value.type === "bool") return value;
    if (value.type === "int" || value.type === "unknown") {
      return { instrs: [...value.instrs, "i64.eqz", "i32.eqz"], type: "bool" };
    }
    return value;
  }

  private coerceToBool(value: Emitted, span: Span): Emitted {
    if (value.type === "bool") return value;
    if (value.type === "int" || value.type === "unknown") return this.toBool(value);
    this.report("E8948", span, `a value of type ${value.type} where a condition is needed`);
    return { instrs: [...value.instrs, ...(value.type === "unit" ? ["i32.const 0"] : [])], type: "bool" };
  }

  // ---- scopes and locals --------------------------------------------------------------------

  private pushScope(): void {
    this.scopes.push(new Map<string, Binding>());
  }

  private withScope<T>(body: () => T): T {
    this.pushScope();
    try {
      return body();
    } finally {
      this.scopes.pop();
    }
  }

  private bind(name: string, binding: Binding): void {
    const scope = this.scopes[this.scopes.length - 1];
    if (scope !== undefined) scope.set(name, binding);
  }

  private lookup(name: string): Binding | undefined {
    for (let i = this.scopes.length - 1; i >= 0; i -= 1) {
      const binding = this.scopes[i]?.get(name);
      if (binding !== undefined) return binding;
    }
    return undefined;
  }

  /** A parameter's wat id: `$name`, or a mangled id when the name is one the module reserves. */
  private declareParam(name: string): string {
    const wat = this.uniqueLocalId(name);
    this.usedLocalIds.add(wat);
    return wat;
  }

  /** A `let` binding's wat id, and the `(local ...)` declaration it needs. */
  private declareLocal(name: string, type: WasmValueType): string {
    const wat = this.uniqueLocalId(name);
    this.usedLocalIds.add(wat);
    this.locals.push({ wat, wasm: wasmValType(type) ?? "i64" });
    return wat;
  }

  /** A temporary local the emitter needs (the pointer of a struct constructor, the pointer and
   *  the value of a field store), declared with the WebAssembly type it holds. */
  private scratchRaw(wasm: string): string {
    const wat = `$__setu_t${this.scratchCounter}`;
    this.scratchCounter += 1;
    this.locals.push({ wat, wasm });
    return wat;
  }

  /** A wat id for a Setu local name that is free in this function. */
  private uniqueLocalId(name: string): string {
    const base = name.startsWith(RESERVED_PREFIX) ? `setu${name}` : name;
    let candidate = `$${base}`;
    let suffix = 1;
    while (this.usedLocalIds.has(candidate)) {
      candidate = `$${base}_${suffix}`;
      suffix += 1;
    }
    return candidate;
  }

  /** The wat id of a Setu function or constant. A name the emitted module reserves (the runtime
   *  ids all start with `__setu`) is reported (E8947) and mangled. */
  private watId(name: string, span: Span): string {
    if (name.startsWith(RESERVED_PREFIX)) {
      this.report("E8947", span, `\`${name}\` is a name the emitted module reserves`);
      return `$setu${name}`;
    }
    return `$${name}`;
  }

  private newLabel(kind: string): string {
    const label = `$__setu_${kind}_${this.labelCounter}`;
    this.labelCounter += 1;
    return label;
  }

  // ---- the string pool ----------------------------------------------------------------------

  /** Intern one string: its record `[len:i32][bytes, padded to 4]` is appended to the data
   *  segment and its address returned. The same value interns once. */
  private intern(value: string): number {
    const known = this.stringOffsets.get(value);
    if (known !== undefined) return known;
    const offset = this.dataCursor;
    const bytes = new TextEncoder().encode(value);
    const record: number[] = [];
    const length = bytes.length;
    record.push(length & 0xff, (length >>> 8) & 0xff, (length >>> 16) & 0xff, (length >>> 24) & 0xff);
    for (const byte of bytes) record.push(byte);
    while (record.length % 4 !== 0) record.push(0);
    this.stringPool.push(value);
    this.stringOffsets.set(value, offset);
    this.dataBytes.push(...record);
    this.dataCursor = offset + record.length;
    return offset;
  }

  /** The heap pointer's initial value: the first 8-byte aligned address after the data segment. */
  private heapBase(): number {
    return alignAtLeast(alignTo(DATA_BASE + this.dataBytes.length, 8));
  }

  // ---- the module text ----------------------------------------------------------------------

  private assemble(module: HirModule): string {
    const lines: string[] = [];
    lines.push(";; Generated by the Setu WASM backend (WP-093). Do not edit.");
    lines.push(";; WebAssembly Text format (.wat): one module, one linear memory, one bump allocator.");
    if (module.name !== null) lines.push(`;; Setu module: ${module.name}`);
    lines.push("(module");

    // The host imports first: an import must precede every definition of the same index space.
    const hosts = HOST_IMPORTS.filter((host) => this.usedHosts.has(host.forType));
    if (hosts.length > 0) {
      lines.push("  ;; host imports (print, one per value type the module prints)");
      for (const host of hosts) lines.push(hostImportLine(host));
    }

    const heapBase = this.heapBase();
    const pages = Math.max(this.memoryPages, Math.ceil(heapBase / WASM_PAGE_BYTES) + 1);
    lines.push(`  ;; linear memory: ${pages} page(s) of ${WASM_PAGE_BYTES} bytes, exported as "memory"`);
    lines.push(`  (memory (export "memory") ${pages})`);
    lines.push("  ;; the bump pointer: the first free address after the string constants");
    lines.push(`  (global ${HEAP_GLOBAL} (mut i32) (i32.const ${heapBase}))`);

    lines.push("  ;; the indirect-call table: one slot per Setu function, in declaration order");
    lines.push(INDIRECT_SIG_LINE);
    if (this.functionOrder.length > 0) {
      lines.push(`  (table ${TABLE_NAME} ${this.functionOrder.length} funcref)`);
      lines.push(
        `  (elem (table ${TABLE_NAME}) (i32.const 0) func ${this.functionOrder.join(" ")})`,
      );
    } else {
      lines.push(`  (table ${TABLE_NAME} 0 funcref)`);
    }

    if (this.dataBytes.length > 0) {
      lines.push("  ;; string constants: [len:i32][bytes, utf-8, padded to 4], from address 8 on");
      lines.push(`  (data (i32.const ${DATA_BASE}) ${watDataString(this.dataBytes)})`);
    }

    if (this.inlineRuntime) {
      lines.push("  ;; runtime (src/backend/wasm/runtime.ts)");
      lines.push(...runtimeLines());
    }

    if (this.notes.length > 0) {
      lines.push("  ;; declarations that emit no code");
      for (const note of this.notes) lines.push(`  ${note}`);
    }

    lines.push("  ;; Setu functions");
    lines.push(...this.funcBlocks);

    if (this.exportsList.length > 0) {
      lines.push("  ;; exports");
      lines.push(...this.exportsList);
    }

    lines.push(")");
    return `${lines.join("\n")}\n`;
  }

  // ---- output -------------------------------------------------------------------------------

  private report(code: WasmBackendDiagnosticCode, span: Span, detail: string): void {
    const record = WASM_BACKEND_DIAGNOSTIC_RECORDS[code];
    this.diagnostics.push({
      code: record.code,
      severity: record.severity,
      title: record.title,
      cause: `${record.cause} (${detail})`,
      fix: record.fix,
      span,
    });
  }
}

/** Emit one HIR module as a WebAssembly Text format module.
 *
 * Pure: the same module and options always give the same text and the same diagnostics. The text
 * ends in one newline. See the module comment for what is emitted and what is reported. */
export function emitWasmModule(module: HirModule, options: WasmEmitOptions = {}): WasmEmitResult {
  const emitter = new WasmEmitter(
    (options.runtime ?? "inline") === "inline",
    Math.max(1, options.memoryPages ?? 1),
  );
  const code = emitter.emitModule(module);
  return { code, diagnostics: emitter.diagnostics };
}

// ---- literals ----------------------------------------------------------------------------------

/** The type of a literal value, as far as the emitter can tell without the type checker. */
function literalType(node: HirLiteral): WasmValueType {
  switch (node.literalKind) {
    case "int":
    case "byte":
      return "int";
    case "float":
      return "float";
    case "bool":
      return "bool";
    case "string":
    case "rawString":
    case "multilineString":
      return "string";
    default:
      return "unknown";
  }
}

/** The value of a Setu int literal as a decimal `i64.const` operand: the source spelling with
 *  its underscores dropped and its `0x`/`0b`/`0o` prefix read, because the text format takes
 *  decimal and hex integers only. `null` when the spelling is not an integer. */
function intLiteralValue(text: string): string | null {
  const digits = text.replace(/_/g, "");
  if (!/^(0[xX][0-9a-fA-F]+|0[bB][01]+|0[oO][0-7]+|[0-9]+)$/.test(digits)) return null;
  try {
    return BigInt(digits).toString();
  } catch {
    return null;
  }
}

/** The value of a Setu float literal as a text-format `f64.const` operand: the text format
 *  wants a digit before and after the point, so `.5` becomes `0.5` and `1.` becomes `1.0`. */
function floatLiteralValue(text: string): string | null {
  const digits = text.replace(/_/g, "");
  if (!/^[0-9]*\.?[0-9]*([eE][+-]?[0-9]+)?$/.test(digits) || !/[0-9]/.test(digits)) return null;
  let out = digits;
  if (out.startsWith(".")) out = `0${out}`;
  if (out.includes(".") && (out.endsWith(".") || /[eE]/.test(out))) {
    const exponent = out.search(/[eE]/);
    if (exponent === -1) out = `${out}0`;
    else if (out.charAt(exponent - 1) === ".") out = `${out.slice(0, exponent)}0${out.slice(exponent)}`;
  }
  return out;
}

/** The content of a `"..."` or `'...'` literal, without its quotes. */
function stripQuotes(text: string): string {
  if (text.length >= 2 && text.charAt(0) === text.charAt(text.length - 1)) {
    return text.slice(1, text.length - 1);
  }
  return text;
}

/** The content of a `"""..."""` literal, without its three quotes. */
function stripTripleQuotes(text: string): string {
  if (text.length >= 6 && text.startsWith('"""') && text.endsWith('"""')) {
    return text.slice(3, text.length - 3);
  }
  return stripQuotes(text);
}

/** Decode the escapes a Setu string literal allows (`\\`, `\n`, `\t`, `\r`, `\0`, `\"`, `\'`,
 *  `\xNN`, `\u{...}`) to the text they stand for. An escape the lexer would reject is kept as
 *  written: the emitter never invents a value. */
function decodeEscapes(content: string): string {
  let out = "";
  for (let i = 0; i < content.length; i += 1) {
    const ch = content.charAt(i);
    if (ch !== "\\" || i + 1 >= content.length) {
      out += ch;
      continue;
    }
    const next = content.charAt(i + 1);
    switch (next) {
      case "n":
        out += "\n";
        i += 1;
        continue;
      case "t":
        out += "\t";
        i += 1;
        continue;
      case "r":
        out += "\r";
        i += 1;
        continue;
      case "0":
        out += "\0";
        i += 1;
        continue;
      case "\\":
        out += "\\";
        i += 1;
        continue;
      case '"':
        out += '"';
        i += 1;
        continue;
      case "'":
        out += "'";
        i += 1;
        continue;
      case "x": {
        const digits = content.slice(i + 2, i + 4);
        if (/^[0-9a-fA-F]{2}$/.test(digits)) {
          out += String.fromCharCode(Number.parseInt(digits, 16));
          i += 3;
          continue;
        }
        break;
      }
      case "u": {
        if (content.charAt(i + 2) === "{") {
          const end = content.indexOf("}", i + 3);
          const digits = end === -1 ? "" : content.slice(i + 3, end);
          const code = /^[0-9a-fA-F]+$/.test(digits) ? Number.parseInt(digits, 16) : Number.NaN;
          if (end !== -1 && Number.isFinite(code) && code <= 0x10ffff) {
            out += String.fromCodePoint(code);
            i = end;
            continue;
          }
        }
        break;
      }
      default:
        break;
    }
    out += ch;
  }
  return out;
}

/** Decode a raw string (`r"..."`, `r'...'`): only `\"` and `\\` are escapes; every other
 *  backslash is literal. */
function decodeRawString(text: string): string {
  const quote = text.charAt(1);
  const content = text.slice(2, text.endsWith(quote) ? text.length - 1 : text.length);
  let out = "";
  for (let i = 0; i < content.length; i += 1) {
    const ch = content.charAt(i);
    if (ch === "\\" && i + 1 < content.length) {
      const next = content.charAt(i + 1);
      if (next === quote || next === "\\") {
        out += next;
        i += 1;
        continue;
      }
    }
    out += ch;
  }
  return out;
}

/** The numeric value of a byte literal (`b'a'`, `b'\x7f'`), or `null` when it cannot be read. */
function decodeByte(text: string): number | null {
  if (!text.startsWith("b'")) return null;
  const inner = text.endsWith("'") ? text.slice(2, text.length - 1) : text.slice(2);
  if (inner === "\\" || inner === "\\'") return inner.charCodeAt(1);
  if (inner === "\\0") return 0;
  const hex = /^\\x([0-9a-fA-F]{2})$/.exec(inner);
  if (hex !== null) {
    const digits = hex[1];
    return digits === undefined ? null : Number.parseInt(digits, 16);
  }
  if (inner.length === 1) return inner.charCodeAt(0);
  return null;
}

/** The bytes of a data segment as a text-format string: printable ASCII as itself, every other
 *  byte as a `\XX` escape. */
function watDataString(bytes: readonly number[]): string {
  let out = '"';
  for (const byte of bytes) {
    if (byte === 0x22) out += '\\"';
    else if (byte === 0x5c) out += "\\\\";
    else if (byte >= 0x20 && byte <= 0x7e) out += String.fromCharCode(byte);
    else out += `\\${byte.toString(16).padStart(2, "0")}`;
  }
  return `${out}"`;
}

/** A double-quoted string for an export name. */
function quote(value: string): string {
  return JSON.stringify(value);
}

/** `value`, but never below the first heap address: an empty data segment still leaves the
 *  reserved bytes 0..7 behind. */
function alignAtLeast(value: number): number {
  return Math.max(value, DATA_BASE);
}
