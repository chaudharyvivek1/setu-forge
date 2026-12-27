/** Setu compiler — the TypeScript runtime shim (WP-038).
 *
 * The emitted TypeScript calls a handful of helpers that the target does not have natively: the
 * Option and Result constructors and their accessors, the struct and enum factories, structural
 * equality, the bounds-checked index read and write, and the provisional `print`. This module is
 * those helpers, as one self-contained piece of *TypeScript* source that the emitter places at
 * the top of a module (option `runtime: "inline"`, the default) so the emitted file type-checks
 * and runs on its own with nothing else to install.
 *
 * Why a string and not compiler code. The shim is *emitted text*, not a module the compiler
 * imports: the compiler never imports it, the emitted module does. Keeping it as a string keeps
 * the emitted module a single file and keeps the shim free of any dependency on the compiler's
 * own module graph. The shim is deliberately tiny: only the helpers the constructs of WP-026,
 * WP-027 and WP-038 need, no stdlib, no formatting library, no reflection. Its behaviour is
 * covered by the acceptance tests, which type-check the emitted TypeScript with the TypeScript
 * compiler API and run the compiled JavaScript under node.
 *
 * Shape. Two type aliases and one frozen namespace object, `__setu` (`RUNTIME_NAME`):
 *
 *   -- the types (WP-038) --
 *   Option<T>                   `{ tag: "some"; value: T } | { tag: "none" }`
 *   Result<T, E>                `{ tag: "ok"; value: T } | { tag: "err"; error: E }`
 *
 *   -- Option and Result --
 *   __setu.NONE                 the empty Option, a frozen singleton, typed `Option<never>`
 *   __setu.none                 an alias of NONE (what a bare `None` expression emits)
 *   __setu.some(value)          Option<T> with a value
 *   __setu.ok(value)            Result<T, never> with a value
 *   __setu.err(error)           Result<never, E> with an error
 *   __setu.isSome/isNone/isOk/isErr(value)
 *   __setu.unwrap(value)        the value, or a throw when empty
 *   __setu.unwrapOr(value, fallback)
 *   __setu.unwrapOrElse(value, fallback)  the fallback is a thunk, called only when empty
 *   __setu.unwrapErr(value)     the error of an Err, or a throw
 *   __setu.expect(value, message)
 *
 *   -- types --
 *   __setu.structType(name, fields)     the factory of one struct type
 *   __setu.enumType(name, arities)      the namespace of one enum type
 *   __setu.eq(a, b)                     structural equality (what Setu `==` lowers to)
 *
 *   -- sequences and output --
 *   __setu.index(target, i)     bounds-checked read; a RangeError when out of bounds
 *   __setu.indexSet(target, i, value)  bounds-checked write
 *   __setu.len(value)           the length of a string or a list, counted as the JavaScript
 *                               target's `.length` counts it (audit finding B-04): UTF-16 code
 *                               units for a string, the element count for an array, a `len()`
 *                               method or a numeric `length` field on an object, and a
 *                               TypeError for anything else
 *   __setu.show(value, nested)  the printable form of a value (what `print` writes)
 *   __setu.idiv(a, b)           integer division, truncated toward zero; a zero divisor throws a
 *                               RangeError (audit finding B-06)
 *   __setu.mod(a, b)            the remainder of a division, the sign of the dividend; a zero
 *                               divisor throws a RangeError (audit finding B-06)
 *   print(value)                a provisional stand-in for the stdlib print
 *
 * Integer division and the remainder trap on a zero divisor, the same contract as the SIR `div`
 * and `rem`, the wasm backend's `i64.div_s` / `i64.rem_s` and the JavaScript and Python shims
 * (audit finding B-06). TypeScript's own `/` and `%` give Infinity and NaN, so both operations go
 * through the shim, which checks the divisor before it divides. Float division is left alone:
 * `1.0 / 0.0` is Infinity, the IEEE result the SIR `fdiv` names.
 *
 * ## Typing rules the shim follows
 *
 * The shim is written for a strict TypeScript project: `strict`, `noUncheckedIndexedAccess` and
 * `exactOptionalPropertyTypes` all hold on it, and it is compiled that way in the acceptance
 * test. Where the JavaScript shim is untyped, this one says what it returns: `some` yields an
 * `Option<T>`, `ok` a `Result<T, never>` (so an `Ok` fits a `Result<T, E>` for any `E`), `err` a
 * `Result<never, E>` (so an `Err` fits a `Result<T, E>` for any `T`), and `NONE` an
 * `Option<never>` (so `None` fits any `Option<T>`).
 *
 * `unwrapOr` and `unwrapOrElse` are typed with a second type parameter (`<T, U>` returning
 * `T | U`) on purpose: `None` has the type `Option<never>`, and a signature that tied the
 * fallback to `T` would infer `T = never` and then reject the fallback. The result is the union
 * of the two, which for the common case (`Option<number>` and `0`) collapses to `number`.
 *
 * `print` takes `unknown`, so any value may be printed. The emitted file is an ES module (a
 * module with no exported declaration ends in `export {};`), so this `print` shadows the DOM
 * library's `print(): void` global rather than colliding with it: the emitted module type-checks
 * under any TypeScript configuration, DOM or Node.
 *
 * ## The value model
 *
 * Option and Result are plain tagged records (`{ tag, value }` / `{ tag, error }`) rather than
 * classes: the TypeScript backend erases generics in the emitted *code* (they survive in the
 * *types*), and a tag plus a field is what the plan's feature matrix calls "dynamic dispatch:
 * object plus tag".
 *
 * A struct value is a plain object whose own enumerable keys are exactly its fields, in field
 * order, plus one non-enumerable `__type` holding the struct's name. A struct is therefore made
 * by calling its factory — `Point(1, 2)` in Setu emits `Point(1, 2)` in TypeScript, where
 * `Point` is the `const Point = __setu.structType("Point", ["x", "y"]) as (x: number, y: number)
 * => Point` the emitter wrote below the `interface Point` that gives it its type.
 *
 * An enum value is `{ tag, payload }` with a non-enumerable `enum` holding the enum's name; a
 * unit variant is a frozen singleton with an empty frozen payload. `Shape.Circle(2.5)` in Setu
 * emits `Shape.Circle(2.5)`, where `Shape` is the `const Shape = __setu.enumType(...) as { ... }`
 * the emitter wrote below the `type Shape` discriminated union.
 *
 * `__type` and `enum` are non-enumerable on purpose: `Object.keys` of a struct value is its
 * field list, so equality and printing walk fields without special cases for the tag.
 *
 * ## Equality
 *
 * Setu `==` is structural, so it lowers to `__setu.eq`, never to `===`: two struct values with
 * the same type and the same fields are equal, two enum values with the same variant and equal
 * payloads are equal, and `Some(1) == Some(1)` is true. Primitives compare strictly (`1` is not
 * `"1"`), lists compare element-wise, and two values of different types are never equal.
 *
 * Plan: BACK-002 (TypeScript backend), PASS-036 (code emitter), WP-038.
 */

