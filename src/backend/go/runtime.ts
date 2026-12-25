/** Setu compiler — the Go runtime shim (WP-052).
 *
 * The emitted Go calls a handful of helpers the target does not have natively: the Option and
 * Result constructors and their accessors, structural equality, the arithmetic and comparison
 * operators over erased values, the bounds-checked index read and write, the iteration of a
 * sequence, the printable form of a value and the provisional `print`. This module is those
 * helpers, as one self-contained piece of Go source that the emitter places in the emitted file
 * (option `runtime: "inline"`, the default), so the emitted program runs on its own with
 * nothing else to install.
 *
 * Why a string and not Go. The shim is *emitted text*, not compiler code: the compiler never
 * imports it, the emitted program does. Keeping it as a string keeps the emitted module a single
 * `package main` file that `go run` accepts on its own — no second directory, no `go.mod`, no
 * import path to resolve.
 *
 * ## Names
 *
 * Every helper is a package-level function whose name starts with `setu`, so the only names the
 * shim adds to the emitted program's package scope are `setuTag`, `setuNoneValue` and the
 * `setu*` helpers. The emitter renames any Setu name that starts with `setu` (and any Go
 * keyword, predeclared name or `main`) with one trailing underscore, so a Setu declaration can
 * never collide with a helper. `print` is not a helper name: a Setu `print(x)` call emits
 * `setuPrint(x)`.
 *
 * ## The value model
 *
 * Go is statically typed and the Setu type checker has not fed the backend yet, so WP-052 erases
 * every Setu value to Go's `any` and every operator to a helper that dispatches on the dynamic
 * type of its operands. That is the same value model the Python and JavaScript shims use (a tag
 * plus a field), stated in Go's terms: an Option or a Result is a `setuTag` holding a tag
 * (`none`, `some`, `ok`, `err`) and the value or error it carries. Typed emission — a Go struct
 * per Setu struct, a Go `int` per Setu `int` — arrives with the package that maps Setu types.
 *
 * The consequence a reader should know: arithmetic keeps the Go type of the operands it is
 * given (`1 + 2` is `int` 3, `1.0 + 2` is `float64` 3), `/` on two ints is Go's integer
 * division, and a Setu `int` that reaches a helper as a `float64` compares and prints by value
 * (`5.0` prints as `5`).
 *
 * ## The API
 *
 *   -- Option and Result, construction and test --
 *   setuNoneValue                 the empty Option, one package-level value
 *   setuSome(v) / setuOk(v) / setuErr(e)
 *   setuIsSome/setuIsNone/setuIsOk/setuIsErr(v)
 *
 *   -- extraction (a present value, or a panic naming the tag) --
 *   setuUnwrap(v) / setuUnwrapOr(v, fallback) / setuUnwrapOrElse(v, thunk) / setuUnwrapErr(v) /
 *   setuExpect(v, message)
 *
 *   -- error returns (WP-053; the emitter's `errors: "go"` mode) --
 *   setuError                     the Go error a Setu Err payload becomes; its Error() is the
 *                                 Setu printable form of the payload
 *   setuErrorOf(v)                the Err payload of a Result value as a Go error
 *   setuToResult(v)               a Setu Result value as Go's (T, error) pair
 *   setuMust(v, err)              the checked call where the error cannot be returned: panics
 *                                 with the error's message
 *
 *   -- operators --
 *   setuAdd/setuSub/setuMul/setuDiv/setuMod(left, right)
 *   setuNeg(v) / setuPos(v) / setuNot(v) / setuTruthy(v)
 *   setuLt/setuLe/setuGt/setuGe(left, right)
 *   setuEq(left, right)           structural equality (what Setu `==` lowers to)
 *
 *   -- sequences and records --
 *   setuIndex(target, i)          bounds-checked read of a string, list or record
 *   setuIndexSet(target, i, value) bounds-checked write
 *   setuIter(value)               the items a `for` loop visits
 *   setuField(value, name) / setuFieldSet(value, name, field)
 *
 *   -- output and the unsupported paths --
 *   setuShow(value)               the printable form of a value (what `print` writes)
 *   setuPrint(values...)          a provisional stand-in for the stdlib print
 *   setuUnsupported(name, args...)  a call the emitter could not map
 *   setuMethodCall(recv, name, args...)  a method the emitter could not map
 *   setuFail(message)             the panic every helper reports through
 *
 * ## Errors
 *
 * An accessor on an absent value and every type mismatch panic with a message prefixed
 * `setu: `. Go's `error` returns are the plan's mapping for Setu exceptions (BACK-005): a
 * function that returns `Result[T, E]` is lowered to Go's `(T, error)` when the emitter runs in
 * its `errors: "go"` mode (WP-053), and the four helpers above are what that lowering calls —
 * `setuErrorOf` builds the Go error from a Setu `Err` payload, `setuToResult` converts a Setu
 * Result value into the pair, and `setuMust` is the checked call in a position that cannot
 * return the error. A failing helper still panics, which is the honest form of the same thing,
 * and the panic message names what went wrong; `setuMust` reports the error it was handed the
 * same way.
 *
 * ## Concurrency (WP-054)
 *
 * The goroutine and channel mapping (`src/backend/go/concurrency.ts`) needs two helpers the
 * target does not spell the same way as the plan does: `setuAwait(handle)`, the receive from the
 * task channel a spawn or an async fn returned, and `setuSend(target, value)`, a send in
 * expression position, where Go has no send expression. They live in `GO_CONCURRENCY_SOURCE`, a
 * separate piece of source the emitter splices in only when the module uses a concurrency
 * construct (`runtimeLines({ concurrency: true })`), so a module without one emits the text it
 * emitted before this work package. Neither helper imports a package the shim does not already
 * import, and both report through `setuFail`.
 *
 *   setuChanOf(value, where)   the value as a Go channel, or a panic naming the operation
 *   setuSend(target, value)    `ch <- value` in expression position; returns none
 *   setuAwait(handle)          `<-ch`: the task's value, or a panic when the channel is closed
 *
 * Plan: BACK-005 (Go backend), PASS-035 (runtime shim selector), WP-052, WP-053, WP-054.
 */

