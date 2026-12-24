/** Setu compiler — the Python runtime shim (WP-036).
 *
 * The emitted Python calls a handful of helpers the target does not have natively: the Option
 * and Result constructors and their accessors, structural equality, the bounds-checked index
 * read and write, the value a `throw` carries through a Python exception, and the printable form
 * of a value. This module is those helpers, as one self-contained piece of Python 3 source that
 * the emitter places at the top of a module (option `runtime: "inline"`, the default), so the
 * emitted file runs on its own with nothing else to install and no import of the compiler.
 *
 * Why a string and not Python. The shim is *emitted text*, not compiler code: the compiler never
 * imports it, the emitted module does. Keeping it as a string keeps the emitted module a single
 * file. The shim is deliberately tiny: only the helpers the constructs of WP-036 need — no
 * stdlib, no formatting library, no reflection.
 *
 * ## Names
 *
 * Every helper is a module-level function whose name starts with `_setu_`, so the only names the
 * shim adds to the emitted module's namespace are the namespace object `__setu` and the
 * provisional `print`. The emitted module reaches the helpers through that object
 * (`__setu.some(7)`, `__setu.unwrap_or(x, 0)`), the same shape the JavaScript shim has, so the
 * two backends' emitted code reads alike. `print` is a module-level `def print(value)` that
 * shadows the builtin in the emitted module: Setu's `print` writes the Setu printable form
 * (`__setu.show`), not Python's `repr`, so `print(true)` writes `true`, not `True`.
 *
 * ## The value model
 *
 * Option and Result are one small class, `_setu_Tag`, carrying a tag (`none`, `some`, `ok`,
 * `err`) and the value or error it holds. Python has no sum type the shim could use without
 * making every emitted module import `dataclasses`, so a tag plus a field is what the plan's
 * feature matrix calls "dynamic dispatch: class plus tag".
 *
 * `None` in Setu is `__setu.NONE`, a `_setu_Tag("none")` — never Python's `None`. Python's
 * `None` is what an uninitialised `let` is bound to and what an expression the emitter could
 * not render becomes; it is a placeholder, not a Setu value.
 *
 * ## Equality
 *
 * Setu `==` is structural, so it lowers to `__setu.eq`, never to Python's `==`: two Option
 * values with the same tag and equal contents are equal, lists compare element-wise, and two
 * values of different kinds are never equal. `True` is not `1` and `1` is not `"1"`.
 *
 * ## Strings
 *
 * Setu strings are Python `str`, and Setu `Text` is Python `str`. `show` writes a string bare at
 * the top level and JSON-quoted when nested, so `print(Some("a"))` writes `Some("a")`.
 *
 * Plan: BACK-003 (Python backend), PASS-035 (runtime shim selector), WP-036.
 */

/** The name of the runtime namespace in emitted code. Emitted Setu identifiers never start with
 *  an underscore run like this, so a Setu name cannot collide with it. */
export const RUNTIME_NAME = "__setu";

/** The runtime shim, as Python 3 source. Emitted verbatim at the top of a module when the
 *  emitter runs with `runtime: "inline"`. */
