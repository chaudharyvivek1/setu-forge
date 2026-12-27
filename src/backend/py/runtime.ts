/** Setu compiler — the Python runtime shim (WP-036, extended by WP-037 and GAP-9).
 *
 * The emitted Python calls a handful of helpers the target does not have natively: the Option
 * and Result constructors and their accessors, the combinators that transform a Result or an
 * Option without unwrapping it, structural equality, the truncated remainder, the bounds-checked
 * index read and write, the value a `throw` carries through a Python exception, the base class of
 * an emitted struct
 * and the namespace of an emitted enum, and the printable form of a value.
 * This module is those helpers, as one self-contained piece of Python 3 source that the emitter
 * places at the top of a module (option `runtime: "inline"`, the default), so the emitted file
 * runs on its own with nothing else to install and no import of the compiler.
 *
 * Why a string and not Python. The shim is *emitted text*, not compiler code: the compiler never
 * imports it, the emitted module does. Keeping it as a string keeps the emitted module a single
 * file. The shim is deliberately tiny: only the helpers the Option, Result, sequence and error
 * constructs need — the standard library (`json`, `math`, `sys`) and nothing else: no formatting library,
 * no reflection, no `dataclasses`.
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
 * `err`) and the value or error it holds — what the plan's feature matrix calls "dynamic
 * dispatch: class plus tag", and what `result-type.md` calls "a small Result class". A tag is
 * what both types are: `Some(x)` is `_setu_Tag("some", x)`, `Ok(x)` is `_setu_Tag("ok", x)`,
 * `Err(e)` is `_setu_Tag("err", e)`, and `None` is the singleton `_setu_NONE`, a
 * `_setu_Tag("none")`. Python's own `None` is never a Setu value: it is what an uninitialised
 * `let` is bound to and what an expression the emitter could not render becomes — a placeholder,
 * not an Option. `show` writes it as `undefined`, which is the form the JavaScript target gives
 * the same placeholder, so a value the two targets print alike stays alike.
 *
 * ## The API
 *
 *   -- Option and Result, construction and test --
 *   __setu.NONE                   the empty Option, a singleton
 *   __setu.none                   an alias of NONE (what a bare `None` expression emits)
 *   __setu.some(value)            Some
 *   __setu.ok(value)              Ok
 *   __setu.err(error)             Err
 *   __setu.is_some/is_none/is_ok/is_err(value)
 *   __setu.tag(value)             the tag name of a tag value, or the shown value otherwise
 *
 *   -- extraction (a present value, or a SetuError) --
 *   __setu.unwrap(value)              the value, or raise when absent
 *   __setu.unwrap_or(value, fallback) the value, or the fallback value
 *   __setu.unwrap_or_else(value, thunk)  the value, or thunk() — the thunk runs only when absent
 *   __setu.unwrap_err(value)          the error of an Err, or raise
 *   __setu.expect(value, message)     the value, or raise with the message
 *   __setu.expect_err(value, message) the error of an Err, or raise with the message
 *
 *   -- combinators (WP-037): the tag is kept, the contents are transformed --
 *   __setu.map(value, f)          Some(x) -> Some(f(x)), Ok(x) -> Ok(f(x)); None/Err unchanged
 *   __setu.map_err(value, f)      Err(e) -> Err(f(e)); a present value unchanged
 *   __setu.and_then(value, f)     Some(x) -> f(x), Ok(x) -> f(x), where f returns a tag
 *   __setu.or_else(value, f)      a present value unchanged; Err(e) -> f(e), None -> f()
 *   __setu.ok_or(option, error)   Some(x) -> Ok(x), None -> Err(error)
 *   __setu.ok_or_else(option, thunk)  Some(x) -> Ok(x), None -> Err(thunk())
 *
 *   -- errors --
 *   __setu.SetuError              the exception a Setu throw raises; `.value` is the thrown value
 *   __setu.caught(exception)      the Setu value of a caught exception
 *
 *   -- structs and enums (GAP-9) --
 *   __setu.Struct                 the base class of an emitted struct: equality and the printed
 *                                 form; the emitted class names itself and its fields
 *   __setu.enum_type(name, variants)  the namespace of one enum, from its (attribute, tag,
 *                                 arity) variant list: a unit variant is a value, a payload
 *                                 variant is a factory taking the payload in declaration order
 *
 *   -- sequences, equality and output --
 *   __setu.eq(a, b)               structural equality (what Setu `==` lowers to)
 *   __setu.mod(a, b)              the remainder truncated toward zero (what Setu `%` lowers to)
 *   __setu.index(target, i)       bounds-checked read; IndexError out of bounds, KeyError on a
 *                                 dict key that is absent, SetuError for a non-integer index
 *   __setu.index_set(target, i, value)  bounds-checked write
 *   __setu.show(value, nested)    the printable form of a value (what `print` writes)
 *
 *   -- std.math (STD-005) and the Len trait (audit finding B-04) --
 *   __setu.len(value)             the length of a string or a sequence, counted as the
 *                                 JavaScript target counts it (UTF-16 code units for a string)
 *   __setu.abs/min/max(value)     Python's builtins, through the shim so that a Setu
 *                                 declaration of the same name cannot shadow them
 *   __setu.floor/ceil/sqrt(value) math.floor/ceil/sqrt
 *   __setu.ln(value)              math.log (the natural logarithm)
 *   __setu.cos/sin(value)         math.cos/sin
 *   __setu.round(value)           Python's round, which rounds halfway to even: the known
 *                                 divergence of audit finding B-05 (JavaScript rounds halfway
 *                                 up), kept until the language specifies the tie-breaking
 *   print(value)                  a provisional stand-in for the stdlib print
 *
 * ## The remainder
 *
 * Setu `%` is the remainder truncated toward zero, which is what JavaScript's `%` computes and
 * what Python's does not: Python's `%` floors, so `-7 % 3` is 2 in Python and -1 in Setu. The
 * magnitude of either is `abs(a) % abs(b)`, so `__setu.mod` takes that and restores the sign of
 * the dividend (`7 % -3` is 1, `-7 % -3` is -1). A zero divisor raises ZeroDivisionError, as it
 * does for Python's `%` and as the Dart and Lua backends report it; the magnitude is computed
 * without `math` (the shim imports `math` for the std.math helpers below, not for `%`). The
 * message is "division by zero", the same message the JavaScript and TypeScript shims throw
 * (a RangeError) and the one the Go, Dart, Lua, PHP, Rust and Swift shims fail with (audit
 * finding B-06).
 *
 * ## Equality
 *
 * Setu `==` is structural, so it lowers to `__setu.eq`, never to Python's `==`: two Option
 * values with the same tag and equal contents are equal, two Results with different tags are
 * not (`Ok(1) != Err(1)`), lists and tuples compare element-wise, dicts compare by key and
 * value, and two values of different kinds are never equal. `True` is not `1` and `1` is not
 * `"1"`.
 *
 * ## Strings and `show`
 *
 * Setu strings are Python `str`, and Setu `Text` is Python `str`. `show` writes a string bare at
 * the top level and JSON-quoted when nested, so `print(Some("a"))` writes `Some("a")` while
 * `print("a")` writes `a`. A float with no fractional part is written without it (`5.0` prints
 * as `5`), because Python's `/` on two ints is true division and Setu's `/` is not.
 *
 * ## The index check
 *
 * Python's own indexing wraps a negative index round to the end of the sequence; Setu's does
 * not. `__setu.index` rejects a negative index and an index at or past the length with an
 * `IndexError` naming the index and the length, so a bounds bug is a raise and not a silent
 * wrap. On a `dict` the index is a key, and a missing key is a `KeyError`.
 *
 * ## Limits (what the shim does not do)
 *
 *   - generics are erased: there is one tag class, not a `Result[T, E]` and an `Option[T]`, and
 *     one struct class per struct, not a parameterised one;
 *   - a struct is a plain mutable object: its fields are attributes, so `p.x = 9` is an ordinary
 *     assignment, and there is no copy-on-write or sharing behaviour;
 *   - an enum payload is a tuple, so `s.payload[0]` is a bounds-checked read of it, but the
 *     payload is not destructured (`match` is still E8972);
 *   - a trait, an impl and an agent are still E8971: there is no class protocol for them yet;
 *   - the combinators are reachable from emitted code only for the method names the emitter
 *     maps (`map`, `andThen`, `mapErr`, `orElse`, `okOr`, `okOrElse`, `expectErr` and the
 *     accessors); anything else must call the namespace directly;
 *   - `print` is provisional: it is not a language guarantee and goes away when the standard
 *     library is lowered.
 *
 * Plan: BACK-003 (Python backend), LANG-020 (optional types), LANG-021 (result types),
 * PASS-035 (runtime shim selector), WP-036, WP-037.
 */