/** The prefix every helper of the runtime shim starts with. Emitted Setu names never start with
 *  it: the emitter renames such a name with a trailing underscore. */
export const RUNTIME_PREFIX = "setu";

/** The name of the Option/Result tag type the shim defines. */
export const RUNTIME_TAG_TYPE = "setuTag";

/** The value a bare `None` names. */
export const RUNTIME_NONE = "setuNoneValue";

/** The standard library imports the shim needs. The emitter writes them into the import block of
 *  the emitted file when the runtime is inline; a Go file that imports a package it does not use
 *  does not compile, and the shim uses every one of these. */
export const RUNTIME_IMPORTS: readonly string[] = ["fmt", "reflect", "sort", "strconv", "strings"];

/** The runtime shim, as Go source. Emitted verbatim (one line per array entry) after the import
 *  block of the emitted file when the emitter runs with `runtime: "inline"`. */
export const GO_RUNTIME_SOURCE: string = `// ---- Setu runtime shim (src/backend/go/runtime.ts) ----

// setuTag is the Go form of an Option or a Result: a tag and the value it carries.
type setuTag struct {
	tag   string
	value any
}

// setuNoneValue is the empty Option, the one value every Setu None names.
var setuNoneValue = setuTag{tag: "none"}

func setuSome(value any) any { return setuTag{tag: "some", value: value} }
func setuOk(value any) any { return setuTag{tag: "ok", value: value} }
func setuErr(errValue any) any { return setuTag{tag: "err", value: errValue} }

func setuIsSome(value any) bool { tag, ok := value.(setuTag); return ok && tag.tag == "some" }
func setuIsNone(value any) bool { tag, ok := value.(setuTag); return ok && tag.tag == "none" }
func setuIsOk(value any) bool { tag, ok := value.(setuTag); return ok && tag.tag == "ok" }
func setuIsErr(value any) bool { tag, ok := value.(setuTag); return ok && tag.tag == "err" }

// ---- error returns (WP-053) ----

// setuError is the Go error a Setu Err payload becomes at a function boundary the emitter
// lowered to Go's (T, error). It keeps the payload, so the error a Setu program built is the
// error its caller can print or read back.
type setuError struct {
	value any
}

// Error is Go's error interface: the Setu printable form of the payload.
func (e setuError) Error() string { return setuShow(e.value) }

// setuErrorOf converts the payload of a Setu Err into a Go error. A payload that already is a
// Go error is passed through unchanged.
func setuErrorOf(value any) error {
	if err, ok := value.(error); ok {
		return err
	}
	return setuError{value: value}
}

// setuToResult converts a Setu Result value into Go's (T, error) pair: an Err tag becomes the
// zero value and the error, an Ok tag its value and nil, and any other value a success. It is
// what a Result-returning function returns when the returned expression is not a literal Ok or
// Err, so a Result that travelled through an if-expression or a local binding still lands in the
// pair the caller checks.
func setuToResult(value any) (any, error) {
	if tag, ok := value.(setuTag); ok {
		switch tag.tag {
		case "err":
			return nil, setuErrorOf(tag.value)
		case "ok":
			return tag.value, nil
		}
	}
	return value, nil
}

// setuMust is the checked call of a Result-returning function in a position where the error
// cannot be returned: it takes the pair as its two arguments and panics with the error's message
// when the call failed. Go passes a multi-valued call as the arguments of a call whose
// parameters have that shape, so the emitter writes setuMust(f(x)) around the call.
func setuMust(value any, err error) any {
	if err != nil {
		setuFail(err.Error())
	}
	return value
}

// setuPresent reports whether a tag carries a value: Some or Ok.
func setuPresent(value any) bool {
	tag, ok := value.(setuTag)
	return ok && (tag.tag == "ok" || tag.tag == "some")
}

// setuTagName is the tag of a tag value, or the shown value when it is not one.
func setuTagName(value any) string {
	if tag, ok := value.(setuTag); ok {
		return tag.tag
	}
	return setuShow(value)
}

// setuFail is the panic every helper reports through.
func setuFail(message string) {
	panic("setu: " + message)
}

func setuUnwrap(value any) any {
	if setuPresent(value) {
		return value.(setuTag).value
	}
	setuFail("unwrap of " + setuTagName(value))
	return nil
}

func setuUnwrapOr(value any, fallback any) any {
	if setuPresent(value) {
		return value.(setuTag).value
	}
	return fallback
}

// setuUnwrapOrElse is the fallback of unwrapOr with a thunk: the thunk runs only when the value
// is absent, and it is a Setu lambda the emitter gave the Go type func() any.
func setuUnwrapOrElse(value any, fallback any) any {
	if setuPresent(value) {
		return value.(setuTag).value
	}
	if thunk, ok := fallback.(func() any); ok {
		return thunk()
	}
	setuFail("unwrapOrElse of " + setuTagName(value) + " with a fallback that is not a function")
	return nil
}

func setuUnwrapErr(value any) any {
	if tag, ok := value.(setuTag); ok && tag.tag == "err" {
		return tag.value
	}
	setuFail("unwrapErr of " + setuTagName(value))
	return nil
}

func setuExpect(value any, message any) any {
	if setuPresent(value) {
		return value.(setuTag).value
	}
	setuFail(setuShow(message))
	return nil
}

// setuNumber reads a value as a float64, for the operators that mix int and float.
func setuNumber(value any) (float64, bool) {
	switch x := value.(type) {
	case int:
		return float64(x), true
	case float64:
		return x, true
	}
	return 0, false
}

func setuIntArith(op string, left int, right int) any {
	switch op {
	case "+":
		return left + right
	case "-":
		return left - right
	case "*":
		return left * right
	case "/":
		if right == 0 {
			setuFail("division by zero")
			return nil
		}
		return left / right
	case "%":
		if right == 0 {
			setuFail("division by zero")
			return nil
		}
		return left % right
	}
	return setuBadOperator(op)
}

func setuFloatArith(op string, left float64, right float64) any {
	switch op {
	case "+":
		return left + right
	case "-":
		return left - right
	case "*":
		return left * right
	case "/":
		if right == 0 {
			setuFail("division by zero")
			return nil
		}
		return left / right
	}
	return setuBadOperator(op)
}

func setuArith(op string, left any, right any) any {
	if text, ok := left.(string); ok {
		if op == "+" {
			if other, ok := right.(string); ok {
				return text + other
			}
		}
		return setuBadOperands(op, left, right)
	}
	if x, ok := left.(int); ok {
		if y, ok := right.(int); ok {
			return setuIntArith(op, x, y)
		}
	}
	x, xok := setuNumber(left)
	y, yok := setuNumber(right)
	if xok && yok {
		return setuFloatArith(op, x, y)
	}
	return setuBadOperands(op, left, right)
}

func setuAdd(left any, right any) any { return setuArith("+", left, right) }
func setuSub(left any, right any) any { return setuArith("-", left, right) }
func setuMul(left any, right any) any { return setuArith("*", left, right) }
func setuDiv(left any, right any) any { return setuArith("/", left, right) }
func setuMod(left any, right any) any { return setuArith("%", left, right) }

func setuNeg(value any) any {
	switch x := value.(type) {
	case int:
		return -x
	case float64:
		return -x
	}
	setuFail("unary '-' is not defined for " + setuShow(value))
	return nil
}

func setuPos(value any) any {
	switch x := value.(type) {
	case int:
		return x
	case float64:
		return x
	}
	setuFail("unary '+' is not defined for " + setuShow(value))
	return nil
}

func setuTruthy(value any) bool {
	if flag, ok := value.(bool); ok {
		return flag
	}
	return value != nil
}

func setuNot(value any) bool {
	return !setuTruthy(value)
}

func setuCompare(left any, right any) int {
	if x, ok := left.(int); ok {
		if y, ok := right.(int); ok {
			switch {
			case x < y:
				return -1
			case x > y:
				return 1
			}
			return 0
		}
	}
	if x, ok := left.(string); ok {
		if y, ok := right.(string); ok {
			switch {
			case x < y:
				return -1
			case x > y:
				return 1
			}
			return 0
		}
	}
	x, xok := setuNumber(left)
	y, yok := setuNumber(right)
	if xok && yok {
		switch {
		case x < y:
			return -1
		case x > y:
			return 1
		}
		return 0
	}
	setuFail("values " + setuShow(left) + " and " + setuShow(right) + " cannot be compared")
	return 0
}

func setuLt(left any, right any) bool { return setuCompare(left, right) < 0 }
func setuLe(left any, right any) bool { return setuCompare(left, right) <= 0 }
func setuGt(left any, right any) bool { return setuCompare(left, right) > 0 }
func setuGe(left any, right any) bool { return setuCompare(left, right) >= 0 }

// setuEq is Setu equality: structural, and strict about the kind of the two values.
func setuEq(left any, right any) bool {
	if left == nil || right == nil {
		return left == nil && right == nil
	}
	if x, ok := left.(int); ok {
		switch y := right.(type) {
		case int:
			return x == y
		case float64:
			return float64(x) == y
		}
		return false
	}
	if x, ok := left.(float64); ok {
		y, ok := setuNumber(right)
		return ok && x == y
	}
	if x, ok := left.(string); ok {
		y, ok := right.(string)
		return ok && x == y
	}
	if x, ok := left.(bool); ok {
		y, ok := right.(bool)
		return ok && x == y
	}
	return reflect.DeepEqual(left, right)
}

func setuShow(value any) string {
	return setuShowDepth(value, 0)
}

func setuShowDepth(value any, depth int) string {
	if depth > 8 {
		return "..."
	}
	switch x := value.(type) {
	case nil:
		return "null"
	case bool:
		if x {
			return "true"
		}
		return "false"
	case int:
		return strconv.Itoa(x)
	case float64:
		return strconv.FormatFloat(x, 'g', -1, 64)
	case string:
		if depth > 0 {
			return strconv.Quote(x)
		}
		return x
	case setuTag:
		switch x.tag {
		case "none":
			return "None"
		case "some":
			return "Some(" + setuShowDepth(x.value, depth+1) + ")"
		case "ok":
			return "Ok(" + setuShowDepth(x.value, depth+1) + ")"
		case "err":
			return "Err(" + setuShowDepth(x.value, depth+1) + ")"
		}
	case []any:
		parts := make([]string, 0, len(x))
		for _, item := range x {
			parts = append(parts, setuShowDepth(item, depth+1))
		}
		return "[" + strings.Join(parts, ", ") + "]"
	case map[string]any:
		keys := make([]string, 0, len(x))
		for key := range x {
			keys = append(keys, key)
		}
		sort.Strings(keys)
		parts := make([]string, 0, len(keys))
		for _, key := range keys {
			parts = append(parts, key+": "+setuShowDepth(x[key], depth+1))
		}
		return "{ " + strings.Join(parts, ", ") + " }"
	}
	return fmt.Sprint(value)
}

func setuPrint(values ...any) {
	parts := make([]string, 0, len(values))
	for _, value := range values {
		parts = append(parts, setuShow(value))
	}
	fmt.Println(strings.Join(parts, " "))
}

func setuBoundsError(index int, length int) any {
	setuFail("index " + strconv.Itoa(index) + " out of bounds for length " + strconv.Itoa(length))
	return nil
}

func setuIndex(target any, index any) any {
	position, isInt := index.(int)
	switch x := target.(type) {
	case string:
		if !isInt {
			setuFail("index of a string must be an int")
			return nil
		}
		runes := []rune(x)
		if position < 0 || position >= len(runes) {
			return setuBoundsError(position, len(runes))
		}
		return string(runes[position])
	case []any:
		if !isInt {
			setuFail("index of a list must be an int")
			return nil
		}
		if position < 0 || position >= len(x) {
			return setuBoundsError(position, len(x))
		}
		return x[position]
	case map[string]any:
		key, isKey := index.(string)
		if !isKey {
			setuFail("index of a record must be a string")
			return nil
		}
		value, found := x[key]
		if !found {
			setuFail("key " + strconv.Quote(key) + " is not in the record")
			return nil
		}
		return value
	}
	setuFail("index of " + setuShow(target))
	return nil
}

func setuIndexSet(target any, index any, value any) any {
	position, isInt := index.(int)
	switch x := target.(type) {
	case []any:
		if !isInt {
			setuFail("index of a list must be an int")
			return nil
		}
		if position < 0 || position >= len(x) {
			return setuBoundsError(position, len(x))
		}
		x[position] = value
		return value
	case map[string]any:
		key, isKey := index.(string)
		if !isKey {
			setuFail("index of a record must be a string")
			return nil
		}
		x[key] = value
		return value
	}
	setuFail("index assignment to " + setuShow(target))
	return nil
}

func setuIter(value any) []any {
	switch x := value.(type) {
	case string:
		runes := []rune(x)
		items := make([]any, 0, len(runes))
		for _, item := range runes {
			items = append(items, string(item))
		}
		return items
	case []any:
		return x
	}
	setuFail("a for loop over " + setuShow(value))
	return nil
}

func setuField(value any, name string) any {
	record, ok := value.(map[string]any)
	if !ok {
		setuFail("field '" + name + "' of " + setuShow(value))
		return nil
	}
	field, found := record[name]
	if !found {
		setuFail("field '" + name + "' is not in the record")
		return nil
	}
	return field
}

func setuFieldSet(value any, name string, field any) any {
	record, ok := value.(map[string]any)
	if !ok {
		setuFail("field '" + name + "' of " + setuShow(value))
		return nil
	}
	record[name] = field
	return field
}

// setuUnsupported is a call the emitter could not map to a Go function. The arguments are still
// evaluated, so a call with an effect is not dropped.
func setuUnsupported(name string, args ...any) any {
	setuFail("call to '" + name + "' is not emitted by the Go backend")
	return nil
}

// setuMethodCall is a method call the emitter could not map to a helper.
func setuMethodCall(recv any, name string, args ...any) any {
	setuFail("method '" + name + "' on " + setuShow(recv) + " is not emitted by the Go backend")
	return nil
}

func setuBadOperator(op string) any {
	setuFail("operator '" + op + "' has no Go form")
	return nil
}

func setuBadOperands(op string, left any, right any) any {
	setuFail("operator '" + op + "' is not defined for " + setuShow(left) + " and " + setuShow(right))
	return nil
}`;