export const PY_RUNTIME_SOURCE: string = `
# ---- Setu runtime shim (src/backend/py/runtime.ts, WP-036) ----
# The emitted module reaches these helpers through __setu. Every helper name starts with
# _setu_, so the shim adds only __setu and print to the module namespace.
import json as _json
import sys as _sys


class _setu_SetuError(Exception):
    """The exception a Setu throw raises: it carries the thrown value."""

    def __init__(self, value):
        Exception.__init__(self, value)
        self.value = value


class _setu_Tag:
    """An Option or Result value: a tag plus the value or error it carries."""

    __slots__ = ("tag", "value")

    def __init__(self, tag, value=None):
        self.tag = tag
        self.value = value

    def __repr__(self):
        return _setu_show(self)


_setu_NONE = _setu_Tag("none")


def _setu_some(value):
    return _setu_Tag("some", value)


def _setu_ok(value):
    return _setu_Tag("ok", value)


def _setu_err(error):
    return _setu_Tag("err", error)


def _setu_is_some(value):
    return isinstance(value, _setu_Tag) and value.tag == "some"


def _setu_is_none(value):
    return isinstance(value, _setu_Tag) and value.tag == "none"


def _setu_is_ok(value):
    return isinstance(value, _setu_Tag) and value.tag == "ok"


def _setu_is_err(value):
    return isinstance(value, _setu_Tag) and value.tag == "err"


def _setu_present(value):
    return isinstance(value, _setu_Tag) and value.tag in ("some", "ok")


def _setu_tag_of(value):
    return value.tag if isinstance(value, _setu_Tag) else _setu_show(value)


def _setu_unwrap(value):
    if _setu_present(value):
        return value.value
    raise _setu_SetuError("unwrap of " + _setu_tag_of(value))


def _setu_unwrap_or(value, fallback):
    return value.value if _setu_present(value) else fallback


def _setu_unwrap_or_else(value, fallback):
    return value.value if _setu_present(value) else fallback()


def _setu_unwrap_err(value):
    if isinstance(value, _setu_Tag) and value.tag == "err":
        return value.value
    raise _setu_SetuError("unwrap_err of " + _setu_tag_of(value))


def _setu_expect(value, message):
    if _setu_present(value):
        return value.value
    raise _setu_SetuError(message)


def _setu_caught(error):
    """The Setu value of a caught exception: the thrown value, or the exception itself."""
    return error.value if isinstance(error, _setu_SetuError) else error


def _setu_eq(a, b):
    if a is b:
        return True
    if isinstance(a, bool) or isinstance(b, bool):
        return isinstance(a, bool) and isinstance(b, bool) and a == b
    if isinstance(a, (int, float)) and isinstance(b, (int, float)):
        return a == b
    if isinstance(a, str) and isinstance(b, str):
        return a == b
    if isinstance(a, _setu_Tag) and isinstance(b, _setu_Tag):
        if a.tag != b.tag:
            return False
        return a.tag == "none" or _setu_eq(a.value, b.value)
    if isinstance(a, (list, tuple)) and isinstance(b, (list, tuple)):
        return len(a) == len(b) and all(_setu_eq(x, y) for x, y in zip(a, b))
    if isinstance(a, dict) and isinstance(b, dict):
        return len(a) == len(b) and all(k in b and _setu_eq(v, b[k]) for k, v in a.items())
    return False


def _setu_show(value, nested=False, depth=0):
    if isinstance(value, bool):
        return "true" if value else "false"
    if value is None:
        return "None"
    if isinstance(value, str):
        return _json.dumps(value, ensure_ascii=False) if nested else value
    if isinstance(value, (int, float)):
        if isinstance(value, float) and value.is_integer():
            return str(int(value))
        return repr(value)
    if depth > 8:
        return "..."
    if isinstance(value, _setu_Tag):
        if value.tag == "none":
            return "None"
        name = {"some": "Some", "ok": "Ok", "err": "Err"}.get(value.tag, value.tag)
        return name + "(" + _setu_show(value.value, True, depth + 1) + ")"
    if isinstance(value, (list, tuple)):
        return "[" + ", ".join(_setu_show(item, True, depth + 1) for item in value) + "]"
    if isinstance(value, dict):
        if not value:
            return "{}"
        body = ", ".join(
            _setu_show(k, True, depth + 1) + ": " + _setu_show(v, True, depth + 1)
            for k, v in value.items()
        )
        return "{ " + body + " }"
    if callable(value):
        return "<fn " + str(getattr(value, "__name__", "anonymous")) + ">"
    return str(value)


def _setu_index(target, i):
    if isinstance(i, bool) or not isinstance(i, int):
        raise _setu_SetuError("index " + _setu_show(i) + " is not an integer")
    if i < 0 or i >= len(target):
        raise IndexError("index " + str(i) + " out of bounds for length " + str(len(target)))
    return target[i]


def _setu_index_set(target, i, value):
    _setu_index(target, i)
    target[i] = value
    return value


class _setu_Runtime:
    """The namespace the emitted module reaches through: __setu.some, __setu.eq, ..."""


__setu = _setu_Runtime()
__setu.NONE = _setu_NONE
__setu.some = _setu_some
__setu.ok = _setu_ok
__setu.err = _setu_err
__setu.is_some = _setu_is_some
__setu.is_none = _setu_is_none
__setu.is_ok = _setu_is_ok
__setu.is_err = _setu_is_err
__setu.unwrap = _setu_unwrap
__setu.unwrap_or = _setu_unwrap_or
__setu.unwrap_or_else = _setu_unwrap_or_else
__setu.unwrap_err = _setu_unwrap_err
__setu.expect = _setu_expect
__setu.caught = _setu_caught
__setu.eq = _setu_eq
__setu.show = _setu_show
__setu.index = _setu_index
__setu.index_set = _setu_index_set
__setu.SetuError = _setu_SetuError


def print(value):
    """The provisional print: what Setu print writes until the stdlib is lowered."""
    _sys.stdout.write(_setu_show(value) + "\\n")
`.trim();

/** The runtime shim's source as a list of lines, without the trailing newline. */
export function runtimeLines(): readonly string[] {
  return PY_RUNTIME_SOURCE.split("\n");
}
