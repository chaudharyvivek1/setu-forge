/** Setu compiler — the C++20 backend: expressions, statements and declarations (WP-090).
 *
 * `emitCppModule(hir)` lowers one HIR module to C++ source text. The input is the same
 * `HirModule` the JavaScript backend (`src/backend/js/emit.ts`), the Python backend
 * (`src/backend/py/emit.ts`), the Java backend (`src/backend/java/emit.ts`) and the Go backend
 * (`src/backend/go/emit.ts`) take from `src/hir/lower.ts`. The emitter is a pure function
 * `HirModule -> { code, diagnostics }`: the same module always gives byte-identical text and the
 * same diagnostics.
 *
 * ## The mapping (BACK-008)
 *
 * The plan's mapping for this target is: value types, `std::variant`, `std::expected`, RAII for
 * `defer`. This work package emits the type-directed part of it:
 *
 *   Setu                    C++
 *   ----                    ---
 *   int                     std::int64_t
 *   float                   double
 *   string                  std::string
 *   bool                    bool
 *   bytes                   std::vector<std::uint8_t>
 *   unit                    std::monostate (void as a function result)
 *   T?                      std::optional<T>
 *   Option[T]               std::optional<T>
 *   Result[T, E]            std::expected<T, E>
 *   list[T] / List[T]       std::vector<T>
 *   map[K, V] / Map[K, V]   std::map<K, V>
 *   set[T] / Set[T]         std::set<T>
 *   queue[T]                std::deque<T>
 *   fn(A) -> B              std::function<B(A)>
 *   struct S { ... }        struct S { ... };   (a field per field, `operator==`, `setu_show()`)
 *   enum E { A, B(x) }      struct E { enum class Tag; Tag tag; std::variant payload;
 *                                    static factories; operator==; setu_show(); }
 *   fn f(x: int) -> int     inline std::int64_t f(std::int64_t x) { ... }
 *   generic fn f<T>(x: T)   template <class T> inline T f(T x) { ... }
 *   let mut x = 1           std::int64_t x = 1LL;
 *   let x = 1               const std::int64_t x = 1LL;
 *   if / else               if (setu_rt::truthy(c)) { ... } else { ... }
 *   if as a value           cond ? a : b, or an immediately-invoked lambda when a branch has
 *                           statements
 *   while c { }             while (setu_rt::truthy(c)) { }
 *   for p in xs { }         for (auto&& p : xs) { }
 *   match                   switch (subject) { ... } when the subject is an int, a bool, a char
 *                           or an enum and every arm is a literal, an enum variant, a name, `_`
 *                           or an or-pattern of those; otherwise an if-chain of the same tests.
 *                           Both are wrapped in an immediately-invoked lambda, so a `match` is an
 *                           expression and an arm may hold statements.
 *   a + b                   setu_rt::add(a, b)  (also concatenates two sequences)
 *   a == b                  setu_rt::eq(a, b)
 *   a[i]                    setu_rt::index(a, i)  (bounds-checked, returns a reference)
 *   a.b                     a.b when the receiver's type is a struct of this module
 *   Some(x) / None          std::optional<T>(x) / std::nullopt (contextually), else setu_rt::some(x)
 *   Ok(x) / Err(e)          std::expected<T, E>(x) / std::unexpected(e) (contextually), else
 *                           setu_rt::ok(x) / setu_rt::err(e)
 *   x.unwrap()              x.value()
 *   x.unwrapOr(d)           x.value_or(d)
 *   x.unwrapOrElse(f)       setu_rt::unwrap_or_else(x, f)
 *   x.isSome() / x.isNone() x.has_value() / !x.has_value()
 *   x.isOk() / x.isErr()    x.has_value() / !x.has_value()
 *   x.unwrapErr()           x.error()
 *   x.expect(m)             setu_rt::expect(x, m)
 *   defer body              auto setu_defer_N = setu_rt::defer([&]() { ... });  (RAII: the guard's
 *                           destructor runs the body when the scope ends, on every exit path)
 *   guard c else { body }   if (!setu_rt::truthy(c)) { ...body... }
 *   print(x)                setu_rt::print(x)
 *   len(x)                  setu_rt::len(x)
 *   a |> f                  f(a);  a |> f(b)  f(a, b)
 *   Mutex.new(v)            setu_rt::mutex_new(v)        a setu_rt::Mutex<T> over std::mutex
 *   m.with(f) / m.value     m.with(f) / m.value()        lock, apply, store / read under the lock
 *   Thread.spawn(f)         setu_rt::thread_spawn(f)     a setu_rt::Thread over std::thread
 *   t.join()                t.join()                     std::thread::join
 *   channel[T](cap: n)      setu_rt::channel_new<T>(n)   a setu_rt::Channel<T>, a bounded queue
 *   c.send(v)/recv()/close()  c.send(v) / c.recv() / c.close()   mutex + condition_variable
 *
 * The emitted file is one translation unit: the includes the shim needs, the runtime shim
 * (`src/backend/cpp/runtime.ts`, in `namespace setu_rt`), then `namespace setu` holding the
 * module's structs and enums in dependency order, its type aliases, the prototypes of its
 * functions, its constants, the function definitions and `setu_init()` / `setu_run()`, and
 * finally `int main()` at global scope, which runs the module's top-level statements.
 *
 * ## Concurrency (WP-5.1.4)
 *
 * The std.sync mapping is `src/backend/cpp/concurrency.ts`. The front end parses the std.sync
 * operations as ordinary member calls (there is no `spawn` node: the parser rejects the keyword,
 * E2001), so the emitter dispatches on those names, and on the receiver's type — a mutex is a
 * `setu_rt::Mutex<T>` and a channel a `setu_rt::Channel<T>`, so a `.with` on a struct is never
 * mistaken for a mutex's. The helpers live in `CPP_CONCURRENCY_SOURCE`, spliced into the shim by
 * `runtimeLines({ concurrency: true })` together with the standard headers they need
 * (`CPP_CONCURRENCY_HEADERS`), and only when the module uses a std.sync construct
 * (`cppUsesSync`): a module that uses none emits byte-identical text to what WP-090 emitted,
 * headers included. Because this backend is typed, a closure can cross a thread here
 * (`std::thread` copies it), so `Thread.spawn(fn() { ... })` is emitted rather than reported;
 * the emitted lambda captures by reference, so a thread started from a closure must be joined in
 * the scope that created it.
 *
 * ## Types the source leaves out
 *
 * The HIR carries the type annotations the programmer wrote; the type checker (PASS-010) has not
 * fed the backend yet, so nothing here is inferred by the compiler. The emitter therefore does
 * its own local inference for what C++ needs: a `let` without an annotation is `auto`, a lambda
 * parameter without one is a generic-lambda `auto`, and a *function* parameter without one is
 * E9309 (C++ has no such thing) and becomes the erased runtime value. The emitter also records
 * the type of every local, every struct field, every function result and every constructor so
 * that it can tell `p.x` from an unmapped member access and `match` on an enum from `match` on
 * an int. Where it cannot tell, it says so (E9308, E9313) rather than guessing.
 *
 * ## What is reported (E93xx)
 *
 *   E9301  a trait, an impl, an agent or a task: not emitted by this work package
 *   E9302  `try` / `catch` / `throw` (the plan maps Setu exceptions to std::expected) and
 *          `async fn` (the async mapping is a later work package)
 *   E9303  an `import`: kept as a comment
 *   E9304  an operator with no C++ mapping
 *   E9305  a name or a method with no C++ form
 *   E9306  a named argument: passed positionally, the name is dropped
 *   E9307  a pattern with no C++ form: the arm is emitted inert
 *   E9308  a type with no C++ mapping (a union, or a name the module does not declare)
 *   E9309  a function parameter with no type annotation
 *   E9310  a generic parameter bound (a trait bound) that C++ cannot express here
 *   E9311  a built-in type constructor applied to the wrong number of type arguments
 *   E9312  a struct field that would make the struct contain itself by value
 *   E9313  a member access whose receiver type the emitter cannot resolve
 *
 * Every construct the backend leaves out is reported and the rest of the module is still
 * emitted, so one diagnostic never hides the others. The diagnostics of one run are in the order
 * the emitter meets them and are deduplicated, so a type that is rendered twice (once for a
 * prototype and once for the definition) is reported once.
 *
 * ## Names
 *
 * A Setu name is emitted as written, except a C++ keyword and the handful of names the emitted
 * file reserves (`main`, `setu_rt`, `setu_init`, `setu_run`), which get one trailing underscore
 * at every use. A generated temporary is `setu_<what>_<n>`, numbered from 0 in emission order
 * and never one of the names the module itself uses.
 *
 * ## What this package does not do
 *
 * No C++ toolchain is assumed: the emitter is checked structurally, and a C++ compiler (when one
 * happens to be on the PATH) is what would confirm the text compiles. Gaps: traits and impls are
 * not emitted, so a method call is E9305; the standard library is not mapped, so a call to it is
 * E9305 and an import is E9303; `try`/`catch`/`throw` are not lowered to std::expected; `async`
 * is not lowered; a Setu `int` literal wider than 64 bits is emitted as written.
 *
 * Plan: BACK-008 (C++20 backend), WP-090.
 */

import type { LiteralKind } from "../../frontend/ast.js";
import type { Diagnostic, Span } from "../../frontend/token.js";
import type {
  HirAssign,
  HirBinary,
  HirCall,
  HirConst,
  HirDeclaration,
  HirEnum,
  HirExpr,
  HirFunction,
  HirIfExpr,
  HirIfStmt,
  HirLambda,
  HirLetStmt,
  HirLiteral,
  HirMatchExpr,
  HirMember,
  HirModule,
  HirNode,
  HirParam,
  HirPattern,
  HirPipe,
  HirStmt,
  HirStruct,
  HirType,
  HirTypeRef,
  HirUnary,
} from "../../hir/hir.js";
import { hirChildren } from "../../hir/hir.js";
import {
  CPP_BACKEND_DIAGNOSTIC_RECORDS,
  type CppBackendDiagnosticCode,
} from "./diagnostics.js";
import {
  CPP_NAMESPACE,
  CPP_ATOMICS_HEADERS,
  CPP_ATOMICS_SOURCE,
  CPP_CONCURRENCY_HEADERS,
  CPP_CONCURRENCY_SOURCE,
  CPP_RUNTIME_HEADERS,
  CPP_RUNTIME_NAMESPACE,
  CPP_RUNTIME_SOURCE,
} from "./runtime.js";
import {
  CHANNEL_CAPACITY_ARG,
  CHANNEL_RECV_METHOD,
  CHANNEL_TYPE_NAME,
  CPP_CHANNEL_CLASS,
  CPP_MUTEX_CLASS,
  CPP_THREAD_TYPE,
  MUTEX_CONSTRUCTOR_METHOD,
  MUTEX_CONSTRUCTOR_OBJECT,
  MUTEX_VALUE_MEMBER,
  THREAD_OBJECT,
  THREAD_SPAWN_METHOD,
  cppChannelNew,
  cppChannelType,
  cppMutexNew,
  cppMutexType,
  cppSyncMethodCall,
  cppThreadSpawn,
  cppUsesSync,
  isChannelCtor,
} from "./concurrency.js";
import {
  ATOMIC_FETCH_ADD_METHOD,
  ATOMIC_LOAD_METHOD,
  ATOMIC_STORE_METHOD,
  ATOMIC_TYPE_NAME,
  CPP_ATOMIC_CLASS,
  DEFAULT_MEMORY_ORDER,
  atomicElementOfType,
  cppAtomicFetchAdd,
  cppAtomicLoad,
  cppAtomicNew,
  cppAtomicStore,
  cppAtomicType,
  cppMemoryOrderOf,
  cppUsesAtomics,
  type MemoryOrder,
} from "./atomic.js";

