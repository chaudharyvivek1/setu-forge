/** Setu compiler — the JavaScript runtime shim (WP-026).
 *
 * The emitted JavaScript calls a handful of helpers that the target does not have natively: the
 * Option and Result constructors, their small accessor set, and the bounds-checked index read
 * and write. This module is those helpers, as one self-contained piece of JavaScript source that
 * the emitter can place at the top of a module (option `runtime: "inline"`, the default) so the
 * emitted file runs on its own with nothing else to install.
 *
 * Why a string and not TypeScript. The shim is *emitted text*, not compiler code: the compiler
 * never imports it, the emitted module does. Keeping it as a string keeps the emitted module a
 * single file and keeps the shim free of any dependency on the compiler's own module graph.
 * The shim is deliberately tiny: only the helpers the constructs of WP-026 need, no stdlib, no
 * formatting library, no reflection. Its behaviour is covered by the acceptance test, which
 * runs the emitted JavaScript under node.
 *
 * Shape. One frozen namespace object, `__setu` (`RUNTIME_NAME`), holds every helper:
 *
 *   __setu.NONE                 the empty Option, a frozen singleton
 *   __setu.none                 an alias of NONE (what a bare `None` expression emits)
 *   __setu.some(value)          Option with a value
 *   __setu.ok(value)            Result with a value
 *   __setu.err(error)           Result with an error
 *   __setu.isSome/isNone/isOk/isErr(value)
 *   __setu.unwrap(value)        the value, or a throw when empty
 *   __setu.unwrapOr(value, fallback)
 *   __setu.expect(value, message)
 *   __setu.index(target, i)     bounds-checked read; a RangeError when out of bounds
 *   __setu.indexSet(target, i, value)  bounds-checked write
 *   print(value)                a provisional stand-in for the stdlib print
 *
 * The `print` binding is emitted alongside the namespace, at module top level, only so that an
 * emitted module can be run by the acceptance test before the standard library is lowered. It
 * is not part of the namespace and it is not a language guarantee.
 *
 * Option and Result are plain tagged records (`{ tag, value }` / `{ tag, error }`) rather than
 * classes: the JS backend erases generics, and a tag plus a field is what the plan's feature
 * matrix calls "dynamic dispatch: object plus tag".
 *
 * Plan: BACK-001 (JavaScript backend), WP-026.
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
  `  const expect = (value, message) => {`,
  `    if (present(value)) return value.value;`,
  `    throw new Error(message);`,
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
  `  return { NONE, none: NONE, some, ok, err, isSome, isNone, isOk, isErr, unwrap, unwrapOr, expect, index, indexSet };`,
  `})();`,
  `const print = (value) => console.log(typeof value === "string" ? value : String(value));`,
].join("\n");

/** The runtime shim's source as a list of lines, without the trailing newline. */
export function runtimeLines(): readonly string[] {
  return JS_RUNTIME_SOURCE.split("\n");
}
