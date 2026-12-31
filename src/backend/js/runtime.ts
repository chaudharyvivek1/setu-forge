/** Setu compiler — the JavaScript runtime shim (WP-026, extended by WP-027).
 *
 * The emitted JavaScript calls a handful of helpers that the target does not have natively: the
 * Option and Result constructors and their accessors, the struct and enum factories, structural
 * equality, the bounds-checked index read and write, and the provisional `print`. This module is
 * those helpers, as one self-contained piece of JavaScript source that the emitter places at the
 * top of a module (option `runtime: "inline"`, the default) so the emitted file runs on its own
 * with nothing else to install.
 *
 * Why a string and not TypeScript. The shim is *emitted text*, not compiler code: the compiler
 * never imports it, the emitted module does. Keeping it as a string keeps the emitted module a
 * single file and keeps the shim free of any dependency on the compiler's own module graph.
 * The shim is deliberately tiny: only the helpers the constructs of WP-026 and WP-027 need, no
 * stdlib, no formatting library, no reflection. Its behaviour is covered by the acceptance tests,
 * which run the emitted JavaScript under node.
 *
 * Shape. One frozen namespace object, `__setu` (`RUNTIME_NAME`), holds every helper:
 *
 *   -- Option and Result (WP-026) --
 *   __setu.NONE                 the empty Option, a frozen singleton
 *   __setu.none                 an alias of NONE (what a bare `None` expression emits)
 *   __setu.some(value)          Option with a value
 *   __setu.ok(value)            Result with a value
 *   __setu.err(error)           Result with an error
 *   __setu.isSome/isNone/isOk/isErr(value)
 *   __setu.unwrap(value)        the value, or a throw when empty
 *   __setu.unwrapOr(value, fallback)
 *   __setu.unwrapOrElse(value, fallback)  the fallback is a thunk, called only when empty (WP-027)
 *   __setu.unwrapErr(value)     the error of an Err, or a throw (WP-027)
 *   __setu.expect(value, message)
 *
 *   -- types (WP-027) --
 *   __setu.structType(name, fields)     the factory of one struct type
 *   __setu.method(factory, name, fn)    install one impl method on a struct type
 *   __setu.enumType(name, arities)      the namespace of one enum type
 *   __setu.agent(name, spec)            the descriptor of one agent block
 *   __setu.eq(a, b)                     structural equality (what Setu `==` lowers to)
 *
 *   -- sequences and output (WP-026) --
 *   __setu.index(target, i)     bounds-checked read; a RangeError when out of bounds
 *   __setu.indexSet(target, i, value)  bounds-checked write
 *   __setu.show(value, nested)  the printable form of a value (what `print` writes)
 *   __setu.len(value)           the length of a list, string, map or set
 *
 *   -- std.math (STD-005) --
 *   __setu.abs/min/max/floor/ceil/round/sqrt/ln/cos/sin(value[, value])
 *                               the prelude's math functions, lowered from a call to one of
 *                               them; `trunc(value)` truncates toward zero.
 *                               They reach the Math object through the global object, so a
 *                               Setu `let Math = 1` does not shadow them (B-07).
 *   print(value)                a provisional stand-in for the stdlib print
 *
 *   -- integer arithmetic (B-06) --
 *   __setu.idiv(a, b)           integer division, truncated toward zero (A-12); a zero divisor
 *                               throws a RangeError (B-06), as the SIR `div` traps
 *   __setu.mod(a, b)            the remainder of a division, truncated toward zero, the sign of
 *                               the dividend; a zero divisor throws a RangeError (B-06)
 *
 * Integer division and the remainder trap on a zero divisor, the same contract as the SIR `div`
 * and `rem` and the wasm backend's `i64.div_s` / `i64.rem_s` (audit finding B-06). JavaScript's
 * own `/` and `%` give Infinity and NaN instead, so both operations go through the shim, which
 * checks the divisor before it divides. Float division is left alone: `1.0 / 0.0` is Infinity,
 * the IEEE result the SIR `fdiv` names.
 *
 * The `print` binding is emitted alongside the namespace, at module top level, only so that an
 * emitted module can be run by the acceptance test before the standard library is lowered. It
 * is not part of the namespace and it is not a language guarantee.
 *
 * ## The value model
 *
 * Option and Result are plain tagged records (`{ tag, value }` / `{ tag, error }`) rather than
 * classes: the JS backend erases generics, and a tag plus a field is what the plan's feature
 * matrix calls "dynamic dispatch: object plus tag".
 *
 * A struct value is a plain object whose own enumerable keys are exactly its fields, in field
 * order, plus one non-enumerable `__type` holding the struct's name. A struct is therefore made
 * by calling its factory — `Point(1, 2)` in Setu emits `Point(1, 2)` in JavaScript, where
 * `Point` is the `const Point = __setu.structType("Point", ["x", "y"])` the emitter wrote above
 * it. Field order is the layout contract (`struct-type.md`), so the factory is positional.
 *
 * Every record of one struct type shares a prototype, so an `impl` method is a property of that
 * prototype: `__setu.method(Point, "len", fn)` installs `len`, and `p.len()` in Setu emits
 * `p.len()` in JavaScript with the receiver as `this`. The prototype's own properties are
 * non-enumerable, so they never appear in `Object.keys`, in equality or in printing. A method
 * without a `self` receiver is an associated function and is emitted on the factory itself
 * (`Point.new = function ...`), because the emitter has no receiver to bind.
 *
 * An `agent` block is a descriptor: `__setu.agent("Reviewer", spec)` freezes `{ name, tools,
 * budget, tasks, fns }`. The tools are the names the agent declared, the budget is its numeric
 * caps, and the tasks and functions are the emitted functions themselves.
 *
 * An enum value is `{ tag, payload }` with a non-enumerable `enum` holding the enum's name; a
 * unit variant is a frozen singleton with an empty frozen payload. `Shape.Circle(2.5)` in Setu
 * emits `Shape.Circle(2.5)`, where `Shape` is the `const Shape = __setu.enumType(...)` the
 * emitter wrote, and a unit variant is the value `Color.Red` rather than a call.
 *
 * `__type` and `enum` are non-enumerable on purpose: `Object.keys` of a struct value is its
 * field list, so equality and printing walk fields without special cases for the tag.
 *
 * ## Equality
 *
 * Setu `==` is structural, so it lowers to `__setu.eq`, never to `===`: two struct values with
 * the same type and the same fields are equal, two enum values with the same variant and equal
 * payloads are equal, and `Some(1) == Some(1)` is true. Primitives compare strictly (`1` is not
 * `"1"`), lists compare element-wise, and two values of different types are never equal. This is
 * the equality impl that WP-026's emitter left to a later package.
 *
 * Plan: BACK-001 (JavaScript backend), PASS-035 (runtime shim selector), WP-026, WP-027.
 */