/** The concurrency helpers (WP-054), as Go source: the two helpers the goroutine and channel
 * mapping reaches for, plus the type check they share. Spliced into the emitted file after the
 * base shim when `runtimeLines({ concurrency: true })` is asked for it — that is, when the module
 * declares an async function or uses a channel. */
export const GO_CONCURRENCY_SOURCE: string = `// ---- Setu concurrency helpers (WP-054) ----

// setuChanOf is a value that must be a Setu channel, as that channel. A Setu channel is a
// chan any, because every Setu value in this backend is an any.
func setuChanOf(value any, where string) chan any {
	ch, ok := value.(chan any)
	if !ok {
		setuFail(where + ": not a channel: " + setuShow(value))
	}
	return ch
}

// setuSend sends a value on a Setu channel: the expression form of Go's send statement, for a
// send written where Go needs a value. It returns none.
func setuSend(target any, value any) any {
	setuChanOf(target, "send") <- value
	return setuNoneValue
}

// setuAwait awaits a task handle: the receive from the task channel a spawn or an async fn
// returned. The goroutine sends the body's value on that channel, so the receive blocks until
// the body finishes. A closed channel is a failure, not a value.
func setuAwait(handle any) any {
	value, ok := <-setuChanOf(handle, "await")
	if !ok {
		setuFail("await: the task channel is closed")
	}
	return value
}`;

/** Options of one runtime shim selection. */
export interface GoRuntimeOptions {
  /** True to splice the concurrency helpers (`GO_CONCURRENCY_SOURCE`) into the shim. The emitter
   *  asks for them only when the module uses a concurrency construct (WP-054), so a module that
   *  does not emits exactly the shim it emitted before. */
  readonly concurrency?: boolean;
}

/** The runtime shim's source as a list of lines, without a trailing newline. */
export function runtimeLines(options: GoRuntimeOptions = {}): readonly string[] {
  const base = GO_RUNTIME_SOURCE.split("\n");
  if (options.concurrency !== true) return base;
  return [...base, ...GO_CONCURRENCY_SOURCE.split("\n")];
}
