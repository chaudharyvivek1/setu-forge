/** Setu compiler — the Swift runtime shim (WP-091).
 *
 * The emitted Swift calls a handful of helpers the target does not have natively: the SetuValue
 * enum the whole program is written in, structural equality, the arithmetic and comparison
 * operators over that value, the bounds-checked index read and write, the field read and write,
 * the iteration of a sequence, the printable form of a value and the provisional `print`. This
 * module is those helpers, as one self-contained piece of Swift source that the emitter places
 * in the emitted file (option `runtime: "inline"`, the default), so the emitted program compiles
 * on its own with nothing else to install.
 *
 * Why a string and not Swift. The shim is *emitted text*, not compiler code: the compiler never
 * imports it, the emitted program does. Keeping it as a string keeps the emitted module a single
 * Swift file that `swiftc module.swift` accepts on its own — no package, no `Package.swift`, no
 * module to resolve. The shim imports nothing, not even Foundation.
 *
 * ## Names
 *
 * Every helper is a top-level function whose name starts with `setu`, and the value type is
 * `SetuValue`, so the only names the shim adds to the emitted file's scope are those. The
 * emitter renames any Setu name that is a Swift keyword, a name the standard library predeclares
 * or a name that starts with `setu` or `Setu` (one trailing underscore), so a Setu declaration can
 * never collide with a helper. `print` is not a helper name: a Setu `print(x)` call emits
 * `setuPrint(x)`.
 *
 * ## The value model
 *
 * Swift is statically typed and the Setu type checker has not fed the backend yet (the HIR's type
 * slots hold the annotations as written), so WP-091 gives every Setu value one Swift type,
 * `SetuValue` — an `indirect enum` with a case per shape: `none`, `some`, `ok`, `err`, `int`,
 * `double`, `bool`, `text`, `list`, `record` and `fn`. Every Setu binding is a
 * `SetuValue`, every Setu function is `func f(_ a: SetuValue) -> SetuValue`, and every operator
 * is a helper that switches on the cases of its operands. Typed emission — a Swift `Int` per Setu
 * `int`, a Swift `struct` per Setu struct that travels as itself — is the package that maps Setu
 * types, and it replaces this erasure rather than adding to it.
 *
 * The consequence a reader should know: a Setu `struct` value is a `.record` (a struct declaration
 * is emitted as a Swift `struct` whose fields are `SetuValue`, and its `fromSetu` builds the
 * record), a Setu list is a Swift array inside `.list` and is therefore copied on write, so an
 * index or field assignment must write the value back (`x = setuIndexSet(x, i, v)`), which is the
 * form the emitter emits.
 *
 * ## The API
 *
 *   -- the value type --
 *   SetuValue                    none | some | ok | err | int | double | bool | text | list |
 *                                record | fn
 *
 *   -- Option and Result, construction and test --
 *   .none is the empty Option; .some(v) / .ok(v) / .err(v) are the constructors (the emitter
 *   writes the cases directly)
 *   setIsSome / setIsNone / setIsOk / setIsErr
 *
 *   -- extraction (a present value, or a trap naming the tag) --
 *   setuUnwrap(v) / setuUnwrapOr(v, fallback) / setuUnwrapOrElse(v, thunk) / setuUnwrapErr(v) /
 *   setuExpect(v, message)
 *
 *   -- operators --
 *   setuAdd / setuSub / setuMul / setuDiv / setuMod(left, right)
 *   setuNeg(v) / setuPos(v) / setuNot(v) / setuTruthy(v)
 *   setuLt / setuLe / setuGt / setuGe(left, right)
 *   setuEq(left, right)          structural equality (what Setu `==` lowers to)
 *
 *   -- sequences and records --
 *   setuIndex(target, i)         bounds-checked read of a string, list or record
 *   setuIndexSet(target, i, value) bounds-checked write, returned as the new value
 *   setuIter(value)              the items a `for` loop visits
 *   setuField(value, name) / setuFieldSet(value, name, field)
 *
 *   -- calls --
 *   setuCall(callee, args)       a call of a value that holds a closure
 *   setuArg(args, index)         the i-th argument of a call, or the empty Option
 *
 *   -- output and the unsupported paths --
 *   setuShow(value)              the printable form of a value (what `print` writes)
 *   setuPrint(values...)         a provisional stand-in for the stdlib print; it returns the
 *                                empty Option so a `print` call is also a value
 *   setuUnsupported(name, args)  a call the emitter could not map
 *   setuMethodCall(recv, name, args)  a method the emitter could not map
 *   setuNoMatch()                a match whose arms did not cover the subject
 *   setuFail(message)            the trap every helper reports through
 *
 * ## Errors
 *
 * An accessor on an absent value and every type mismatch stop the program with a message
 * prefixed `setu: `, through `setuFail`, which calls `fatalError`. Swift's own `throws` is the
 * plan's mapping for Setu exceptions (BACK-009), and it belongs to the package that lowers Setu
 * `Result` to a Swift `Result`; this shim reports through the trap instead, so no emitted
 * function has to be `throws` yet.
 *
 * Plan: BACK-009 (Swift 5.10 backend), WP-091.
 */