/** The name of the runtime namespace in emitted code. Emitted identifiers never start with an
 *  underscore run like this, so a Setu name cannot collide with it. */
export const RUNTIME_NAME = "__setu";

/** The runtime shim, as JavaScript source. Emitted verbatim (one line per array entry) at the
 *  top of a module when the emitter runs with `runtime: "inline"`. */
export const JS_RUNTIME_SOURCE: string = [
  `const ${RUNTIME_NAME} = (() => {`,
  `  const NONE = Object.freeze({ tag: "none" });`,
  `  const some = (value) => ({ tag: "some", value });`,
  `  const ok = (value) => ({ tag: "ok", value });`,
  `  const err = (error) => ({ tag: "err", error });`,
  `  const isSome = (value) => value.tag === "some";`,
  `  const isNone = (value) => value.tag === "none";`,
  `  const isOk = (value) => value.tag === "ok";`,
  `  const isErr = (value) => value.tag === "err";`,
  `  const present = (value) => value.tag === "ok" || value.tag === "some";`,
  `  const unwrap = (value) => {`,
  `    if (present(value)) return value.value;`,
  `    throw new Error("unwrap of " + value.tag);`,
  `  };`,
  `  const unwrapOr = (value, fallback) => (present(value) ? value.value : fallback);`,
  `  const unwrapOrElse = (value, fallback) => (present(value) ? value.value : fallback());`,
  `  const unwrapErr = (value) => {`,
  `    if (value.tag === "err") return value.error;`,
  `    throw new Error("unwrapErr of " + value.tag);`,
  `  };`,
  `  const expect = (value, message) => {`,
  `    if (present(value)) return value.value;`,
  `    throw new Error(message);`,
  `  };`,
  `  const tag = (record, key, value) => {`,
  `    Object.defineProperty(record, key, { value, enumerable: false, writable: true, configurable: true });`,
  `    return record;`,
  `  };`,
  `  const structType = (name, fields) => {`,
  `    const proto = {};`,
  `    const make = (...values) => {`,
  `      const record = Object.create(proto);`,
  `      tag(record, "__type", name);`,
  `      for (let i = 0; i < fields.length; i += 1) record[fields[i]] = values[i];`,
  `      return record;`,
  `    };`,
  `    Object.defineProperty(make, "name", { value: name });`,
  `    Object.defineProperty(make, "__methods", { value: proto });`,
  `    return make;`,
  `  };`,
  `  const method = (factory, name, fn) => {`,
  `    factory.__methods[name] = function (...args) { return fn(this, ...args); };`,
  `    return factory;`,
  `  };`,
  `  const agent = (name, spec) => Object.freeze(Object.assign({ name }, spec));`,
  `  const variant = (name, tagName, payload) => tag({ tag: tagName, payload }, "enum", name);`,
  `  const enumType = (name, arities) => {`,
  `    const type = {};`,
  `    for (const variantName of Object.keys(arities)) {`,
  `      const arity = arities[variantName];`,
  `      const make = arity === 0`,
  `        ? Object.freeze(variant(name, variantName, Object.freeze([])))`,
  `        : (...payload) => variant(name, variantName, payload);`,
  `      Object.defineProperty(type, variantName, { value: make, enumerable: true });`,
  `    }`,
  `    return Object.freeze(type);`,
  `  };`,
  `  const kindOf = (value) => {`,
  `    if (value.__type !== undefined) return value.__type;`,
  `    if (value.enum !== undefined) return value.enum;`,
  `    if (value.tag === "some" || value.tag === "none") return "Option";`,
  `    if (value.tag === "ok" || value.tag === "err") return "Result";`,
  `    return "";`,
  `  };`,
  `  const eq = (a, b) => {`,
  `    if (a === b) return true;`,
  `    if (typeof a !== "object" || typeof b !== "object") return false;`,
  `    if (a === null || b === null) return false;`,
  `    if (Array.isArray(a) || Array.isArray(b)) {`,
  `      if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;`,
  `      return a.every((item, i) => eq(item, b[i]));`,
  `    }`,
  `    if (kindOf(a) !== kindOf(b)) return false;`,
  `    const keys = Object.keys(a);`,
  `    if (keys.length !== Object.keys(b).length) return false;`,
  `    return keys.every((key) => Object.prototype.hasOwnProperty.call(b, key) && eq(a[key], b[key]));`,
  `  };`,
  `  const show = (value, nested, depth) => {`,
  `    const level = depth === undefined ? 0 : depth;`,
  `    if (typeof value === "string") return nested ? JSON.stringify(value) : value;`,
  `    if (typeof value === "number" || typeof value === "boolean") return String(value);`,
  `    if (typeof value === "bigint") return String(value);`,
  `    if (value === null) return "null";`,
  `    if (value === undefined) return "undefined";`,
  `    if (typeof value === "function") return "<fn " + (value.name || "anonymous") + ">";`,
  `    if (level > 8) return "...";`,
  `    if (Array.isArray(value)) return "[" + value.map((item) => show(item, true, level + 1)).join(", ") + "]";`,
  `    if (value.__type !== undefined) {`,
  `      const fields = Object.keys(value);`,
  `      const body = fields.map((key) => key + ": " + show(value[key], true, level + 1)).join(", ");`,
  `      return fields.length === 0 ? value.__type : value.__type + " { " + body + " }";`,
  `    }`,
  `    if (value.enum !== undefined) {`,
  `      const payload = value.payload || [];`,
  `      const body = payload.map((item) => show(item, true, level + 1)).join(", ");`,
  `      return payload.length === 0 ? value.tag : value.tag + "(" + body + ")";`,
  `    }`,
  `    if (value.tag === "none") return "None";`,
  `    if (value.tag === "some") return "Some(" + show(value.value, true, level + 1) + ")";`,
  `    if (value.tag === "ok") return "Ok(" + show(value.value, true, level + 1) + ")";`,
  `    if (value.tag === "err") return "Err(" + show(value.error, true, level + 1) + ")";`,
  `    const keys = Object.keys(value);`,
  `    if (keys.length === 0) return "{}";`,
  `    return "{ " + keys.map((key) => key + ": " + show(value[key], true, level + 1)).join(", ") + " }";`,
  `  };`,
  `  const index = (target, i) => {`,
  `    if (!Number.isInteger(i) || i < 0 || i >= target.length) {`,
  `      throw new RangeError("index " + i + " out of bounds for length " + target.length);`,
  `    }`,
  `    return target[i];`,
  `  };`,
  `  const indexSet = (target, i, value) => {`,
  `    index(target, i);`,
  `    target[i] = value;`,
  `    return value;`,
  `  };`,
  `  const list = (...items) => items;`,
  `  const len = (value) => {`,
  `    if (typeof value === "string" || Array.isArray(value)) return value.length;`,
  `    if (value instanceof Map || value instanceof Set) return value.size;`,
  `    if (value !== null && typeof value === "object" && typeof value.len === "function") return value.len();`,
  `    if (value !== null && typeof value === "object" && typeof value.length === "number") return value.length;`,
  `    throw new TypeError("len of " + typeof value);`,
  `  };`,
  `  // std.math (STD-005): the prelude's math functions. They reach the Math object through the`,
  `  // global object and never by its name: a Setu program may declare a Math of its own`,
  `  // (let Math = 1), which shadows the global Math for the whole module -- this shim included,`,
  `  // since it is emitted at the top of the same file (audit finding B-07).`,
  `  const math = globalThis.Math;`,
  `  const trunc = (value) => math.trunc(value);`,
  `  // Integer division and the remainder trap on a zero divisor (audit finding B-06): the SIR's`,
  `  // div traps, the wasm backend's i64.div_s traps, and Python raises ZeroDivisionError, so`,
  `  // JavaScript throws a RangeError rather than giving Infinity or NaN. Float division keeps`,
  `  // JavaScript's own IEEE result.`,
  `  const idiv = (a, b) => {`,
  `    if (b === 0) throw new RangeError("division by zero");`,
  `    return math.trunc(a / b);`,
  `  };`,
  `  const mod = (a, b) => {`,
  `    if (b === 0) throw new RangeError("division by zero");`,
  `    return a % b;`,
  `  };`,
  `  const abs = (value) => math.abs(value);`,
  `  const min = (a, b) => math.min(a, b);`,
  `  const max = (a, b) => math.max(a, b);`,
  `  const floor = (value) => math.floor(value);`,
  `  const ceil = (value) => math.ceil(value);`,
  `  const round = (value) => math.round(value);`,
  `  const sqrt = (value) => math.sqrt(value);`,
  `  const ln = (value) => math.log(value);`,
  `  const toFloat = (value) => Number(value);`,
  `  const toInt = (value) => Math.trunc(Number(value));`,
  `  const cos = (value) => math.cos(value);`,
  `  const sin = (value) => math.sin(value);`,
  `  return Object.freeze({ NONE, none: NONE, some, ok, err, isSome, isNone, isOk, isErr, unwrap, unwrapOr, unwrapOrElse, unwrapErr, expect, structType, method, enumType, agent, eq, show, index, indexSet, list, len, trunc, idiv, mod, abs, min, max, floor, ceil, round, sqrt, ln, cos, sin, toFloat, toInt });`,
  `})();`,
  `const print = (value) => console.log(__setu.show(value, false));`,
].join("\n");

/** The runtime shim's source as a list of lines, without the trailing newline. */
export function runtimeLines(): readonly string[] {
  return JS_RUNTIME_SOURCE.split("\n");
}