export { CPP_BACKEND_DIAGNOSTIC_RECORDS };
export type { CppBackendDiagnosticCode };

/** Options of one emit run. */
export interface CppEmitOptions {
  /** `"inline"` (the default) puts the runtime shim and the headers it needs in the emitted
   *  file, so `g++ -std=c++23 module.cpp` compiles it on its own; `"none"` omits both, for a
   *  caller that compiles the shim as a separate header included before the module. */
  readonly runtime?: "inline" | "none";
}

/** The result of emitting one module: the C++ text and the pass's own diagnostics. */
export interface CppEmitResult {
  readonly code: string;
  readonly diagnostics: readonly Diagnostic[];
}

// ---- constants ---------------------------------------------------------------------------------

const INDENT = "  ";
const NS = CPP_NAMESPACE;
const RT = CPP_RUNTIME_NAMESPACE;

/** The primitive types (LANG-015) and the C++ type each is written as. */
const PRIMITIVE_TYPES: Readonly<Record<string, string>> = Object.freeze({
  int: "std::int64_t",
  float: "double",
  string: "std::string",
  bool: "bool",
  bytes: "std::vector<std::uint8_t>",
  unit: "std::monostate",
});

/** One built-in type constructor: its arity and how it is written in C++. */
interface TypeConstructor {
  readonly arity: number;
  readonly render: (args: readonly string[]) => string;
}

const TYPE_CONSTRUCTORS: Readonly<Record<string, TypeConstructor>> = Object.freeze({
  Option: { arity: 1, render: (a) => `std::optional<${a[0] ?? `${RT}::Value`}>` },
  Result: {
    arity: 2,
    render: (a) => `std::expected<${a[0] ?? `${RT}::Value`}, ${a[1] ?? `${RT}::Value`}>`,
  },
  list: { arity: 1, render: (a) => `std::vector<${a[0] ?? `${RT}::Value`}>` },
  List: { arity: 1, render: (a) => `std::vector<${a[0] ?? `${RT}::Value`}>` },
  map: { arity: 2, render: (a) => `std::map<${a[0] ?? `${RT}::Value`}, ${a[1] ?? `${RT}::Value`}>` },
  Map: { arity: 2, render: (a) => `std::map<${a[0] ?? `${RT}::Value`}, ${a[1] ?? `${RT}::Value`}>` },
  set: { arity: 1, render: (a) => `std::set<${a[0] ?? `${RT}::Value`}>` },
  Set: { arity: 1, render: (a) => `std::set<${a[0] ?? `${RT}::Value`}>` },
  queue: { arity: 1, render: (a) => `std::deque<${a[0] ?? `${RT}::Value`}>` },
});

/** The C++ keywords and alternative tokens: a Setu name spelled like one gets a trailing
 *  underscore at every use. */
const CPP_KEYWORDS: ReadonlySet<string> = new Set([
  "alignas", "alignof", "and", "and_eq", "asm", "auto", "bitand", "bitor", "bool", "break",
  "case", "catch", "char", "char8_t", "char16_t", "char32_t", "class", "compl", "concept",
  "const", "consteval", "constexpr", "constinit", "const_cast", "continue", "co_await",
  "co_return", "co_yield", "decltype", "default", "delete", "do", "double", "dynamic_cast",
  "else", "enum", "explicit", "export", "extern", "false", "float", "for", "friend", "goto",
  "if", "inline", "int", "long", "mutable", "namespace", "new", "noexcept", "not", "not_eq",
  "nullptr", "operator", "or", "or_eq", "private", "protected", "public", "register",
  "reinterpret_cast", "requires", "return", "short", "signed", "sizeof", "static",
  "static_assert", "static_cast", "struct", "switch", "template", "this", "thread_local",
  "throw", "true", "try", "typedef", "typeid", "typename", "union", "unsigned", "using",
  "virtual", "void", "volatile", "wchar_t", "while", "xor", "xor_eq",
]);

/** The names the emitted file itself defines at namespace or global scope: a Setu declaration
 *  spelled like one of these gets a trailing underscore too. */
const CPP_RESERVED: ReadonlySet<string> = new Set([
  "main",
  "setu_rt",
  "setu_init",
  "setu_run",
  "setu_show",
  "setu_subj",
]);

/** The C++ spelling of a Setu name. */
function cppIdent(name: string): string {
  if (CPP_KEYWORDS.has(name) || CPP_RESERVED.has(name)) return `${name}_`;
  return name;
}

/** The C++ spelling of a struct field: a field named `setu_show` would collide with the
 *  `setu_show()` member the struct carries, so it gets the trailing underscore too. */
function fieldIdent(name: string): string {
  const ident = cppIdent(name);
  return ident === "setu_show" ? "setu_show_" : ident;
}

/** The C++ type text of a primitive literal kind, for inference. */
function literalType(kind: LiteralKind): string | null {
  switch (kind) {
    case "int":
      return "std::int64_t";
    case "float":
      return "double";
    case "string":
    case "rawString":
    case "multilineString":
      return "std::string";
    case "char":
      return "char";
    case "byte":
      return "std::uint8_t";
    case "bool":
      return "bool";
    case "none":
      return null;
  }
}

/** Split a C++ type text into its base name and its top-level type arguments:
 *  `std::map<std::string, std::int64_t>` -> `{ base: "std::map", args: ["std::string",
 *  "std::int64_t"] }`. `null` when the text is not a template-id. */
function typeApplication(text: string): { base: string; args: string[] } | null {
  const lt = text.indexOf("<");
  if (lt === -1 || !text.endsWith(">")) return null;
  const base = text.slice(0, lt);
  const inner = text.slice(lt + 1, -1);
  const args: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner.charAt(i);
    if (ch === "<") depth += 1;
    else if (ch === ">") depth -= 1;
    else if (ch === "," && depth === 0) {
      args.push(inner.slice(start, i).trim());
      start = i + 1;
    }
  }
  args.push(inner.slice(start).trim());
  return { base, args };
}

// ---- literal helpers ---------------------------------------------------------------------------

/** The text between the quotes of a quoted literal: `quotes` is 1 for a string or char literal
 *  and 3 for a triple-quoted string. */