/** The name of the runtime namespace in emitted code. Emitted Setu identifiers never start with
 *  an underscore run like this, so a Setu name cannot collide with it. */
export const RUNTIME_NAME = "__setu";

/** The runtime shim, as Python 3 source. Emitted verbatim at the top of a module when the
 *  emitter runs with `runtime: "inline"`. */
export const PY_RUNTIME_SOURCE: string = `
# ---- Setu runtime shim (src/backend/py/runtime.ts, WP-036, WP-037) ----
# The emitted module reaches these helpers through __setu. Every helper name starts with
# _setu_, so the shim adds only __setu and print to the module namespace.
import json as _json
import math as _math
import sys as _sys

# The builtins the std.math helpers and len below call, captured here so that a Setu declaration
# named abs, min, max, round or len (emitted at module level, below this shim) cannot shadow the
# function the shim needs: Python looks a global name up at call time, and a module-level def
# rebinds it.
_setu_b_abs = abs
_setu_b_len = len
_setu_b_max = max
_setu_b_min = min
_setu_b_round = round


class _setu_SetuError(Exception):
    """The exception a Setu throw raises: it carries the thrown value."""

    def __init__(self, value):
        Exception.__init__(self, value)
        self.value = value


class _setu_Tag:
    """An Option or Result value: a tag plus the value or error it carries.

    One class stands for both types, because the Python target erases generics: the tag says
    which constructor built the value (none, some, ok, err) and the field holds its payload.
    """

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


def _setu_tag(value):
    """The tag name of an Option or Result, for a dispatch the emitter cannot write yet."""
    return _setu_tag_of(value)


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


def _setu_expect_err(value, message):
    if isinstance(value, _setu_Tag) and value.tag == "err":
        return value.value
    raise _setu_SetuError(message)


# ---- combinators (WP-037) ------------------------------------------------------------------
# Each one keeps the tag and transforms the contents, so a Result stays a Result and an Option
# stays an Option. The callback is a Setu function value, which is a Python callable.


def _setu_map(value, f):
    if _setu_present(value):
        return _setu_Tag(value.tag, f(value.value))
    if isinstance(value, _setu_Tag):
        return value
    raise _setu_SetuError("map of " + _setu_tag_of(value))


def _setu_map_err(value, f):
    if isinstance(value, _setu_Tag) and value.tag == "err":
        return _setu_Tag("err", f(value.value))
    if isinstance(value, _setu_Tag):
        return value
    raise _setu_SetuError("map_err of " + _setu_tag_of(value))


def _setu_and_then(value, f):
    if _setu_present(value):
        result = f(value.value)
        if not isinstance(result, _setu_Tag):
            raise _setu_SetuError(
                "and_then callback must return an Option or a Result, got " + _setu_show(result)
            )
        return result
    if isinstance(value, _setu_Tag):
        return value
    raise _setu_SetuError("and_then of " + _setu_tag_of(value))


def _setu_or_else(value, f):
    if _setu_present(value):
        return value
    if isinstance(value, _setu_Tag):
        # An Err hands its error to the callback, as a Result's orElse does; the empty Option has
        # nothing to hand over, so its callback takes no argument.
        result = f(value.value) if value.tag == "err" else f()
        if not isinstance(result, _setu_Tag):
            raise _setu_SetuError(
                "or_else callback must return an Option or a Result, got " + _setu_show(result)
            )
        return result
    raise _setu_SetuError("or_else of " + _setu_tag_of(value))


def _setu_ok_or(value, error):
    if _setu_is_some(value):
        return _setu_Tag("ok", value.value)
    if _setu_is_none(value):
        return _setu_Tag("err", error)
    raise _setu_SetuError("ok_or of " + _setu_tag_of(value))


def _setu_ok_or_else(value, error):
    if _setu_is_some(value):
        return _setu_Tag("ok", value.value)
    if _setu_is_none(value):
        return _setu_Tag("err", error())
    raise _setu_SetuError("ok_or_else of " + _setu_tag_of(value))


def _setu_caught(error):
    """The Setu value of a caught exception: the thrown value, or the exception itself."""
    return error.value if isinstance(error, _setu_SetuError) else error


# ---- structs and enums (GAP-9) -------------------------------------------------------------
# A struct value is an instance of the class the emitter wrote for it: one attribute per field,
# in field order, named after the field. An enum value is a _setu_EnumValue: the variant's tag
# and its payload, a tuple in declaration order (empty for a unit variant). _setu_show and
# _setu_eq know both, so print and == work on them without the emitter doing anything special.


class _setu_Struct:
    """The base class of an emitted Setu struct.

    The emitted class names itself and its fields (_setu_name, _setu_fields, and _setu_attrs when
    a field's Python spelling differs from the Setu name) and defines the constructor; this base
    gives the value its printed form and its structural equality.
    """

    _setu_name = ""
    _setu_fields = ()
    _setu_attrs = None

    def __repr__(self):
        return _setu_show(self)

    def __eq__(self, other):
        return _setu_eq(self, other)

    def __ne__(self, other):
        return not _setu_eq(self, other)


class _setu_EnumValue:
    """One Setu enum value: the variant's tag and its payload, a tuple of the variant's fields."""

    __slots__ = ("_setu_enum", "tag", "payload")

    def __init__(self, enum_name, tag, payload):
        self._setu_enum = enum_name
        self.tag = tag
        self.payload = payload

    def __repr__(self):
        return _setu_show(self)

    def __eq__(self, other):
        return _setu_eq(self, other)

    def __ne__(self, other):
        return not _setu_eq(self, other)


def _setu_make_variant(enum_name, tag, arity):
    """The attribute of one enum variant: the value itself when it has no payload, a factory
    taking the payload's values in declaration order when it has one."""
    if arity == 0:
        return _setu_EnumValue(enum_name, tag, ())

    def build(*payload):
        if len(payload) != arity:
            raise _setu_SetuError(
                enum_name + "." + tag + " takes " + str(arity) + " value(s), got " + str(len(payload))
            )
        return _setu_EnumValue(enum_name, tag, payload)

    build.__name__ = tag
    return build


class _setu_EnumType:
    """The namespace of one Setu enum: one attribute per variant, named as the emitter spells it."""

    def __init__(self, name, variants):
        self._setu_name = name
        for attribute, tag, arity in variants:
            setattr(self, attribute, _setu_make_variant(name, tag, arity))


def _setu_enum_type(name, variants):
    """The namespace of one Setu enum, from its (attribute, tag, arity) variant list."""
    return _setu_EnumType(name, variants)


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
    if isinstance(a, _setu_Struct) and isinstance(b, _setu_Struct):
        # Two struct values are equal when they are of the same struct and every field is equal.
        if a._setu_name != b._setu_name:
            return False
        left = a._setu_attrs or a._setu_fields
        right = b._setu_attrs or b._setu_fields
        if len(left) != len(right):
            return False
        return all(_setu_eq(getattr(a, x), getattr(b, y)) for x, y in zip(left, right))
    if isinstance(a, _setu_EnumValue) and isinstance(b, _setu_EnumValue):
        # Two enum values are equal when they are of the same enum, the same variant, and carry
        # equal payloads: a unit variant is never equal to a payload variant.
        if a._setu_enum != b._setu_enum or a.tag != b.tag:
            return False
        return len(a.payload) == len(b.payload) and all(
            _setu_eq(x, y) for x, y in zip(a.payload, b.payload)
        )
    return False


def _setu_show(value, nested=False, depth=0):
    if isinstance(value, bool):
        return "true" if value else "false"
    if value is None:
        # Python's None is the placeholder the emitter binds an uninitialised let and a block
        # with no value to; Setu's own None is the Option, __setu.NONE, which prints as "None".
        # The JavaScript target writes "undefined" for the same placeholder, and a value the two
        # targets print differently is a conformance failure, so it is that here.
        return "undefined"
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
    if isinstance(value, _setu_Struct):
        labels = value._setu_fields
        if not labels:
            return value._setu_name
        attrs = value._setu_attrs or labels
        body = ", ".join(
            label + ": " + _setu_show(getattr(value, attr), True, depth + 1)
            for label, attr in zip(labels, attrs)
        )
        return value._setu_name + " { " + body + " }"
    if isinstance(value, _setu_EnumValue):
        if not value.payload:
            return value.tag
        return value.tag + "(" + ", ".join(
            _setu_show(item, True, depth + 1) for item in value.payload
        ) + ")"
    if callable(value):
        return "<fn " + str(getattr(value, "__name__", "anonymous")) + ">"
    return str(value)


def _setu_index(target, i):
    if isinstance(target, dict):
        # On a map the index is a key: a missing key is a KeyError naming the key, not a None.
        try:
            return target[i]
        except KeyError:
            raise KeyError("key " + _setu_show(i, True) + " not found")
    if isinstance(i, bool) or not isinstance(i, int):
        raise _setu_SetuError("index " + _setu_show(i) + " is not an integer")
    if i < 0 or i >= len(target):
        raise IndexError("index " + str(i) + " out of bounds for length " + str(len(target)))
    return target[i]


def _setu_index_set(target, i, value):
    if isinstance(target, dict):
        target[i] = value
        return value
    _setu_index(target, i)
    target[i] = value
    return value


def _setu_idiv(a, b):
    """Setu's integer division: int / int truncates toward zero (audit finding A-12).

    Python's / is a float division and its // floors, so neither is Setu's: 7 / 2 is 3 and
    -7 / 2 is -3. abs(a) // abs(b) is the magnitude and the signs give it back. A zero divisor
    raises ZeroDivisionError with the message "division by zero" -- the same runtime error
    contract the JavaScript and TypeScript shims have (a RangeError with that message) and the
    other backends report, as the SIR div and the wasm i64.div_s trap (audit finding B-06).
    """
    if b == 0:
        raise ZeroDivisionError("division by zero")
    quotient = abs(a) // abs(b)
    return -quotient if (a < 0) != (b < 0) else quotient


def _setu_mod(a, b):
    """Setu's percent operator: the remainder truncated toward zero, sign of the dividend.

    JavaScript's remainder is this operation and Python's is not: Python floors, so -7 % 3 is
    2 there and -1 in Setu. abs(a) % abs(b) is the magnitude of either, and the dividend's sign
    is the only thing left to restore. A zero divisor raises ZeroDivisionError, with the message
    "division by zero", as the JavaScript and TypeScript shims throw it (audit finding B-06).
    """
    if isinstance(a, str) or isinstance(b, str) or a is None or b is None:
        raise _setu_SetuError(
            "cannot take the remainder of " + _setu_show(a, True) + " and " + _setu_show(b, True)
        )
    if b == 0:
        raise ZeroDivisionError("division by zero")
    remainder = abs(a) % abs(b)
    return -remainder if a < 0 else remainder


def _setu_len(value):
    """The length of a string or a sequence, as the JavaScript target computes it.

    The JavaScript target's 'len' reads '.length', and a JavaScript string's '.length' counts
    UTF-16 code units: one for a character of the Basic Multilingual Plane, two for a character
    outside it (an emoji). Python's 'len' counts code points instead, so the two disagree on a
    grinning face. Encoding to UTF-16 and halving the byte count gives the JavaScript number.
    A value that has neither a 'len' method nor a 'length' attribute is a TypeError, as it is
    on the JavaScript target.
    """
    if isinstance(value, str):
        return _setu_b_len(value.encode("utf-16-le", "surrogatepass")) // 2
    if isinstance(value, (list, tuple)):
        return _setu_b_len(value)
    method = getattr(value, "len", None)
    if callable(method):
        return method()
    length = getattr(value, "length", None)
    if isinstance(length, int) and not isinstance(length, bool):
        return length
    raise TypeError("len of " + type(value).__name__)


def _setu_abs(value):
    """std.math 'abs' (STD-005): Python's builtin, reached through the shim so that a Setu
    declaration named 'abs' cannot shadow it, as it cannot shadow 'Math.abs' on JavaScript."""
    return _setu_b_abs(value)


def _setu_min(a, b):
    """std.math 'min': the lesser of two values (Math.min on the JavaScript target)."""
    return _setu_b_min(a, b)


def _setu_max(a, b):
    """std.math 'max': the greater of two values (Math.max on the JavaScript target)."""
    return _setu_b_max(a, b)


def _setu_floor(value):
    """std.math 'floor': math.floor, the greatest integer not above the value."""
    return _math.floor(value)


def _setu_ceil(value):
    """std.math 'ceil': math.ceil, the least integer not below the value."""
    return _math.ceil(value)


def _setu_round(value):
    """std.math 'round': Python's round, which rounds halfway to even.

    This is the known divergence of audit finding B-05: JavaScript's Math.round rounds halfway
    up, so round(2.5) is 2 here and 3 on the JavaScript target. The behaviour is Python's on
    purpose until the tie-breaking rule is specified for the language.
    """
    return _setu_b_round(value)


def _setu_sqrt(value):
    """std.math 'sqrt': math.sqrt (Math.sqrt on the JavaScript target)."""
    return _math.sqrt(value)


def _setu_ln(value):
    """std.math 'ln': the natural logarithm, math.log (Math.log on the JavaScript target)."""
    return _math.log(value)


def _setu_cos(value):
    """std.math 'cos': math.cos (Math.cos on the JavaScript target)."""
    return _math.cos(value)


def _setu_sin(value):
    """std.math 'sin': math.sin (Math.sin on the JavaScript target)."""
    return _math.sin(value)


class _setu_Runtime:
    """The namespace the emitted module reaches through: __setu.some, __setu.eq, ..."""


__setu = _setu_Runtime()
__setu.NONE = _setu_NONE
__setu.none = _setu_NONE
__setu.some = _setu_some
__setu.ok = _setu_ok
__setu.err = _setu_err
__setu.is_some = _setu_is_some
__setu.is_none = _setu_is_none
__setu.is_ok = _setu_is_ok
__setu.is_err = _setu_is_err
__setu.tag = _setu_tag
__setu.unwrap = _setu_unwrap
__setu.unwrap_or = _setu_unwrap_or
__setu.unwrap_or_else = _setu_unwrap_or_else
__setu.unwrap_err = _setu_unwrap_err
__setu.expect = _setu_expect
__setu.expect_err = _setu_expect_err
__setu.map = _setu_map
__setu.map_err = _setu_map_err
__setu.and_then = _setu_and_then
__setu.or_else = _setu_or_else
__setu.ok_or = _setu_ok_or
__setu.ok_or_else = _setu_ok_or_else
__setu.caught = _setu_caught
__setu.eq = _setu_eq
__setu.show = _setu_show
__setu.index = _setu_index
__setu.index_set = _setu_index_set
__setu.idiv = _setu_idiv
__setu.mod = _setu_mod
__setu.len = _setu_len
__setu.abs = _setu_abs
__setu.min = _setu_min
__setu.max = _setu_max
__setu.floor = _setu_floor
__setu.ceil = _setu_ceil
__setu.round = _setu_round
__setu.sqrt = _setu_sqrt
__setu.ln = _setu_ln
__setu.cos = _setu_cos
__setu.sin = _setu_sin
__setu.SetuError = _setu_SetuError
__setu.Struct = _setu_Struct
__setu.enum_type = _setu_enum_type


def print(value):
    """The provisional print: what Setu print writes until the stdlib is lowered."""
    _sys.stdout.write(_setu_show(value) + "\\n")
`.trim();

/** The runtime shim's source as a list of lines, without the trailing newline. */
export function runtimeLines(): readonly string[] {
  return PY_RUNTIME_SOURCE.split("\n");
}