/** The prefix every helper of the runtime shim starts with. Emitted Setu names never start with
 *  it: the emitter renames such a name with a trailing underscore. */
export const RUNTIME_PREFIX = "setu";

/** The name of the value type the shim defines and every emitted Setu value has. */
export const SETU_VALUE_TYPE = "SetuValue";

/** The Swift spelling of the empty Option: the `none` case of `SetuValue`. */
export const SETU_NONE = ".none";

/** The name of the type that holds the module initialiser (`@main enum SetuMain`). */
export const SETU_MAIN_TYPE = "SetuMain";

/** The runtime shim, as Swift source. Emitted verbatim (one line per array entry) when the
 *  emitter runs with `runtime: "inline"`. The text is a raw template literal, so every
 *  backslash in the Swift below is the backslash that reaches the emitted file. */
export const SWIFT_RUNTIME_SOURCE: string = String.raw`// ---- Setu runtime shim (src/backend/swift/runtime.ts) ----

// SetuValue is the Swift form of every Setu value: an Option and a Result are cases of it, a
// list is the 'list' case, a struct value and a record are the 'record' case, and a closure is
// the 'fn' case.
indirect enum SetuValue {
    case none
    case some(SetuValue)
    case ok(SetuValue)
    case err(SetuValue)
    case int(Int)
    case double(Double)
    case bool(Bool)
    case text(String)
    case list([SetuValue])
    case record([String: SetuValue])
    case fn(([SetuValue]) -> SetuValue)
}

// setuFail is the one failure path every helper reports through: a Setu error is a value, and a
// value this shim cannot read stops the program naming what went wrong.
func setuFail<T>(_ message: String) -> T {
    fatalError("setu: " + message)
}

// setuArg is the index-th argument of a call, or the empty Option when the caller passed fewer.
func setuArg(_ args: [SetuValue], _ index: Int) -> SetuValue {
    return index >= 0 && index < args.count ? args[index] : SetuValue.none
}

// setuTruthy is the truth of a value in a condition: a condition in Setu is any value.
func setuTruthy(_ value: SetuValue) -> Bool {
    switch value {
    case .bool(let flag):
        return flag
    case .none:
        return false
    case .int(let number):
        return number != 0
    case .double(let number):
        return number != 0
    case .text(let text):
        return !text.isEmpty
    case .list(let items):
        return !items.isEmpty
    case .record(let fields):
        return !fields.isEmpty
    case .some, .ok, .err, .fn:
        return true
    }
}

// ---- output ----------------------------------------------------------------------------------

func setuShow(_ value: SetuValue) -> String {
    return setuShowDepth(value, 0)
}

func setuShowDouble(_ number: Double) -> String {
    if number.isFinite && number == number.rounded() && abs(number) < 1000000000000000 {
        return String(Int(number))
    }
    return String(number)
}

func setuQuote(_ text: String) -> String {
    var out = "\""
    for scalar in text.unicodeScalars {
        switch scalar.value {
        case 0x5C:
            out += "\\\\"
        case 0x22:
            out += "\\\""
        case 0x0A:
            out += "\\n"
        case 0x0D:
            out += "\\r"
        case 0x09:
            out += "\\t"
        case 0x00..<0x20, 0x7F:
            out += "\\u{" + String(scalar.value, radix: 16) + "}"
        default:
            out.unicodeScalars.append(scalar)
        }
    }
    return out + "\""
}

func setuShowDepth(_ value: SetuValue, _ depth: Int) -> String {
    if depth > 8 {
        return "..."
    }
    switch value {
    case .none:
        return "None"
    case .some(let inner):
        return "Some(" + setuShowDepth(inner, depth + 1) + ")"
    case .ok(let inner):
        return "Ok(" + setuShowDepth(inner, depth + 1) + ")"
    case .err(let inner):
        return "Err(" + setuShowDepth(inner, depth + 1) + ")"
    case .int(let number):
        return String(number)
    case .double(let number):
        return setuShowDouble(number)
    case .bool(let flag):
        return flag ? "true" : "false"
    case .text(let text):
        return depth > 0 ? setuQuote(text) : text
    case .list(let items):
        return "[" + items.map { setuShowDepth($0, depth + 1) }.joined(separator: ", ") + "]"
    case .record(let fields):
        let keys = fields.keys.sorted()
        let parts = keys.map { $0 + ": " + setuShowDepth(fields[$0] ?? SetuValue.none, depth + 1) }
        return "{ " + parts.joined(separator: ", ") + " }"
    case .fn:
        return "<fn>"
    }
}

// setuPrint writes the printable form of each argument, one space between them, and returns the
// empty Option so that a print call is also a value.
@discardableResult
func setuPrint(_ values: SetuValue...) -> SetuValue {
    print(values.map { setuShow($0) }.joined(separator: " "))
    return SetuValue.none
}

// ---- equality --------------------------------------------------------------------------------

func setuEq(_ left: SetuValue, _ right: SetuValue) -> Bool {
    switch (left, right) {
    case (.none, .none):
        return true
    case (.some(let a), .some(let b)):
        return setuEq(a, b)
    case (.ok(let a), .ok(let b)):
        return setuEq(a, b)
    case (.err(let a), .err(let b)):
        return setuEq(a, b)
    case (.int(let a), .int(let b)):
        return a == b
    case (.int(let a), .double(let b)):
        return Double(a) == b
    case (.double(let a), .int(let b)):
        return a == Double(b)
    case (.double(let a), .double(let b)):
        return a == b
    case (.bool(let a), .bool(let b)):
        return a == b
    case (.text(let a), .text(let b)):
        return a == b
    case (.list(let a), .list(let b)):
        if a.count != b.count {
            return false
        }
        for index in 0..<a.count where !setuEq(a[index], b[index]) {
            return false
        }
        return true
    case (.record(let a), .record(let b)):
        if a.count != b.count {
            return false
        }
        for (key, value) in a {
            guard let other = b[key] else {
                return false
            }
            if !setuEq(value, other) {
                return false
            }
        }
        return true
    default:
        return false
    }
}

// ---- arithmetic ------------------------------------------------------------------------------

func setuAdd(_ left: SetuValue, _ right: SetuValue) -> SetuValue {
    switch (left, right) {
    case (.int(let a), .int(let b)):
        return .int(a + b)
    case (.int(let a), .double(let b)):
        return .double(Double(a) + b)
    case (.double(let a), .int(let b)):
        return .double(a + Double(b))
    case (.double(let a), .double(let b)):
        return .double(a + b)
    case (.text(let a), .text(let b)):
        return .text(a + b)
    case (.list(let a), .list(let b)):
        return .list(a + b)
    default:
        return setuFail("cannot add " + setuShow(left) + " and " + setuShow(right))
    }
}

func setuSub(_ left: SetuValue, _ right: SetuValue) -> SetuValue {
    switch (left, right) {
    case (.int(let a), .int(let b)):
        return .int(a - b)
    case (.int(let a), .double(let b)):
        return .double(Double(a) - b)
    case (.double(let a), .int(let b)):
        return .double(a - Double(b))
    case (.double(let a), .double(let b)):
        return .double(a - b)
    default:
        return setuFail("cannot subtract " + setuShow(right) + " from " + setuShow(left))
    }
}

func setuMul(_ left: SetuValue, _ right: SetuValue) -> SetuValue {
    switch (left, right) {
    case (.int(let a), .int(let b)):
        return .int(a * b)
    case (.int(let a), .double(let b)):
        return .double(Double(a) * b)
    case (.double(let a), .int(let b)):
        return .double(a * Double(b))
    case (.double(let a), .double(let b)):
        return .double(a * b)
    default:
        return setuFail("cannot multiply " + setuShow(left) + " and " + setuShow(right))
    }
}

func setuDiv(_ left: SetuValue, _ right: SetuValue) -> SetuValue {
    switch (left, right) {
    case (.int(let a), .int(let b)):
        if b == 0 {
            return setuFail("division by zero")
        }
        return .int(a / b)
    case (.int(let a), .double(let b)):
        return .double(Double(a) / b)
    case (.double(let a), .int(let b)):
        return .double(a / Double(b))
    case (.double(let a), .double(let b)):
        return .double(a / b)
    default:
        return setuFail("cannot divide " + setuShow(left) + " by " + setuShow(right))
    }
}

func setuMod(_ left: SetuValue, _ right: SetuValue) -> SetuValue {
    switch (left, right) {
    case (.int(let a), .int(let b)):
        if b == 0 {
            return setuFail("division by zero")
        }
        return .int(a % b)
    case (.int(let a), .double(let b)):
        return .double(Double(a).truncatingRemainder(dividingBy: b))
    case (.double(let a), .int(let b)):
        return .double(a.truncatingRemainder(dividingBy: Double(b)))
    case (.double(let a), .double(let b)):
        return .double(a.truncatingRemainder(dividingBy: b))
    default:
        return setuFail("cannot take the remainder of " + setuShow(left) + " and " + setuShow(right))
    }
}

func setuNeg(_ value: SetuValue) -> SetuValue {
    switch value {
    case .int(let number):
        return .int(-number)
    case .double(let number):
        return .double(-number)
    default:
        return setuFail("cannot negate " + setuShow(value))
    }
}

func setuPos(_ value: SetuValue) -> SetuValue {
    switch value {
    case .int, .double:
        return value
    default:
        return setuFail("cannot take the sign of " + setuShow(value))
    }
}

func setuNot(_ value: SetuValue) -> SetuValue {
    switch value {
    case .bool(let flag):
        return .bool(!flag)
    default:
        return setuFail("cannot negate " + setuShow(value))
    }
}

// ---- comparison ------------------------------------------------------------------------------

// setuOrder is the three-way comparison of two values: -1 when the left one is smaller, 0 when
// they are equal and 1 when it is larger. The four relational helpers are read off it.
func setuOrder(_ left: SetuValue, _ right: SetuValue, _ op: String) -> Int {
    switch (left, right) {
    case (.int(let a), .int(let b)):
        return a < b ? -1 : (a > b ? 1 : 0)
    case (.int(let a), .double(let b)):
        return setuOrderDouble(Double(a), b)
    case (.double(let a), .int(let b)):
        return setuOrderDouble(a, Double(b))
    case (.double(let a), .double(let b)):
        return setuOrderDouble(a, b)
    case (.text(let a), .text(let b)):
        if a < b {
            return -1
        }
        return a > b ? 1 : 0
    case (.bool(let a), .bool(let b)):
        if a == b {
            return 0
        }
        return a ? 1 : -1
    default:
        return setuFail(op + ": cannot compare " + setuShow(left) + " and " + setuShow(right))
    }
}

func setuOrderDouble(_ a: Double, _ b: Double) -> Int {
    return a < b ? -1 : (a > b ? 1 : 0)
}

func setuLt(_ left: SetuValue, _ right: SetuValue) -> Bool {
    return setuOrder(left, right, "<") < 0
}

func setuLe(_ left: SetuValue, _ right: SetuValue) -> Bool {
    return setuOrder(left, right, "<=") <= 0
}

func setuGt(_ left: SetuValue, _ right: SetuValue) -> Bool {
    return setuOrder(left, right, ">") > 0
}

func setuGe(_ left: SetuValue, _ right: SetuValue) -> Bool {
    return setuOrder(left, right, ">=") >= 0
}

// ---- sequences and records -------------------------------------------------------------------

func setuIter(_ value: SetuValue) -> [SetuValue] {
    switch value {
    case .text(let text):
        return text.map { SetuValue.text(String($0)) }
    case .list(let items):
        return items
    default:
        return setuFail("a for loop over " + setuShow(value))
    }
}

func setuIndex(_ target: SetuValue, _ index: SetuValue) -> SetuValue {
    switch (target, index) {
    case (.text(let text), .int(let position)):
        let characters = Array(text)
        if position < 0 || position >= characters.count {
            return setuFail("index " + String(position) + " out of bounds for length " + String(characters.count))
        }
        return .text(String(characters[position]))
    case (.list(let items), .int(let position)):
        if position < 0 || position >= items.count {
            return setuFail("index " + String(position) + " out of bounds for length " + String(items.count))
        }
        return items[position]
    case (.record(let fields), .text(let key)):
        guard let field = fields[key] else {
            return setuFail("key '" + key + "' is not in the record")
        }
        return field
    default:
        return setuFail("cannot index " + setuShow(target) + " with " + setuShow(index))
    }
}

func setuIndexSet(_ target: SetuValue, _ index: SetuValue, _ value: SetuValue) -> SetuValue {
    switch (target, index) {
    case (.list(var items), .int(let position)):
        if position < 0 || position >= items.count {
            return setuFail("index " + String(position) + " out of bounds for length " + String(items.count))
        }
        items[position] = value
        return .list(items)
    case (.record(var fields), .text(let key)):
        fields[key] = value
        return .record(fields)
    default:
        return setuFail("cannot assign to an index of " + setuShow(target))
    }
}

func setuField(_ value: SetuValue, _ name: String) -> SetuValue {
    guard case .record(let fields) = value else {
        return setuFail("field '" + name + "' of " + setuShow(value))
    }
    guard let field = fields[name] else {
        return setuFail("field '" + name + "' is not in the record")
    }
    return field
}

func setuFieldSet(_ value: SetuValue, _ name: String, _ field: SetuValue) -> SetuValue {
    guard case .record(var fields) = value else {
        return setuFail("field '" + name + "' of " + setuShow(value))
    }
    fields[name] = field
    return .record(fields)
}

// ---- Option and Result -----------------------------------------------------------------------

func setuUnwrap(_ value: SetuValue) -> SetuValue {
    switch value {
    case .some(let inner), .ok(let inner):
        return inner
    case .none:
        return setuFail("unwrap on None")
    case .err(let error):
        return setuFail("unwrap on Err(" + setuShow(error) + ")")
    default:
        return setuFail("unwrap on " + setuShow(value))
    }
}

func setuUnwrapOr(_ value: SetuValue, _ fallback: SetuValue) -> SetuValue {
    switch value {
    case .some(let inner), .ok(let inner):
        return inner
    default:
        return fallback
    }
}

func setuUnwrapOrElse(_ value: SetuValue, _ thunk: SetuValue) -> SetuValue {
    switch value {
    case .some(let inner), .ok(let inner):
        return inner
    default:
        return setuCall(thunk, [])
    }
}

func setuUnwrapErr(_ value: SetuValue) -> SetuValue {
    switch value {
    case .err(let error):
        return error
    case .ok:
        return setuFail("unwrapErr on Ok(...)")
    default:
        return setuFail("unwrapErr on " + setuShow(value))
    }
}

func setuExpect(_ value: SetuValue, _ message: SetuValue) -> SetuValue {
    switch value {
    case .some(let inner), .ok(let inner):
        return inner
    default:
        return setuFail("expect: " + setuShow(message))
    }
}

func setuIsSome(_ value: SetuValue) -> SetuValue {
    if case .some = value {
        return .bool(true)
    }
    return .bool(false)
}

func setuIsNone(_ value: SetuValue) -> SetuValue {
    if case .none = value {
        return .bool(true)
    }
    return .bool(false)
}

func setuIsOk(_ value: SetuValue) -> SetuValue {
    if case .ok = value {
        return .bool(true)
    }
    return .bool(false)
}

func setuIsErr(_ value: SetuValue) -> SetuValue {
    if case .err = value {
        return .bool(true)
    }
    return .bool(false)
}

// ---- calls and the unsupported paths ---------------------------------------------------------

func setuCall(_ callee: SetuValue, _ args: [SetuValue]) -> SetuValue {
    guard case .fn(let target) = callee else {
        return setuFail("cannot call " + setuShow(callee))
    }
    return target(args)
}

func setuUnsupported(_ name: String, _ args: [SetuValue]) -> SetuValue {
    return setuFail("the Swift backend does not map a call to '" + name + "'")
}

func setuMethodCall(_ receiver: SetuValue, _ name: String, _ args: [SetuValue]) -> SetuValue {
    return setuFail("the Swift backend does not map the method '" + name + "' on " + setuShow(receiver))
}

func setuNoMatch() -> SetuValue {
    return setuFail("no match arm matched")
}`;

/** The runtime shim's source as a list of lines, without a trailing newline. */
export function runtimeLines(): readonly string[] {
  return SWIFT_RUNTIME_SOURCE.split("\n");
}