function quotedContent(text: string, quotes: number): string {
  const quote = text.charAt(0);
  const content = text.slice(quotes);
  const close = quote.repeat(quotes);
  return content.endsWith(close) ? content.slice(0, content.length - quotes) : content;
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

/** The decimal value of an integer literal as Setu writes it: decimal with optional leading
 *  zeros, or `0x` / `0b` / `0o`, with `_` separators. C++ has no `0o` prefix and reads a leading
 *  zero as octal, so the value is rewritten rather than copied. `null` when it cannot be read. */
function parseIntegerLiteral(text: string): string | null {
  const digits = text.replace(/_/g, "");
  let value: bigint;
  try {
    if (/^0[xX][0-9a-fA-F]+$/.test(digits)) value = BigInt(digits);
    else if (/^0[bB][01]+$/.test(digits)) value = BigInt(digits);
    else if (/^0[oO][0-7]+$/.test(digits)) value = BigInt(`0o${digits.slice(2)}`);
    else if (/^[0-9]+$/.test(digits)) value = BigInt(digits);
    else return null;
  } catch {
    return null;
  }
  return value.toString();
}

/** A C++ string literal for `value`, double-quoted, with the characters C++ would otherwise
 *  read differently escaped. A control character is written as a three-digit octal escape, which
 *  C++ always ends after three digits, so it can never swallow the character that follows. */
function cppString(value: string): string {
  let out = '"';
  for (const ch of value) {
    switch (ch) {
      case "\\":
        out += "\\\\";
        continue;
      case '"':
        out += '\\"';
        continue;
      case "\n":
        out += "\\n";
        continue;
      case "\r":
        out += "\\r";
        continue;
      case "\t":
        out += "\\t";
        continue;
      default:
        break;
    }
    const code = ch.codePointAt(0) ?? 0;
    if (code < 0x20 || code === 0x7f) {
      out += `\\${code.toString(8).padStart(3, "0")}`;
      continue;
    }
    out += ch;
  }
  return `${out}"`;
}

/** A C++ character literal for the one-character text `value`. */
function cppChar(value: string): string {
  const code = value.codePointAt(0) ?? 0;
  switch (value) {
    case "\\":
      return "'\\\\'";
    case "'":
      return "'\\''";
    case "\n":
      return "'\\n'";
    case "\r":
      return "'\\r'";
    case "\t":
      return "'\\t'";
    case "\0":
      return "'\\0'";
    default:
      break;
  }
  if (code < 0x20 || code === 0x7f) return `static_cast<char>(${code})`;
  return `'${value}'`;
}

/** True when a block's last statement leaves the block: a `return` or a `throw`. */
function endsWithReturn(block: { readonly statements: readonly HirStmt[] }): boolean {
  const last = block.statements[block.statements.length - 1];
  return last !== undefined && (last.kind === "returnStmt" || last.kind === "throwStmt");
}

/** Every name the module uses, so a generated temporary can avoid all of them. */
function collectNames(node: HirNode, into: Set<string>): void {
  const record = node as unknown as Record<string, unknown>;
  const name = record["name"];
  if (typeof name === "string") into.add(name);
  const structName = record["structName"];
  if (typeof structName === "string") into.add(structName);
  const enumName = record["enumName"];
  if (typeof enumName === "string") into.add(enumName);
  for (const child of hirChildren(node)) collectNames(child, into);
}

// ---- the emitter -------------------------------------------------------------------------------

class CppEmitter {
  private out: string[] = [];
  private readonly reportedDiagnostics: Diagnostic[] = [];
  private readonly reported = new Set<string>();
  private readonly structs = new Map<string, HirStruct>();
  private readonly enums = new Map<string, HirEnum>();
  private readonly aliases = new Map<string, HirType>();
  private readonly functions = new Map<string, HirFunction>();
  private readonly constTypes = new Map<string, string | null>();
  private readonly scopes: Array<Map<string, string | null>> = [];
  private readonly typeParams: Array<Set<string>> = [];
  private readonly erasedFields = new Set<string>();
  private readonly taken = new Set<string>();
  private tmpIndex = 0;
  /** The function whose body is being emitted, for `return` and the fall-through check. `null`
   *  inside a lambda, an `if` expression, a `match` or the module initialiser: a `return` there
   *  returns from the lambda, whose result type is deduced. */
  private current: { ret: string; declared: HirType } | null = null;
  private readonly inlineRuntime: boolean;

  constructor(inlineRuntime: boolean) {
    this.inlineRuntime = inlineRuntime;
  }

  /** The diagnostics the run has reported, in the order they were met. */
  get diagnostics(): readonly Diagnostic[] {
    return this.reportedDiagnostics;
  }

  // ---- the module ------------------------------------------------------------------------------

  emitModule(module: HirModule): string {
    this.collect(module);

    this.push("// Generated by the Setu compiler (setu-forge) -- C++20 backend (WP-090).", 0);
    this.push(`// Module: ${module.name ?? "<anonymous>"}`, 0);
    this.push("// Do not edit: this file is generated from Setu source.", 0);
    this.push("//", 0);
    this.push("// Value model: int -> std::int64_t, float -> double, string -> std::string,", 0);
    this.push("// bool -> bool, Option[T] -> std::optional<T>, Result[T, E] -> std::expected<T, E>,", 0);
    this.push("// list[T] -> std::vector<T>, map[K, V] -> std::map<K, V>.", 0);
    this.push(
      "// std::expected is a C++23 library feature: compile this file with -std=c++23.",
      0,
    );
    this.push("", 0);
    // The concurrency and atomics blocks of the shim and the standard headers they need are
    // spliced in only when the module uses a std.sync construct or an atomic, so a module that
    // uses neither emits exactly the WP-090 text — headers and shim included.
    const concurrency = cppUsesSync(module);
    const atomics = cppUsesAtomics(module);
    const extraHeaders = [
      ...(concurrency ? CPP_CONCURRENCY_HEADERS : []),
      ...(atomics ? CPP_ATOMICS_HEADERS : []),
    ];
    const headers =
      extraHeaders.length > 0
        ? [...new Set([...CPP_RUNTIME_HEADERS, ...extraHeaders])].sort()
        : CPP_RUNTIME_HEADERS;
    for (const header of headers) this.push(`#include <${header}>`, 0);
    this.push("", 0);
    if (this.inlineRuntime) {
      this.push(`namespace ${RT} {`, 0);
      this.push("", 0);
      this.push(CPP_RUNTIME_SOURCE, 0);
      if (concurrency) {
        this.push("", 0);
        this.push(CPP_CONCURRENCY_SOURCE, 0);
      }
      if (atomics) {
        this.push("", 0);
        this.push(CPP_ATOMICS_SOURCE, 0);
      }
      this.push("", 0);
      this.push(`}  // namespace ${RT}`, 0);
      this.push("", 0);
    } else if (concurrency || atomics) {
      // A std.sync or atomic module emitted without the inline shim calls helpers
      // CPP_RUNTIME_SOURCE does not define, so the file records which runtime source the caller
      // must compile (WP-5.1.4, WP-5.4.3).
      if (concurrency) {
        this.push("// This module uses std.sync: the runtime shim compiled as the setu_rt namespace must", 0);
        this.push("// include the concurrency helpers — cppRuntimeSource({ concurrency: true }) of", 0);
        this.push("// src/backend/cpp/runtime.ts; CPP_RUNTIME_SOURCE alone does not define them.", 0);
        this.push("", 0);
      }
      if (atomics) {
        this.push("// This module uses atomic: the runtime shim compiled as the setu_rt namespace must", 0);
        this.push("// include the atomic helpers — cppRuntimeSource({ atomics: true }) of", 0);
        this.push("// src/backend/cpp/runtime.ts; CPP_RUNTIME_SOURCE alone does not define them.", 0);
        this.push("", 0);
      }
    }
    this.push(`namespace ${NS} {`, 0);
    this.push("", 0);

    for (const declaration of module.imports) {
      this.report("E9303", declaration.span, `import "${declaration.path}"`);
      this.push(`// import ${declaration.path} -- not mapped by the C++ backend (E9303)`, 1);
    }
    if (module.imports.length > 0) this.push("", 1);

    for (const type of this.orderedTypes(module)) {
      if (type.kind === "struct") this.emitStruct(type);
      else this.emitEnum(type);
      this.push("", 1);
    }

    for (const declaration of module.declarations) {
      if (declaration.kind !== "typeAlias") continue;
      this.emitAlias(declaration.name, declaration.type);
      this.push("", 1);
    }

    for (const declaration of module.declarations) {
      if (declaration.kind !== "function") continue;
      this.emitPrototype(declaration);
    }
    this.push("", 1);

    let emittedConst = false;
    for (const declaration of module.declarations) {
      if (declaration.kind !== "const") continue;
      this.emitConst(declaration);
      emittedConst = true;
    }
    if (emittedConst) this.push("", 1);

    for (const declaration of module.declarations) {
      if (declaration.kind !== "function") continue;
      this.emitFunction(declaration);
      this.push("", 1);
    }

    for (const declaration of module.declarations) this.emitUnsupportedDeclaration(declaration);

    this.emitInit(module);

    this.push("", 1);
    this.push(`}  // namespace ${NS}`, 0);
    this.push("", 0);
    this.push(`int main() { return ${NS}::setu_run(); }`, 0);

    return `${this.out.join("\n")}\n`;
  }

  /** Read the module's declaration table and its names. Nothing is emitted here. */
  private collect(module: HirModule): void {
    collectNames(module, this.taken);
    for (const declaration of module.declarations) {
      switch (declaration.kind) {
        case "struct":
          this.structs.set(declaration.name, declaration);
          break;
        case "enum":
          this.enums.set(declaration.name, declaration);
          break;
        case "typeAlias":
          this.aliases.set(declaration.name, declaration.type);
          break;
        case "function":
          this.functions.set(declaration.name, declaration);
          break;
        default:
          break;
      }
    }
    // A module-level constant's type, for inference in the functions that read it. A `const` has
    // no annotation in the HIR, so its type is the type of its value.
    for (const declaration of module.declarations) {
      if (declaration.kind !== "const") continue;
      this.constTypes.set(declaration.name, this.inferType(declaration.value));
    }
  }

  /** The structs and enums of the module in an order where a type that another type holds by
   *  value is defined first. A cycle cannot be laid out in C++: the field that closes it is
   *  recorded in `erasedFields`, reported E9312, and written as the erased runtime value. */
  private orderedTypes(module: HirModule): Array<HirStruct | HirEnum> {
    const types = module.declarations.filter(
      (declaration): declaration is HirStruct | HirEnum =>
        declaration.kind === "struct" || declaration.kind === "enum",
    );
    const byName = new Map<string, HirStruct | HirEnum>();
    for (const type of types) byName.set(type.name, type);

    const state = new Map<string, "visiting" | "done">();
    const ordered: Array<HirStruct | HirEnum> = [];
    const visit = (type: HirStruct | HirEnum): void => {
      if (state.has(type.name)) return;
      state.set(type.name, "visiting");
      for (const dep of this.typeDependencies(type)) {
        const target = byName.get(dep.name);
        if (target === undefined) continue;
        if (state.get(target.name) === "visiting") {
          if (dep.field !== null) this.erasedFields.add(`${type.name}.${dep.field}`);
          continue;
        }
        visit(target);
      }
      state.set(type.name, "done");
      ordered.push(type);
    };
    for (const type of types) visit(type);
    return ordered;
  }

  /** The types a struct or an enum names in its fields or payload, with the field that names
   *  each one (the field is what a cycle has to erase). */
  private typeDependencies(type: HirStruct | HirEnum): Array<{ name: string; field: string | null }> {
    const out: Array<{ name: string; field: string | null }> = [];
    const collect = (candidate: HirType, field: string | null): void => {
      switch (candidate.kind) {
        case "typeRef":
          out.push({ name: candidate.name, field });
          for (const arg of candidate.args) collect(arg, field);
          return;
        case "typeOptional":
          collect(candidate.inner, field);
          return;
        case "typeUnion":
          collect(candidate.left, field);
          collect(candidate.right, field);
          return;
        case "fnType":
          for (const param of candidate.params) collect(param, field);
          collect(candidate.result, field);
          return;
      }
    };
    if (type.kind === "struct") {
      for (const field of type.fields) collect(field.type, field.name);
    } else {
      for (const variant of type.variants) {
        for (const payload of variant.payload) collect(payload, null);
      }
    }
    return out;
  }

  // ---- declarations ----------------------------------------------------------------------------

  private emitStruct(type: HirStruct): void {
    const generics = this.pushTypeParams(type.generics.map((param) => param.name), type.generics);
    const name = cppIdent(type.name);
    if (generics.length > 0) this.push(`template <${this.templateParams(generics)}>`, 1);
    this.push(`struct ${name} {`, 1);
    for (const field of type.fields) {
      const erased = this.erasedFields.has(`${type.name}.${field.name}`);
      if (erased) {
        this.report("E9312", field.span, `field '${field.name}' of struct '${type.name}'`);
        this.push(`${RT}::Value ${fieldIdent(field.name)}{};`, 2);
        continue;
      }
      this.push(`${this.typeText(field.type)} ${fieldIdent(field.name)}{};`, 2);
    }
    this.push(`bool operator==(const ${name}&) const = default;`, 2);
    if (type.fields.length === 0) {
      this.push(`std::string setu_show() const { return ${cppString(name)}; }`, 2);
    } else {
      const parts = type.fields
        .map((field) => `${cppString(`${field.name}: `)} + ${RT}::show(${fieldIdent(field.name)})`)
        .join(` + ", " + `);
      this.push("std::string setu_show() const {", 2);
      this.push(`return std::string(${cppString(`${name} { `)}) + ${parts} + " }";`, 3);
      this.push("}", 2);
    }
    this.push("};", 1);
    this.popTypeParams();
  }

  private emitEnum(type: HirEnum): void {
    const generics = this.pushTypeParams(type.generics.map((param) => param.name), type.generics);
    const name = cppIdent(type.name);
    if (generics.length > 0) this.push(`template <${this.templateParams(generics)}>`, 1);
    this.push(`struct ${name} {`, 1);
    const tags = type.variants.map((variant) => cppIdent(variant.name)).join(", ");
    this.push(`enum class Tag : std::uint8_t { ${tags} };`, 2);
    this.push("Tag tag{};", 2);

    // One variant alternative per payload-carrying variant, after the `std::monostate` that the
    // unit variants share, so a payload is reached by index and never by type.
    const alternatives: string[] = ["std::monostate"];
    const indices: number[] = [];
    for (const variant of type.variants) {
      if (variant.payload.length === 0) {
        indices.push(0);
        continue;
      }
      const payloadTypes = variant.payload.map((payload) => this.typeText(payload));
      alternatives.push(
        payloadTypes.length === 1
          ? (payloadTypes[0] ?? `${RT}::Value`)
          : `std::tuple<${payloadTypes.join(", ")}>`,
      );
      indices.push(alternatives.length - 1);
    }
    this.push(`std::variant<${alternatives.join(", ")}> data{};`, 2);

    for (const [i, variant] of type.variants.entries()) {
      const params = variant.payload
        .map((payload, j) => `${this.typeText(payload)} v${j}`)
        .join(", ");
      this.push(`static ${name} ${cppIdent(variant.name)}(${params}) {`, 2);
      this.push(`${name} out;`, 3);
      this.push(`out.tag = Tag::${cppIdent(variant.name)};`, 3);
      const index = indices[i] ?? 0;
      if (variant.payload.length === 1) {
        this.push(`out.data.emplace<${index}>(v0);`, 3);
      } else if (variant.payload.length > 1) {
        const values = variant.payload.map((_, j) => `v${j}`).join(", ");
        this.push(`out.data.emplace<${index}>(std::tuple{${values}});`, 3);
      }
      this.push("return out;", 3);
      this.push("}", 2);
    }

    this.push(`bool operator==(const ${name}&) const = default;`, 2);
    this.push("std::string setu_show() const {", 2);
    this.push("switch (tag) {", 3);
    for (const [i, variant] of type.variants.entries()) {
      const label = `Tag::${cppIdent(variant.name)}`;
      const index = indices[i] ?? 0;
      if (variant.payload.length === 0) {
        this.push(`case ${label}: return ${cppString(variant.name)};`, 4);
      } else if (variant.payload.length === 1) {
        const shown = `${RT}::show(std::get<${index}>(data))`;
        this.push(`case ${label}: return ${cppString(`${variant.name}(`)} + ${shown} + ")";`, 4);
      } else {
        const shown = variant.payload
          .map((_, j) => `${RT}::show(std::get<${j}>(std::get<${index}>(data)))`)
          .join(` + ", " + `);
        this.push(`case ${label}: return ${cppString(`${variant.name}(`)} + ${shown} + ")";`, 4);
      }
    }
    this.push("}", 3);
    this.push(`return ${cppString(name)};`, 3);
    this.push("}", 2);
    this.push("};", 1);
    this.popTypeParams();
  }

  private emitAlias(name: string, type: HirType): void {
    this.push(`using ${cppIdent(name)} = ${this.typeText(type)};`, 1);
  }

  private emitConst(declaration: HirConst): void {
    const name = cppIdent(declaration.name);
    this.push(`inline const auto ${name} = ${this.expr(declaration.value, null)};`, 1);
  }

  private emitPrototype(fn: HirFunction): void {
    const generics = this.pushTypeParams(fn.generics.map((param) => param.name), fn.generics);
    if (fn.generics.length > 0) this.push(`template <${this.templateParams(generics)}>`, 1);
    const params = fn.params.map((param) => this.paramText(param)).join(", ");
    this.push(`inline ${this.resultText(fn.returnType)} ${cppIdent(fn.name)}(${params});`, 1);
    this.popTypeParams();
  }

  private emitFunction(fn: HirFunction): void {
    const generics = this.pushTypeParams(fn.generics.map((param) => param.name), fn.generics);
    if (fn.async) this.report("E9302", fn.span, `async fn '${fn.name}'`);
    const params = fn.params.map((param) => this.paramText(param)).join(", ");
    const result = this.resultText(fn.returnType);
    const name = cppIdent(fn.name);
    if (fn.generics.length > 0) this.push(`template <${this.templateParams(generics)}>`, 1);
    this.push(`inline ${result} ${name}(${params}) {`, 1);
    this.pushScope();
    for (const param of fn.params) {
      this.bind(
        param.name,
        param.type === null ? `${RT}::Value` : this.typeText(param.type),
      );
    }
    const saved = this.current;
    this.current = { ret: result, declared: fn.returnType };
    this.emitBlockBody(fn.body, 2, "return");
    this.current = saved;
    this.popScope();
    this.push("}", 1);
    this.popTypeParams();
  }

  private emitUnsupportedDeclaration(declaration: HirDeclaration): void {
    switch (declaration.kind) {
      case "trait":
        this.report("E9301", declaration.span, `trait '${declaration.name}'`);
        this.push(`// trait ${declaration.name}: not emitted by the C++ backend (E9301)`, 1);
        return;
      case "impl":
        this.report("E9301", declaration.span, `impl '${declaration.name}'`);
        this.push(`// impl ${declaration.name}: not emitted by the C++ backend (E9301)`, 1);
        return;
      case "agent":
        this.report("E9301", declaration.span, `agent '${declaration.name}'`);
        this.push(`// agent ${declaration.name}: not emitted by the C++ backend (E9301)`, 1);
        return;
      default:
        return;
    }
  }

  /** `setu_init()` holds the module's top-level statements and `setu_run()` is what `main`
   *  calls, so the emitted file has exactly one global entry point. */
  private emitInit(module: HirModule): void {
    this.push("// The module's top-level statements.", 1);
    this.push("inline void setu_init() {", 1);
    this.pushScope();
    const saved = this.current;
    this.current = null;
    this.emitBlockBody(module.init, 2, "discard");
    this.current = saved;
    this.popScope();
    this.push("}", 1);
    this.push("", 1);
    this.push("inline int setu_run() {", 1);
    this.push("setu_init();", 2);
    this.push("return 0;", 2);
    this.push("}", 1);
  }

  /** A function parameter: its annotated type, or E9309 and the erased runtime value. An
   *  `atomic[T]` parameter is reported E9302 and emitted as `auto`: `std::atomic` is neither
   *  copyable nor movable and this emitter takes a parameter by value (WP-5.4.3). */
  private paramText(param: HirParam): string {
    if (param.type === null) {
      this.report("E9309", param.span, `parameter '${param.name}'`);
      return `${RT}::Value ${cppIdent(param.name)}`;
    }
    if (atomicElementOfType(param.type) !== null) {
      this.report(
        "E9302",
        param.span,
        `atomic parameter '${param.name}': the C++ target emits an atomic as a std::atomic binding, which cannot be passed by value`,
      );
      return `auto ${cppIdent(param.name)}`;
    }
    return `${this.typeText(param.type)} ${cppIdent(param.name)}`;
  }

  /** A function result: `void` for `unit`, the mapped type otherwise. */
  private resultText(type: HirType): string {
    if (type.kind === "typeRef" && type.name === "unit" && type.args.length === 0) return "void";
    return this.typeText(type);
  }

  // ---- types -----------------------------------------------------------------------------------

  /** One Setu type as C++ source text. Reports E9308 for a type with no mapping and E9311 for a
   *  built-in constructor applied to the wrong number of arguments. */
  private typeText(type: HirType): string {
    switch (type.kind) {
      case "typeOptional":
        return `std::optional<${this.typeText(type.inner)}>`;
      case "typeUnion":
        this.report("E9308", type.span, "a union type");
        return `${RT}::Value`;
      case "fnType": {
        const params = type.params.map((param) => this.typeText(param)).join(", ");
        return `std::function<${this.resultText(type.result)}(${params})>`;
      }
      case "typeRef":
        return this.typeRefText(type);
    }
  }

  private typeRefText(type: HirTypeRef): string {
    const name = type.name;
    // `atomic[T]` (WP-5.4.3): the standard library's own std::atomic<T>.
    if (name === ATOMIC_TYPE_NAME) {
      if (type.args.length !== 1) {
        this.report("E9311", type.span, `'${name}' takes 1 type argument(s), got ${type.args.length}`);
        return `${RT}::Value`;
      }
      const element = type.args[0];
      return cppAtomicType(element === undefined ? `${RT}::Value` : this.typeText(element));
    }
    const primitive = PRIMITIVE_TYPES[name];
    if (primitive !== undefined) {
      if (type.args.length > 0) {
        this.report("E9311", type.span, `'${name}' takes no type arguments`);
      }
      return primitive;
    }
    if (this.currentTypeParams().has(name)) return cppIdent(name);
    const ctor = TYPE_CONSTRUCTORS[name];
    if (ctor !== undefined) {
      if (type.args.length !== ctor.arity) {
        this.report(
          "E9311",
          type.span,
          `'${name}' takes ${ctor.arity} type argument(s), got ${type.args.length}`,
        );
        return `${RT}::Value`;
      }
      return ctor.render(type.args.map((arg) => this.typeText(arg)));
    }
    const alias = this.aliases.get(name);
    if (alias !== undefined) return this.typeText(alias);
    if (this.structs.has(name) || this.enums.has(name)) {
      const base = cppIdent(name);
      if (type.args.length === 0) return base;
      return `${base}<${type.args.map((arg) => this.typeText(arg)).join(", ")}>`;
    }
    this.report("E9308", type.span, `type '${name}' is not declared by this module`);
    return `${RT}::Value`;
  }

  // ---- statements ------------------------------------------------------------------------------

  private emitStmt(stmt: HirStmt, depth: number): void {
    switch (stmt.kind) {
      case "letStmt":
        this.emitLet(stmt, depth);
        return;
      case "exprStmt":
        this.push(`${this.expr(stmt.expression, null)};`, depth);
        return;
      case "ifStmt":
        this.emitIfStmt(stmt, depth);
        return;
      case "whileStmt":
        this.push(`while (${this.condition(stmt.condition)}) {`, depth);
        this.pushScope();
        this.emitBlockBody(stmt.body, depth + 1, "discard");
        this.popScope();
        this.push("}", depth);
        return;
      case "forStmt":
        this.emitForStmt(stmt.pattern, stmt.iterable, stmt.body, depth);
        return;
      case "returnStmt": {
        const value = stmt.value;
        const current = this.current;
        if (value === null) {
          this.push(current !== null && current.ret !== "void" ? "return {};" : "return;", depth);
          return;
        }
        if (current === null) {
          this.push(`return ${this.expr(value, null)};`, depth);
          return;
        }
        if (current.ret === "void") {
          this.push(`${this.expr(value, null)};`, depth);
          this.push("return;", depth);
          return;
        }
        this.push(`return ${this.expr(value, current.declared)};`, depth);
        return;
      }
      case "block":
        this.push("{", depth);
        this.pushScope();
        this.emitBlockBody(stmt, depth + 1, "discard");
        this.popScope();
        this.push("}", depth);
        return;
      case "deferStmt": {
        const guard = this.tmp("defer");
        const body = this.captureDedented(depth + 1, () => {
          this.pushScope();
          this.emitBlockBody(stmt.body, depth + 1, "discard");
          this.popScope();
        });
        this.push(`auto ${guard} = ${RT}::defer([&]() {`, depth);
        for (const line of body) this.push(line, depth + 1);
        this.push("});", depth);
        return;
      }
      case "guardStmt":
        this.push(`if (!${this.condition(stmt.condition)}) {`, depth);
        this.pushScope();
        this.emitBlockBody(stmt.body, depth + 1, "discard");
        this.popScope();
        this.push("}", depth);
        return;
      case "tryStmt":
        this.report("E9302", stmt.span, "try/catch");
        this.push("// try/catch: not emitted by the C++ backend (E9302)", depth);
        this.push("{", depth);
        this.pushScope();
        this.emitBlockBody(stmt.body, depth + 1, "discard");
        this.popScope();
        this.push("}", depth);
        for (const clause of stmt.catches) {
          this.push(`// catch ${clause.name ?? ""}: not emitted by the C++ backend (E9302)`, depth);
        }
        return;
      case "throwStmt":
        this.report("E9302", stmt.span, "throw");
        this.push(`${RT}::throw_value(${this.expr(stmt.value, null)});`, depth);
        return;
    }
  }

  /** A block's statements and, in `"return"` mode, its value expression as the `return` of the
   *  enclosing function. In `"discard"` mode (a control-flow body, a nested block, the module
   *  initialiser) the value is evaluated and thrown away. */
  private emitBlockBody(block: HirModule["init"], depth: number, mode: "return" | "discard"): void {
    for (const stmt of block.statements) this.emitStmt(stmt, depth);
    const value = block.value;
    if (mode === "return") {
      if (value === null) {
        const current = this.current;
        if (current !== null && current.ret !== "void" && !endsWithReturn(block)) {
          this.push(`${RT}::fail("a function reached its end without a value");`, depth);
        }
        return;
      }
      const current = this.current;
      if (current === null) this.push(`return ${this.expr(value, null)};`, depth);
      else if (current.ret === "void") this.push(`${this.expr(value, null)};`, depth);
      else this.push(`return ${this.expr(value, current.declared)};`, depth);
      return;
    }
    if (value !== null) this.push(`(void)(${this.expr(value, null)});`, depth);
  }

  private emitLet(stmt: HirLetStmt, depth: number): void {
    const name = cppIdent(stmt.name);
    const declared = stmt.type === null ? null : this.typeText(stmt.type);
    const init = stmt.initializer;
    // `let c: atomic[int] = 0` (WP-5.4.3): a std::atomic<std::int64_t>, written without `const`
    // although a Setu `let` is one — store and fetch_add are non-const members of std::atomic.
    const atomicElement = atomicElementOfType(stmt.type);
    if (atomicElement !== null) {
      const element = this.typeText(atomicElement);
      const type = cppAtomicType(element);
      const initial = init === null ? `${element}(0)` : this.expr(init, atomicElement);
      this.push(`${type} ${name} = ${cppAtomicNew(element, initial)};`, depth);
      this.bind(stmt.name, type);
      return;
    }
    if (init === null) {
      const type = declared ?? `${RT}::Value`;
      this.push(`${stmt.mutable ? "" : "const "}${type} ${name}{};`, depth);
      this.bind(stmt.name, type);
      return;
    }
    const value = this.expr(init, stmt.type);
    let type = declared;
    if (type === null) {
      type = this.inferType(init);
      // `let x = None` has no type to deduce from: give it the erased Option rather than the
      // type of `std::nullopt` itself, which carries no value.
      if (type === null && init.kind === "ident" && init.name === "None") {
        type = `std::optional<${RT}::Value>`;
      }
    }
    const keyword = stmt.mutable ? "" : "const ";
    this.push(`${keyword}${type ?? "auto"} ${name} = ${value};`, depth);
    this.bind(stmt.name, type);
  }

  private emitIfStmt(stmt: HirIfStmt, depth: number): void {
    this.push(`if (${this.condition(stmt.condition)}) {`, depth);
    this.pushScope();
    this.emitBlockBody(stmt.then, depth + 1, "discard");
    this.popScope();
    let current: HirIfStmt = stmt;
    for (;;) {
      const otherwise = current.else;
      if (otherwise === null) {
        this.push("}", depth);
        return;
      }
      if (otherwise.kind === "ifStmt") {
        this.push(`} else if (${this.condition(otherwise.condition)}) {`, depth);
        this.pushScope();
        this.emitBlockBody(otherwise.then, depth + 1, "discard");
        this.popScope();
        current = otherwise;
        continue;
      }
      this.push("} else {", depth);
      this.pushScope();
      this.emitBlockBody(otherwise, depth + 1, "discard");
      this.popScope();
      this.push("}", depth);
      return;
    }
  }

  private emitForStmt(
    pattern: HirPattern,
    iterable: HirExpr,
    body: HirModule["init"],
    depth: number,
  ): void {
    const items = this.expr(iterable, null);
    const itemType = this.elementTypeOf(this.inferType(iterable));
    if (pattern.kind === "identPat") {
      this.push(`for (auto&& ${cppIdent(pattern.name)} : ${items}) {`, depth);
      this.pushScope();
      this.bind(pattern.name, itemType);
      this.emitBlockBody(body, depth + 1, "discard");
      this.popScope();
      this.push("}", depth);
      return;
    }
    const item = this.tmp("item");
    this.push(`for (auto&& ${item} : ${items}) {`, depth);
    this.pushScope();
    if (pattern.kind !== "wildcardPat") {
      // The bindings come first, so a guard of the pattern can name them.
      this.bindPattern(pattern, item, itemType, depth + 1);
      const test = this.patternCondition(pattern, item, itemType);
      this.push(`if (!(${test})) continue;`, depth + 1);
    }
    this.emitBlockBody(body, depth + 1, "discard");
    this.popScope();
    this.push("}", depth);
  }

  // ---- expressions -----------------------------------------------------------------------------

  /** One expression as C++ source text. `expected` is the Setu type the position expects, when
   *  the position has one: it is what lets `Ok(x)` become `std::expected<T, E>(x)` instead of the
   *  untyped `setu_rt::ok(x)`, and `Some(x)` a `std::optional<T>`. */
  private expr(node: HirExpr, expected: HirType | null): string {
    switch (node.kind) {
      case "literal":
        return this.literalText(node.literalKind, node.text);
      case "ident":
        return this.identText(node.name, node.span);
      case "call":
        return this.callText(node, expected);
      case "binary":
        return this.binaryText(node);
      case "unary":
        return this.unaryText(node);
      case "ifExpr":
        return this.ifExprText(node, expected);
      case "listLiteral":
        this.report("E9302", node.span, "list literal");
        return "";
      case "matchExpr":
        return this.matchText(node, expected);
      case "lambda":
        return this.lambdaText(node);
      case "pipe":
        return this.pipeText(node);
      case "assign":
        return this.assignText(node);
      case "member":
        return this.memberText(node);
      case "index":
        return `${RT}::index(${this.expr(node.object, null)}, ${this.expr(node.index, null)})`;
    }
  }

  private literalText(kind: LiteralKind, text: string): string {
    switch (kind) {
      case "int": {
        const value = parseIntegerLiteral(text);
        if (value === null) {
          this.report("E9305", { start: 0, end: 0 }, `integer literal '${text}'`);
          return `${RT}::unsupported("integer literal")`;
        }
        // A cast, not a suffix: `1LL` is `long long` while `std::int64_t` is `long` on LP64, and
        // the two differ as a template argument (`Box(1)` would deduce `Box<long long>`).
        return `std::int64_t(${value})`;
      }
      case "float":
        return text.replace(/_/g, "");
      case "string":
        return `std::string(${cppString(decodeEscapes(quotedContent(text, 1)))})`;
      case "rawString":
        return `std::string(${cppString(decodeRawString(text))})`;
      case "multilineString":
        return `std::string(${cppString(decodeEscapes(quotedContent(text, 3)))})`;
      case "char":
        return cppChar(decodeEscapes(quotedContent(text, 1)));
      case "byte": {
        const value = decodeByte(text);
        return value === null ? "static_cast<std::uint8_t>(0)" : `static_cast<std::uint8_t>(${value})`;
      }
      case "bool":
        return text === "true" ? "true" : "false";
      case "none":
        return "std::nullopt";
    }
  }

  private identText(name: string, span: Span): string {
    if (name === "None") return "std::nullopt";
    if (this.lookup(name).found) return cppIdent(name);
    if (this.constTypes.has(name)) return cppIdent(name);
    if (this.functions.has(name)) return cppIdent(name);
    if (this.structs.has(name) || this.enums.has(name)) return cppIdent(name);
    this.report("E9305", span, `name '${name}'`);
    return `${RT}::unsupported(${cppString(name)})`;
  }

  private callText(node: HirCall, expected: HirType | null): string {
    // `channel[T](capacity: n)`: intercepted before the named-argument report, because `capacity`
    // is the argument the channels reference writes and the constructor consumes it.
    if (isChannelCtor(node) && !this.declaresName(CHANNEL_TYPE_NAME)) return this.channelNew(node);
    // An atomic method (WP-5.4.3) is intercepted before the arguments are rendered, because the
    // `memory_order.<name>` argument is not a value the ordinary path can emit.
    if (node.callee.kind === "member") {
      const atomic = this.atomicCall(node, node.callee);
      if (atomic !== null) return atomic;
    }
    for (const arg of node.args) {
      if (arg.name !== null) this.report("E9306", arg.span, `argument '${arg.name}'`);
    }
    const callee = node.callee;
    const fn = callee.kind === "ident" ? this.functions.get(callee.name) : undefined;
    const args = node.args.map((arg, i) => {
      const param = fn === undefined ? undefined : fn.params[i];
      return this.expr(arg.value, param === undefined ? null : param.type);
    });

    if (callee.kind === "ident") {
      const name = callee.name;
      if (name === "print") return `${RT}::print(${args.join(", ")})`;
      if (name === "len") return `${RT}::len(${args[0] ?? `${RT}::Value{}`})`;
      if (name === "toString") return `${RT}::show(${args[0] ?? `${RT}::Value{}`})`;
      if (name === "Some") return this.someText(args[0], expected);
      if (name === "Ok") return this.okText(args[0], expected);
      if (name === "Err") return this.errText(args[0], expected);
      if (this.structs.has(name)) return `${cppIdent(name)}{${args.join(", ")}}`;
      if (this.functions.has(name)) return `${cppIdent(name)}(${args.join(", ")})`;
      if (this.lookup(name).found) return `${cppIdent(name)}(${args.join(", ")})`;
      this.report("E9305", node.span, `call of '${name}'`);
      return this.unsupportedText(name, args);
    }

    if (callee.kind === "member") {
      const receiver = callee.object;
      if (receiver.kind === "ident" && this.enums.has(receiver.name)) {
        return `${cppIdent(receiver.name)}::${cppIdent(callee.name)}(${args.join(", ")})`;
      }
      // The std.sync constructors (WP-5.1.4): `Mutex.new(v)` and `Thread.spawn(f)`.
      if (receiver.kind === "ident" && !this.declaresName(receiver.name)) {
        if (receiver.name === MUTEX_CONSTRUCTOR_OBJECT && callee.name === MUTEX_CONSTRUCTOR_METHOD) {
          if (args.length !== 1) this.report("E9302", node.span, `Mutex.new with ${args.length} arguments`);
          return cppMutexNew(args[0] ?? `${RT}::Value{}`);
        }
        if (receiver.name === THREAD_OBJECT && callee.name === THREAD_SPAWN_METHOD) {
          if (args.length !== 1) this.report("E9302", node.span, `Thread.spawn with ${args.length} arguments`);
          return cppThreadSpawn(args[0] ?? "[]() {}");
        }
      }
      const receiverText = this.expr(receiver, null);
      // A method of a mutex, a channel or a thread handle: the receiver's type says so, so a
      // `.with` on a struct is never mistaken for a mutex's.
      if (this.syncClassOf(this.inferType(receiver)) !== null) {
        const call = cppSyncMethodCall(receiverText, callee.name, args);
        if (call !== null) return call;
      }
      return this.methodText(receiverText, callee.name, args, node.span);
    }

    return `${this.expr(callee, null)}(${args.join(", ")})`;
  }

  private unsupportedText(name: string, args: readonly string[]): string {
    const list = [`${cppString(name)}`, ...args].join(", ");
    return `${RT}::unsupported(${list})`;
  }

  private methodText(
    receiver: string,
    name: string,
    args: readonly string[],
    span: Span,
  ): string {
    const first = args[0];
    switch (name) {
      case "unwrap":
        return `${receiver}.value()`;
      case "unwrapOr":
        return `${receiver}.value_or(${first ?? "{}"})`;
      case "unwrapOrElse":
        return `${RT}::unwrap_or_else(${receiver}, ${first ?? "[]() {}"})`;
      case "isSome":
      case "isOk":
        return `${receiver}.has_value()`;
      case "isNone":
      case "isErr":
        return `!${receiver}.has_value()`;
      case "unwrapErr":
        return `${receiver}.error()`;
      case "expect":
        return `${RT}::expect(${receiver}, ${first ?? "std::string()"})`;
      default:
        break;
    }
    this.report("E9305", span, `method '${name}'`);
    return this.unsupportedText(name, [receiver, ...args]);
  }

  private someText(value: string | undefined, expected: HirType | null): string {
    if (value === undefined) return `${RT}::some(std::monostate{})`;
    const target = expected === null ? null : this.typeText(expected);
    if (target !== null && typeApplication(target)?.base === "std::optional") {
      return `${target}(${value})`;
    }
    return `${RT}::some(${value})`;
  }

  private okText(value: string | undefined, expected: HirType | null): string {
    if (value === undefined) return `${RT}::ok(std::monostate{})`;
    const target = expected === null ? null : this.typeText(expected);
    if (target !== null && typeApplication(target)?.base === "std::expected") {
      return `${target}(${value})`;
    }
    return `${RT}::ok(${value})`;
  }

  private errText(value: string | undefined, expected: HirType | null): string {
    if (value === undefined) return `${RT}::err(std::string())`;
    const target = expected === null ? null : this.typeText(expected);
    if (target !== null && typeApplication(target)?.base === "std::expected") {
      return `std::unexpected(${value})`;
    }
    return `${RT}::err(${value})`;
  }

  private binaryText(node: HirBinary): string {
    const left = this.expr(node.left, null);
    const right = this.expr(node.right, null);
    const call = (helper: string): string => `${RT}::${helper}(${left}, ${right})`;
    switch (node.op) {
      case "+":
        return call("add");
      case "-":
        return call("sub");
      case "*":
        return call("mul");
      case "/":
        return call("div");
      case "%":
        return call("mod");
      case "==":
        return call("eq");
      case "!=":
        return call("ne");
      case "<":
        return call("lt");
      case "<=":
        return call("le");
      case ">":
        return call("gt");
      case ">=":
        return call("ge");
      case "and":
      case "&&":
        return `(${RT}::truthy(${left}) && ${RT}::truthy(${right}))`;
      case "or":
      case "||":
        return `(${RT}::truthy(${left}) || ${RT}::truthy(${right}))`;
      default:
        this.report("E9304", node.span, `operator '${node.op}'`);
        return this.unsupportedText(node.op, [left, right]);
    }
  }

  private unaryText(node: HirUnary): string {
    const operand = this.expr(node.operand, null);
    switch (node.op) {
      case "-":
        return `${RT}::neg(${operand})`;
      case "+":
        return operand;
      case "!":
      case "not":
        return `${RT}::lnot(${operand})`;
      default:
        this.report("E9304", node.span, `operator '${node.op}'`);
        return this.unsupportedText(node.op, [operand]);
    }
  }

  private assignText(node: HirAssign): string {
    const target = this.placeText(node.target, node.span);
    const value = this.expr(node.value, null);
    switch (node.op) {
      case "=":
        return `(${target} = ${value})`;
      case "+=":
        return `(${target} = ${RT}::add(${target}, ${value}))`;
      case "-=":
        return `(${target} = ${RT}::sub(${target}, ${value}))`;
      default:
        this.report("E9304", node.span, `operator '${node.op}'`);
        return `(${target} = ${this.unsupportedText(node.op, [target, value])})`;
    }
  }

  /** The left side of an assignment: a name, a field of a struct, or an index. */
  private placeText(node: HirExpr, span: Span): string {
    switch (node.kind) {
      case "ident":
        return this.identText(node.name, node.span);
      case "member":
        return this.memberText(node);
      case "index":
        return `${RT}::index(${this.expr(node.object, null)}, ${this.expr(node.index, null)})`;
      default:
        this.report("E9305", span, "assignment target");
        return this.unsupportedText("assignment target", [this.expr(node, null)]);
    }
  }

  private memberText(node: HirMember): string {
    const object = node.object;
    if (object.kind === "ident") {
      const enumType = this.enums.get(object.name);
      if (enumType !== undefined) {
        const variant = enumType.variants.find((candidate) => candidate.name === node.name);
        if (variant !== undefined && variant.payload.length === 0) {
          return `${cppIdent(object.name)}::${cppIdent(node.name)}()`;
        }
        this.report("E9305", node.span, `enum '${object.name}' has no variant '${node.name}'`);
        return this.unsupportedText(`${object.name}.${node.name}`, []);
      }
    }
    // `m.value` on a mutex: the guarded value, read under the lock.
    if (
      node.name === MUTEX_VALUE_MEMBER &&
      this.syncClassOf(this.inferType(object)) === "Mutex"
    ) {
      return `${this.expr(object, null)}.${MUTEX_VALUE_MEMBER}()`;
    }
    const struct = this.structs.get(this.structNameOf(this.inferType(object)) ?? "");
    if (struct !== undefined && struct.fields.some((field) => field.name === node.name)) {
      return `${this.expr(object, null)}.${fieldIdent(node.name)}`;
    }
    this.report("E9313", node.span, `member '${node.name}'`);
    return `${RT}::field(${this.expr(object, null)}, ${cppString(node.name)})`;
  }

  private pipeText(node: HirPipe): string {
    const left = node.left;
    const right = node.right;
    const arg: HirCall["args"][number] = { kind: "arg", span: left.span, name: null, value: left };
    if (right.kind === "ident") {
      return this.callText({ kind: "call", span: right.span, callee: right, args: [arg] }, null);
    }
    if (right.kind === "call") {
      return this.callText({ ...right, args: [arg, ...right.args] }, null);
    }
    return this.callText({ kind: "call", span: right.span, callee: right, args: [arg] }, null);
  }

  private condition(node: HirExpr): string {
    return `${RT}::truthy(${this.expr(node, null)})`;
  }

  /** `if` used as a value: a conditional operator when both branches are a single expression,
   *  otherwise an immediately-invoked lambda whose branches `return`. */
  private ifExprText(node: HirIfExpr, expected: HirType | null): string {
    const then = node.then;
    const otherwise = node.else;
    if (
      otherwise.kind === "block" &&
      then.statements.length === 0 &&
      then.value !== null &&
      otherwise.statements.length === 0 &&
      otherwise.value !== null
    ) {
      const a = this.expr(then.value, expected);
      const b = this.expr(otherwise.value, expected);
      return `(${this.condition(node.condition)} ? ${a} : ${b})`;
    }
    const result = this.ifExprType(node);
    const body = this.captureDedented(2, () => this.emitIfExprChain(node, 2, expected));
    const head = result === null ? "([&]() {" : `([&]() -> ${result} {`;
    return [head, ...body.map((line) => `${INDENT}${line}`), "})()"].join("\n");
  }

  private emitIfExprChain(node: HirIfExpr, depth: number, expected: HirType | null): void {
    this.push(`if (${this.condition(node.condition)}) {`, depth);
    this.pushScope();
    this.emitBranchValue(node.then, depth + 1, expected);
    this.popScope();
    let current = node;
    for (;;) {
      const otherwise = current.else;
      if (otherwise.kind === "ifExpr") {
        this.push(`} else if (${this.condition(otherwise.condition)}) {`, depth);
        this.pushScope();
        this.emitBranchValue(otherwise.then, depth + 1, expected);
        this.popScope();
        current = otherwise;
        continue;
      }
      this.push("} else {", depth);
      this.pushScope();
      this.emitBranchValue(otherwise, depth + 1, expected);
      this.popScope();
      this.push("}", depth);
      return;
    }
  }

  /** One branch of an `if` expression: its statements, then its value as a `return`. */
  private emitBranchValue(
    block: HirModule["init"],
    depth: number,
    expected: HirType | null,
  ): void {
    const saved = this.current;
    this.current = null;
    for (const stmt of block.statements) this.emitStmt(stmt, depth);
    if (block.value !== null) this.push(`return ${this.expr(block.value, expected)};`, depth);
    this.current = saved;
  }

  private ifExprType(node: HirIfExpr): string | null {
    if (node.then.value === null) return null;
    return this.inferType(node.then.value);
  }

  /** `match` as an expression: an immediately-invoked lambda that binds the subject once and
   *  dispatches with a `switch` (or an if-chain when the switch has no form for a pattern). */
  private matchText(node: HirMatchExpr, expected: HirType | null): string {
    const subjectType = this.inferType(node.subject);
    const subject = this.expr(node.subject, null);
    const enumSubject = subjectType !== null && this.enums.has(subjectType);
    const useSwitch =
      subjectType !== null &&
      (enumSubject || this.integralTypes().has(subjectType)) &&
      node.arms.every((arm) => this.isSwitchPattern(arm.pattern, enumSubject));

    const result = this.matchType(node);
    const body = this.captureDedented(2, () => {
      const name = this.tmp("subject");
      this.push(`auto ${name} = ${subject};`, 2);
      if (useSwitch) this.emitSwitch(node, name, subjectType, enumSubject, 2, expected);
      else this.emitMatchChain(node, name, subjectType, 2, expected);
    });
    const head = result === null ? "([&]() {" : `([&]() -> ${result} {`;
    return [head, ...body.map((line) => `${INDENT}${line}`), "})()"].join("\n");
  }

  private matchType(node: HirMatchExpr): string | null {
    const arm = node.arms[0];
    if (arm === undefined) return null;
    return this.inferType(arm.body);
  }

  /** The subject types a `switch` can select on. `bool` is not one of them: C++ warns about a
   *  switch over a boolean, so a `match` on a bool is an if-chain of the same tests. */
  private integralTypes(): ReadonlySet<string> {
    return new Set(["std::int64_t", "char", "std::uint8_t", "std::size_t"]);
  }

  private isSwitchPattern(pattern: HirPattern, enumSubject: boolean): boolean {
    switch (pattern.kind) {
      case "wildcardPat":
      case "identPat":
        return true;
      case "literalPat":
        return (
          !enumSubject &&
          (pattern.literalKind === "int" ||
            pattern.literalKind === "char" ||
            pattern.literalKind === "bool")
        );
      case "enumPat":
        return enumSubject;
      case "orPat":
        return (
          this.isSwitchPattern(pattern.left, enumSubject) &&
          this.isSwitchPattern(pattern.right, enumSubject)
        );
      default:
        return false;
    }
  }

  private emitSwitch(
    node: HirMatchExpr,
    subject: string,
    subjectType: string | null,
    enumSubject: boolean,
    depth: number,
    expected: HirType | null,
  ): void {
    const selector = enumSubject ? `${subject}.tag` : subject;
    this.push(`switch (${selector}) {`, depth);
    let covered = false;
    for (const arm of node.arms) {
      const pattern = arm.pattern;
      if (pattern.kind === "wildcardPat" || pattern.kind === "identPat") {
        covered = true;
        this.push("default: {", depth + 1);
        this.pushScope();
        if (pattern.kind === "identPat") {
          this.push(`auto ${cppIdent(pattern.name)} = ${subject};`, depth + 2);
          this.bind(pattern.name, subjectType);
        }
        this.push(`return ${this.expr(arm.body, expected)};`, depth + 2);
        this.popScope();
        this.push("}", depth + 1);
        continue;
      }
      for (const label of this.caseLabels(pattern)) this.push(`case ${label}:`, depth + 1);
      this.push("{", depth + 1);
      this.push(`return ${this.expr(arm.body, expected)};`, depth + 2);
      this.push("}", depth + 1);
    }
    if (!covered) {
      this.push("default:", depth + 1);
      this.push(`${RT}::no_match();`, depth + 2);
    }
    this.push("}", depth);
  }

  private caseLabels(pattern: HirPattern): string[] {
    switch (pattern.kind) {
      case "literalPat":
        return [this.literalText(pattern.literalKind, pattern.text)];
      case "enumPat":
        return [`${cppIdent(pattern.enumName)}::Tag::${cppIdent(pattern.variant)}`];
      case "orPat":
        return [...this.caseLabels(pattern.left), ...this.caseLabels(pattern.right)];
      default:
        return [];
    }
  }

  /** The fallback for a `match` the switch cannot express: one `if` per arm, in source order,
   *  with the arm's bindings declared inside the branch. */
  private emitMatchChain(
    node: HirMatchExpr,
    subject: string,
    subjectType: string | null,
    depth: number,
    expected: HirType | null,
  ): void {
    for (const arm of node.arms) {
      // The bindings come first, in a block of their own: a guard (`x if x > 0`) names what the
      // pattern bound, so the binding has to be in scope before the test is written.
      this.push("{", depth);
      this.pushScope();
      this.bindPattern(arm.pattern, subject, subjectType, depth + 1);
      const test = this.patternCondition(arm.pattern, subject, subjectType);
      this.push(`if (${test}) {`, depth + 1);
      this.push(`return ${this.expr(arm.body, expected)};`, depth + 2);
      this.push("}", depth + 1);
      this.popScope();
      this.push("}", depth);
    }
    this.push(`${RT}::no_match();`, depth);
  }

  /** The C++ test of one pattern against the text of the value it is matched against. */
  private patternCondition(
    pattern: HirPattern,
    subject: string,
    subjectType: string | null,
  ): string {
    switch (pattern.kind) {
      case "wildcardPat":
      case "identPat":
        return "true";
      case "literalPat":
        return `${RT}::eq(${subject}, ${this.literalText(pattern.literalKind, pattern.text)})`;
      case "enumPat":
        return `${subject}.tag == ${cppIdent(pattern.enumName)}::Tag::${cppIdent(pattern.variant)}`;
      case "structPat": {
        const tests: string[] = [];
        for (const field of pattern.fields) {
          const member = `${subject}.${fieldIdent(field.name)}`;
          if (field.pattern === null) continue;
          tests.push(this.patternCondition(field.pattern, member, null));
        }
        return tests.length === 0 ? "true" : `(${tests.join(" && ")})`;
      }
      case "orPat": {
        const left = this.patternCondition(pattern.left, subject, subjectType);
        const right = this.patternCondition(pattern.right, subject, subjectType);
        if (this.patternBinds(pattern.left) || this.patternBinds(pattern.right)) {
          this.report("E9307", pattern.span, "an or-pattern that binds a name");
        }
        return `(${left} || ${right})`;
      }
      case "atPat":
        return this.patternCondition(pattern.pattern, subject, subjectType);
      case "guardPat":
        return `(${this.patternCondition(pattern.pattern, subject, subjectType)} && ${this.condition(
          pattern.guard,
        )})`;
      case "tuplePat":
        this.report("E9307", pattern.span, "a tuple pattern");
        return "false";
      case "listPat":
        this.report("E9307", pattern.span, "a list pattern");
        return "false";
    }
  }

  /** True when a pattern binds a name, so an or-pattern of it cannot be written in C++. */
  private patternBinds(pattern: HirPattern): boolean {
    switch (pattern.kind) {
      case "identPat":
        return pattern.name !== "_";
      case "atPat":
        return true;
      case "structPat":
        return pattern.fields.some(
          (field) => field.pattern === null || this.patternBinds(field.pattern),
        );
      case "orPat":
        return this.patternBinds(pattern.left) || this.patternBinds(pattern.right);
      case "guardPat":
        return this.patternBinds(pattern.pattern);
      default:
        return false;
    }
  }

  /** The locals a pattern binds, declared inside the arm: `Name { x }` binds `x` to the field. */
  private bindPattern(
    pattern: HirPattern,
    subject: string,
    subjectType: string | null,
    depth: number,
  ): void {
    switch (pattern.kind) {
      case "identPat": {
        if (pattern.name === "_") return;
        const type = subjectType ?? "auto";
        this.push(`${type} ${cppIdent(pattern.name)} = ${subject};`, depth);
        this.bind(pattern.name, subjectType);
        return;
      }
      case "atPat":
        this.push(`auto ${cppIdent(pattern.name)} = ${subject};`, depth);
        this.bind(pattern.name, subjectType);
        this.bindPattern(pattern.pattern, subject, subjectType, depth);
        return;
      case "structPat": {
        const struct = this.structs.get(this.structNameOf(subjectType) ?? "");
        for (const field of pattern.fields) {
          const member = `${subject}.${fieldIdent(field.name)}`;
          const declared =
            struct === undefined
              ? null
              : (struct.fields.find((candidate) => candidate.name === field.name)?.type ?? null);
          if (field.pattern === null) {
            const type = declared === null ? "auto" : this.typeText(declared);
            this.push(`${type} ${cppIdent(field.name)} = ${member};`, depth);
            this.bind(field.name, declared === null ? null : this.typeText(declared));
            continue;
          }
          this.bindPattern(field.pattern, member, declared === null ? null : this.typeText(declared), depth);
        }
        return;
      }
      case "guardPat":
        this.bindPattern(pattern.pattern, subject, subjectType, depth);
        return;
      case "orPat":
        this.bindPattern(pattern.left, subject, subjectType, depth);
        this.bindPattern(pattern.right, subject, subjectType, depth);
        return;
      default:
        return;
    }
  }

  private lambdaText(node: HirLambda): string {
    const params = node.params
      .map((param) =>
        param.type === null
          ? `auto ${cppIdent(param.name)}`
          : `${this.typeText(param.type)} ${cppIdent(param.name)}`,
      )
      .join(", ");
    const saved = this.current;
    this.current = null;
    const body = this.captureDedented(2, () => {
      this.pushScope();
      for (const param of node.params) {
        this.bind(param.name, param.type === null ? null : this.typeText(param.type));
      }
      if (node.body.kind === "block") this.emitBlockBody(node.body, 2, "return");
      else this.push(`return ${this.expr(node.body, null)};`, 2);
      this.popScope();
    });
    this.current = saved;
    return [`[&](${params}) {`, ...body.map((line) => `${INDENT}${line}`), "}"].join("\n");
  }

  // ---- local type inference --------------------------------------------------------------------

  /** The C++ type of an expression the emitter can tell, or `null`. It reads only what the
   *  module declares: locals, constants, function results, struct fields and constructors. */
  private inferType(node: HirExpr | null): string | null {
    if (node === null) return null;
    switch (node.kind) {
      case "listLiteral":
        return null;
      case "literal":
        return literalType(node.literalKind);
      case "ident": {
        if (node.name === "None") return null;
        const local = this.lookup(node.name);
        if (local.found) return local.type;
        if (this.constTypes.has(node.name)) return this.constTypes.get(node.name) ?? null;
        return null;
      }
      case "call": {
        const callee = node.callee;
        if (callee.kind === "ident") {
          const fn = this.functions.get(callee.name);
          if (fn !== undefined) {
            const result = this.resultText(fn.returnType);
            return result === "void" ? null : result;
          }
          if (callee.name === "Some") {
            const inner = this.inferType(node.args[0]?.value ?? null);
            return inner === null ? null : `std::optional<${inner}>`;
          }
          if (callee.name === "len") return "std::size_t";
          if (callee.name === "toString") return "std::string";
          if (this.structs.has(callee.name)) return cppIdent(callee.name);
          return null;
        }
        if (
          callee.kind === "member" &&
          callee.object.kind === "ident" &&
          this.enums.has(callee.object.name)
        ) {
          return cppIdent(callee.object.name);
        }
        // The std.sync constructors and the channel's receive, whose element type the emitter
        // knows from the constructor or from the receiver's type.
        if (callee.kind === "member" && callee.object.kind === "ident") {
          const object = callee.object.name;
          if (!this.declaresName(object)) {
            if (object === MUTEX_CONSTRUCTOR_OBJECT && callee.name === MUTEX_CONSTRUCTOR_METHOD) {
              const inner = this.inferType(node.args[0]?.value ?? null);
              return inner === null ? null : cppMutexType(inner);
            }
            if (object === THREAD_OBJECT && callee.name === THREAD_SPAWN_METHOD) {
              return CPP_THREAD_TYPE;
            }
          }
        }
        if (callee.kind === "member" && callee.name === CHANNEL_RECV_METHOD) {
          const receiverType = this.inferType(callee.object);
          if (this.syncClassOf(receiverType) === "Channel") return this.syncElementOf(receiverType);
        }
        if (callee.kind === "index" && isChannelCtor(node)) {
          return cppChannelType(this.channelElementType(node));
        }
        return null;
      }
      case "binary":
        if (
          node.op === "==" ||
          node.op === "!=" ||
          node.op === "<" ||
          node.op === "<=" ||
          node.op === ">" ||
          node.op === ">=" ||
          node.op === "and" ||
          node.op === "or" ||
          node.op === "&&" ||
          node.op === "||"
        ) {
          return "bool";
        }
        return this.inferType(node.left) ?? this.inferType(node.right);
      case "unary":
        return node.op === "!" || node.op === "not" ? "bool" : this.inferType(node.operand);
      case "ifExpr":
        return node.then.value === null ? null : this.inferType(node.then.value);
      case "matchExpr": {
        const arm = node.arms[0];
        return arm === undefined ? null : this.inferType(arm.body);
      }
      case "assign":
        return this.inferType(node.target);
      case "index":
        return this.elementTypeOf(this.inferType(node.object));
      case "member": {
        if (node.name === MUTEX_VALUE_MEMBER) {
          const receiverType = this.inferType(node.object);
          if (this.syncClassOf(receiverType) === "Mutex") return this.syncElementOf(receiverType);
        }
        const struct = this.structs.get(this.structNameOf(this.inferType(node.object)) ?? "");
        if (struct === undefined) return null;
        const field = struct.fields.find((candidate) => candidate.name === node.name);
        return field === undefined ? null : this.typeText(field.type);
      }
      case "pipe": {
        const right = node.right;
        if (right.kind === "ident") {
          const fn = this.functions.get(right.name);
          if (fn === undefined) return null;
          const result = this.resultText(fn.returnType);
          return result === "void" ? null : result;
        }
        if (right.kind === "call") {
          return this.inferType({ ...right, args: [node.left, ...right.args] } as HirExpr);
        }
        return null;
      }
      case "lambda":
        return null;
    }
  }

  // ---- std.sync (WP-5.1.4) -----------------------------------------------------------------

  /** True when the module itself declares `name` as a function, a constant, an alias, a struct or
   *  an enum, in which case the ident is that declaration and not a std.sync constructor object. */
  private declaresName(name: string): boolean {
    return (
      this.functions.has(name) ||
      this.structs.has(name) ||
      this.enums.has(name) ||
      this.aliases.has(name) ||
      this.constTypes.has(name)
    );
  }

  /** Which std.sync class a C++ type text is: `Mutex`, `Channel`, `Thread`, `Atomic`, or `null`
   *  for any other type. */
  private syncClassOf(type: string | null): "Mutex" | "Channel" | "Thread" | "Atomic" | null {
    if (type === null) return null;
    if (type === CPP_THREAD_TYPE) return "Thread";
    const application = typeApplication(type);
    if (application === null) return null;
    if (application.base === CPP_MUTEX_CLASS) return "Mutex";
    if (application.base === CPP_CHANNEL_CLASS) return "Channel";
    if (application.base === CPP_ATOMIC_CLASS) return "Atomic";
    return null;
  }

  // ---- atomics (WP-5.4.3) ------------------------------------------------------------------

  /** The `std::memory_order` of an optional ordering argument, or the default (sequentially
   *  consistent) when the call gave none. An ordering the emitter cannot read is reported E9302
   *  naming the C++ target and emitted as the default, which is never a weaker guarantee. */
  private atomicOrder(node: HirCall, index: number, method: string): MemoryOrder {
    const arg = node.args[index];
    if (arg === undefined) return DEFAULT_MEMORY_ORDER;
    if (arg.name !== null) this.report("E9306", arg.span, `argument '${arg.name}'`);
    const order = cppMemoryOrderOf(arg.value);
    if (order === null) {
      this.report(
        "E9302",
        arg.span,
        `the memory_order argument of atomic ${method}: the C++ target emits memory_order.relaxed, memory_order.acquire_release and memory_order.seq_cst, written out at the call`,
      );
      return DEFAULT_MEMORY_ORDER;
    }
    return order;
  }

  /** An atomic method call: `c.load(order)`, `c.store(v, order)` and `c.fetch_add(n, order)` on a
   *  place whose C++ type is `std::atomic<T>` (WP-5.4.3). `null` for any other receiver, so a
   *  `.load` of a struct field keeps the ordinary member-call report. */
  private atomicCall(node: HirCall, callee: HirMember): string | null {
    if (callee.object.kind !== "ident") return null;
    const receiverType = this.inferType(callee.object);
    if (this.syncClassOf(receiverType) !== "Atomic") return null;
    const receiver = cppIdent(callee.object.name);
    const element = this.syncElementOf(receiverType);
    const args = node.args;
    if (callee.name === ATOMIC_LOAD_METHOD) {
      if (args.length > 1) this.report("E9302", node.span, `atomic load with ${args.length} arguments`);
      return cppAtomicLoad(receiver, this.atomicOrder(node, 0, ATOMIC_LOAD_METHOD));
    }
    if (callee.name === ATOMIC_STORE_METHOD) {
      const value = args[0];
      const order = this.atomicOrder(node, 1, ATOMIC_STORE_METHOD);
      if (value === undefined) {
        this.report("E9302", node.span, "atomic store with no value");
        return cppAtomicStore(receiver, `${RT}::Value{}`, order);
      }
      if (args.length > 2) this.report("E9302", node.span, `atomic store with ${args.length} arguments`);
      return cppAtomicStore(receiver, this.expr(value.value, null), order);
    }
    if (callee.name === ATOMIC_FETCH_ADD_METHOD) {
      const value = args[0];
      const order = this.atomicOrder(node, 1, ATOMIC_FETCH_ADD_METHOD);
      if (element === "bool") {
        // std::atomic<bool> has no fetch_add: reported, never emitted as an int add.
        this.report(
          "E9302",
          node.span,
          "atomic fetch_add on atomic[bool]: std::atomic<bool> has no fetch_add",
        );
      }
      if (value === undefined) {
        this.report("E9302", node.span, "atomic fetch_add with no increment");
        return cppAtomicFetchAdd(receiver, "std::int64_t(0)", order);
      }
      if (args.length > 2) {
        this.report("E9302", node.span, `atomic fetch_add with ${args.length} arguments`);
      }
      return cppAtomicFetchAdd(receiver, this.expr(value.value, null), order);
    }
    return null;
  }

  /** The element type of a `setu_rt::Mutex<T>` or a `setu_rt::Channel<T>`, or `null`. */
  private syncElementOf(type: string | null): string | null {
    if (type === null) return null;
    return typeApplication(type)?.args[0] ?? null;
  }

  /** The element type of a channel constructor `channel[T](capacity: n)`. The index of the callee
   *  is an expression the parser lowered from the type argument, so a primitive or a type this
   *  module declares is read from its name; anything else falls back to the erased runtime value,
   *  which is a legal element type for the shim's template. */
  private channelElementType(node: HirCall): string {
    const callee = node.callee;
    if (callee.kind === "index") {
      const index = callee.index;
      if (index.kind === "ident") {
        const primitive = PRIMITIVE_TYPES[index.name];
        if (primitive !== undefined) return primitive;
        if (this.structs.has(index.name) || this.enums.has(index.name)) {
          return cppIdent(index.name);
        }
      }
    }
    return `${RT}::Value`;
  }

  /** `channel[T](capacity: n)`: a `setu_rt::Channel<T>` — a bounded queue over std::mutex and
   *  std::condition_variable. The `capacity` named argument is the one the channels reference
   *  writes, so it is consumed here rather than reported E9306. */
  private channelNew(node: HirCall): string {
    const element = this.channelElementType(node);
    if (node.args.length > 1) {
      this.report("E9302", node.span, `channel constructor with ${node.args.length} arguments`);
    }
    const first = node.args[0];
    if (first === undefined) return cppChannelNew(element, "std::size_t(0)");
    if (first.name !== null && first.name !== CHANNEL_CAPACITY_ARG) {
      this.report("E9306", first.span, `argument '${first.name}'`);
    }
    return cppChannelNew(element, this.expr(first.value, null));
  }

  /** The struct name a type text names, with any template arguments stripped: `Box<int>` is
   *  the struct `Box`. `null` when the text names no struct this module declares. */
  private structNameOf(type: string | null): string | null {
    if (type === null) return null;
    const application = typeApplication(type);
    return application === null ? type : application.base;
  }

  /** The element type of a sequence or string, or `null`. */
  private elementTypeOf(type: string | null): string | null {
    if (type === null) return null;
    if (type === "std::string") return "char";
    const application = typeApplication(type);
    if (application === null) return null;
    if (application.base === "std::vector") return application.args[0] ?? null;
    if (application.base === "std::deque") return application.args[0] ?? null;
    if (application.base === "std::set") return application.args[0] ?? null;
    if (application.base === "std::map") return application.args[1] ?? null;
    return null;
  }

  // ---- scopes, type parameters and temporaries -------------------------------------------------

  private pushScope(): void {
    this.scopes.push(new Map());
  }

  private popScope(): void {
    this.scopes.pop();
  }

  private bind(name: string, type: string | null): void {
    const scope = this.scopes[this.scopes.length - 1];
    if (scope !== undefined) scope.set(name, type);
  }

  private lookup(name: string): { found: boolean; type: string | null } {
    for (let i = this.scopes.length - 1; i >= 0; i -= 1) {
      const scope = this.scopes[i];
      if (scope !== undefined && scope.has(name)) {
        return { found: true, type: scope.get(name) ?? null };
      }
    }
    return { found: false, type: null };
  }

  /** Push the generic parameters of one declaration; returns their C++ spellings, and reports
   *  E9310 for a bound the backend cannot express. */
  private pushTypeParams(names: readonly string[], generics: readonly { name: string; bound: string | null; span: Span }[]): string[] {
    const idents = names.map((name) => cppIdent(name));
    for (const generic of generics) {
      if (generic.bound !== null) this.report("E9310", generic.span, `bound '${generic.bound}'`);
    }
    this.typeParams.push(new Set(idents));
    return idents;
  }

  private popTypeParams(): void {
    this.typeParams.pop();
  }

  private currentTypeParams(): ReadonlySet<string> {
    return this.typeParams[this.typeParams.length - 1] ?? new Set<string>();
  }

  private templateParams(idents: readonly string[]): string {
    return idents.map((ident) => `class ${ident}`).join(", ");
  }

  /** A generated name: `setu_<what>_<n>`, numbered in emission order and never a name the
   *  module itself uses. */
  private tmp(what: string): string {
    for (;;) {
      const candidate = `setu_${what}_${this.tmpIndex}`;
      this.tmpIndex += 1;
      if (!this.taken.has(candidate)) return candidate;
    }
  }

  // ---- output ----------------------------------------------------------------------------------

  private push(text: string, depth: number): void {
    const pad = INDENT.repeat(depth);
    for (const part of text.split("\n")) {
      this.out.push(part.length === 0 ? "" : `${pad}${part}`);
    }
  }

  /** Build lines at `base` depth and strip that indentation, so the result can be embedded in a
   *  line the caller writes at any depth. */
  private captureDedented(base: number, build: () => void): string[] {
    const saved = this.out;
    this.out = [];
    build();
    const captured = this.out;
    this.out = saved;
    const prefix = INDENT.repeat(base);
    return captured.map((line) => (line.startsWith(prefix) ? line.slice(prefix.length) : line));
  }

  private report(code: CppBackendDiagnosticCode, span: Span, detail: string): void {
    const key = `${code}@${span.start}:${span.end}:${detail}`;
    if (this.reported.has(key)) return;
    this.reported.add(key);
    const record = CPP_BACKEND_DIAGNOSTIC_RECORDS[code];
    this.reportedDiagnostics.push({
      code: record.code,
      severity: record.severity,
      title: record.title,
      cause: `${record.cause} (${detail})`,
      fix: record.fix,
      span,
    });
  }
}

/** Emit one HIR module as C++ source text.
 *
 * Pure: the same module and options always give the same text and the same diagnostics. The
 * text ends in one newline. See the module comment for what is emitted and what is reported. */
export function emitCppModule(module: HirModule, options: CppEmitOptions = {}): CppEmitResult {
  const emitter = new CppEmitter((options.runtime ?? "inline") === "inline");
  const code = emitter.emitModule(module);
  return { code, diagnostics: emitter.diagnostics };
}