/** The name of the runtime namespace in emitted code. Emitted identifiers never start with an
 *  underscore run like this, so a Setu name cannot collide with it. */
export const RUNTIME_NAME = "__setu";

/** The runtime shim, as TypeScript source. Emitted verbatim (one line per array entry) at the
 *  top of a module when the emitter runs with `runtime: "inline"`. */
export const TS_RUNTIME_SOURCE: string = [
  `type Option<T> = { readonly tag: "some"; readonly value: T } | { readonly tag: "none" };`,
  `type Result<T, E> = { readonly tag: "ok"; readonly value: T } | { readonly tag: "err"; readonly error: E };`,
  `const ${RUNTIME_NAME} = (() => {`,
  `  const NONE: Option<never> = Object.freeze({ tag: "none" }) as Option<never>;`,
  `  const some = <T>(value: T): Option<T> => ({ tag: "some", value });`,
  `  const ok = <T>(value: T): Result<T, never> => ({ tag: "ok", value });`,
  `  const err = <E>(error: E): Result<never, E> => ({ tag: "err", error });`,
  `  const isSome = (value: { readonly tag: string }): boolean => value.tag === "some";`,
  `  const isNone = (value: { readonly tag: string }): boolean => value.tag === "none";`,
  `  const isOk = (value: { readonly tag: string }): boolean => value.tag === "ok";`,
  `  const isErr = (value: { readonly tag: string }): boolean => value.tag === "err";`,
  `  const unwrap = <T>(value: Option<T> | Result<T, unknown>): T => {`,
  `    if (value.tag === "some" || value.tag === "ok") return value.value;`,
  `    throw new Error("unwrap of " + value.tag);`,
  `  };`,
  `  const unwrapOr = <T, U>(value: Option<T> | Result<T, unknown>, fallback: U): T | U =>`,
  `    value.tag === "some" || value.tag === "ok" ? value.value : fallback;`,
  `  const unwrapOrElse = <T, U>(value: Option<T> | Result<T, unknown>, fallback: () => U): T | U =>`,
  `    value.tag === "some" || value.tag === "ok" ? value.value : fallback();`,
  `  const unwrapErr = <E>(value: Result<unknown, E>): E => {`,
  `    if (value.tag === "err") return value.error;`,
  `    throw new Error("unwrapErr of " + value.tag);`,
  `  };`,
  `  const expect = <T>(value: Option<T> | Result<T, unknown>, message: string): T => {`,
  `    if (value.tag === "some" || value.tag === "ok") return value.value;`,
  `    throw new Error(message);`,
  `  };`,
  `  const tag = <T extends object>(record: T, key: string, value: string): T => {`,
  `    Object.defineProperty(record, key, { value, enumerable: false, writable: true, configurable: true });`,
  `    return record;`,
  `  };`,
  `  const structType = (name: string, fields: readonly string[]): (...values: unknown[]) => unknown => {`,
  `    const make = (...values: unknown[]): Record<string, unknown> => {`,
  `      const record: Record<string, unknown> = tag({}, "__type", name);`,
  `      for (let i = 0; i < fields.length; i += 1) {`,
  `        const field = fields[i];`,
  `        if (field !== undefined) record[field] = values[i];`,
  `      }`,
  `      return record;`,
  `    };`,
  `    Object.defineProperty(make, "name", { value: name });`,
  `    return make;`,
  `  };`,
  `  const variant = (name: string, tagName: string, payload: readonly unknown[]): unknown =>`,
  `    tag({ tag: tagName, payload }, "enum", name);`,
  `  const enumType = (name: string, arities: Readonly<Record<string, number>>): Record<string, unknown> => {`,
  `    const type: Record<string, unknown> = {};`,
  `    for (const variantName of Object.keys(arities)) {`,
  `      const arity = arities[variantName] ?? 0;`,
  `      const make: unknown = arity === 0`,
  `        ? Object.freeze(variant(name, variantName, Object.freeze([])))`,
  `        : (...payload: unknown[]) => variant(name, variantName, payload);`,
  `      Object.defineProperty(type, variantName, { value: make, enumerable: true });`,
  `    }`,
  `    return Object.freeze(type);`,
  `  };`,
  `  const kindOf = (value: Record<string, unknown>): string => {`,
  `    const record = value as { __type?: unknown; enum?: unknown; tag?: unknown };`,
  `    if (record.__type !== undefined) return String(record.__type);`,
  `    if (record.enum !== undefined) return String(record.enum);`,
  `    if (record.tag === "some" || record.tag === "none") return "Option";`,
  `    if (record.tag === "ok" || record.tag === "err") return "Result";`,
  `    return "";`,
  `  };`,
  `  const eq = (a: unknown, b: unknown): boolean => {`,
  `    if (a === b) return true;`,
  `    if (typeof a !== "object" || typeof b !== "object") return false;`,
  `    if (a === null || b === null) return false;`,
  `    if (Array.isArray(a) || Array.isArray(b)) {`,
  `      if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;`,
  `      return a.every((item: unknown, i: number) => eq(item, b[i]));`,
  `    }`,
  `    const left = a as Record<string, unknown>;`,
  `    const right = b as Record<string, unknown>;`,
  `    if (kindOf(left) !== kindOf(right)) return false;`,
  `    const keys = Object.keys(left);`,
  `    if (keys.length !== Object.keys(right).length) return false;`,
  `    return keys.every((key) => Object.prototype.hasOwnProperty.call(right, key) && eq(left[key], right[key]));`,
  `  };`,
  `  const show = (value: unknown, nested: boolean, depth?: number): string => {`,
  `    const level = depth === undefined ? 0 : depth;`,
  `    if (typeof value === "string") return nested ? JSON.stringify(value) : value;`,
  `    if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") {`,
  `      return String(value);`,
  `    }`,
  `    if (value === null) return "null";`,
  `    if (value === undefined) return "undefined";`,
  `    if (typeof value === "function") return "<fn " + (value.name || "anonymous") + ">";`,
  `    if (level > 8) return "...";`,
  `    if (Array.isArray(value)) {`,
  `      return "[" + value.map((item: unknown) => show(item, true, level + 1)).join(", ") + "]";`,
  `    }`,
  `    if (typeof value !== "object") return String(value);`,
  `    const record = value as Record<string, unknown>;`,
  `    const meta = value as { __type?: unknown; enum?: unknown; tag?: unknown; payload?: unknown };`,
  `    if (meta.__type !== undefined) {`,
  `      const fields = Object.keys(record);`,
  `      const body = fields.map((key) => key + ": " + show(record[key], true, level + 1)).join(", ");`,
  `      return fields.length === 0 ? String(meta.__type) : String(meta.__type) + " { " + body + " }";`,
  `    }`,
  `    if (meta.enum !== undefined) {`,
  `      const payload = Array.isArray(meta.payload) ? meta.payload : [];`,
  `      const body = payload.map((item: unknown) => show(item, true, level + 1)).join(", ");`,
  `      const variantName = String(meta.tag);`,
  `      return payload.length === 0 ? variantName : variantName + "(" + body + ")";`,
  `    }`,
  `    if (meta.tag === "none") return "None";`,
  `    if (meta.tag === "some") return "Some(" + show(record["value"], true, level + 1) + ")";`,
  `    if (meta.tag === "ok") return "Ok(" + show(record["value"], true, level + 1) + ")";`,
  `    if (meta.tag === "err") return "Err(" + show(record["error"], true, level + 1) + ")";`,
  `    const keys = Object.keys(record);`,
  `    if (keys.length === 0) return "{}";`,
  `    return "{ " + keys.map((key) => key + ": " + show(record[key], true, level + 1)).join(", ") + " }";`,
  `  };`,
  `  function index(target: string, i: number): string;`,
  `  function index<T>(target: readonly T[], i: number): T;`,
  `  function index(target: readonly unknown[] | string, i: number): unknown {`,
  `    if (!Number.isInteger(i) || i < 0 || i >= target.length) {`,
  `      throw new RangeError("index " + i + " out of bounds for length " + target.length);`,
  `    }`,
  `    return target[i];`,
  `  }`,
  `  const indexSet = <T>(target: T[], i: number, value: T): T => {`,
  `    index(target, i);`,
  `    target[i] = value;`,
  `    return value;`,
  `  };`,
  `  const len = (value: unknown): number => {`,
  `    if (typeof value === "string" || Array.isArray(value)) return value.length;`,
  `    if (value !== null && typeof value === "object") {`,
  `      const candidate = value as { len?: unknown; length?: unknown };`,
  `      if (typeof candidate.len === "function") return (candidate.len as () => number)();`,
  `      if (typeof candidate.length === "number") return candidate.length;`,
  `    }`,
  `    throw new TypeError("len of " + typeof value);`,
  `  };`,
  `  // Integer division and the remainder trap on a zero divisor (audit finding B-06): the SIR's`,
  `  // div traps, the wasm backend's i64.div_s traps, and Python raises ZeroDivisionError, so`,
  `  // TypeScript throws a RangeError rather than giving Infinity or NaN. The Math object is`,
  `  // reached through the global object so a Setu 'let Math = 1' cannot shadow it (B-07).`,
  `  const idiv = (a: number, b: number): number => {`,
  `    if (b === 0) throw new RangeError("division by zero");`,
  `    return globalThis.Math.trunc(a / b);`,
  `  };`,
  `  const mod = (a: number, b: number): number => {`,
  `    if (b === 0) throw new RangeError("division by zero");`,
  `    return a % b;`,
  `  };`,
  `  return Object.freeze({ NONE, none: NONE, some, ok, err, isSome, isNone, isOk, isErr, unwrap, unwrapOr, unwrapOrElse, unwrapErr, expect, structType, enumType, eq, show, index, indexSet, len, idiv, mod });`,
  `})();`,
  `const print = (value: unknown): void => console.log(${RUNTIME_NAME}.show(value, false));`,
].join("\n");

/** The runtime shim's source as a list of lines, without the trailing newline. */
export function runtimeLines(): readonly string[] {
  return TS_RUNTIME_SOURCE.split("\n");
}
