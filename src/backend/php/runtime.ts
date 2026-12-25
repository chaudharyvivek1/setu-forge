/** Setu compiler — the PHP runtime shim (WP-095).
 *
 * The emitted PHP calls a handful of helpers the target does not have natively: the Option and
 * Result constructors and their accessors, structural equality, the arithmetic and comparison
 * operators over erased values, the bounds-checked index read and write, the iteration of a
 * sequence, the field read and write of a record or a class, the printable form of a value and
 * the provisional `print`. This module is those helpers, as one self-contained piece of PHP
 * source that the emitter places in the emitted file (option `runtime: "inline"`, the default),
 * so the emitted program runs on its own with nothing else to install: `php module.php`.
 *
 * Why a string and not PHP. The shim is *emitted text*, not compiler code: the compiler never
 * runs it, the emitted program does. Keeping it as a string keeps the emitted module a single
 * file with no `require` and no include path to resolve.
 *
 * ## Names
 *
 * The shim is two classes in the global namespace: `SetuValue`, the tag an Option or a Result is,
 * and `SetuRuntime`, the helper methods. Every helper is a static method of `SetuRuntime`, so the
 * only names the shim adds to the emitted program's global scope are those two class names. The
 * emitter renames any Setu name that starts with `Setu` (and any PHP keyword or predefined name)
 * with one trailing underscore, so a Setu declaration can never collide with the shim.
 *
 * ## The value model
 *
 * PHP is dynamically typed and the Setu type checker has not fed the backend yet, so WP-095 erases
 * every Setu value to PHP's `mixed` and lowers every operator to a static method that dispatches
 * on the dynamic type of its operands. An Option or a Result is a `SetuValue` holding a tag
 * (`none`, `some`, `ok`, `err`) and the value or error it carries — the same tag-plus-field model
 * the Go and Python shims use. Every Setu binding is a PHP variable, every Setu function is
 * `function f(mixed $a): mixed`, a Setu struct is a class and a Setu enum is a backed enum or a
 * class (see `src/backend/php/emit.ts`).
 *
 * The consequence a reader should know: arithmetic keeps the PHP type of the operands it is
 * given (`1 + 2` is the int 3, `1.0 + 2` the float 3.0), `/` on two ints is PHP's `intdiv`, and a
 * Setu `int` that reaches a helper as a float compares and prints by value (`5.0` prints as `5`).
 *
 * ## The API
 *
 *   -- Option and Result, construction and test --
 *   SetuRuntime::none()            the empty Option, one shared value
 *   SetuRuntime::some(v) / ok(v) / err(e)
 *   SetuRuntime::isSome/isNone/isOk/isErr(v)
 *
 *   -- extraction (a present value, or a RuntimeException naming the tag) --
 *   SetuRuntime::unwrap(v) / unwrapOr(v, fallback) / unwrapOrElse(v, thunk) / unwrapErr(v) /
 *   expect(v, message)
 *
 *   -- operators --
 *   SetuRuntime::add/sub/mul/div/mod(left, right)
 *   SetuRuntime::neg(v) / pos(v) / not(v) / truthy(v)
 *   SetuRuntime::lt/le/gt/ge(left, right)
 *   SetuRuntime::eq(left, right)      structural equality (what Setu `==` lowers to)
 *
 *   -- sequences and records --
 *   SetuRuntime::index(target, i)              bounds-checked read of a string, list or record
 *   SetuRuntime::indexSet(target, i, value)    bounds-checked write
 *   SetuRuntime::iterate(value)                the items a `for` loop visits
 *   SetuRuntime::field(value, name)            a struct's field or a record's entry
 *   SetuRuntime::fieldSet(value, name, field)  the same, written
 *
 *   -- output and the unsupported paths --
 *   SetuRuntime::show(value)          the printable form of a value
 *   SetuRuntime::write(values...)     a provisional stand-in for the stdlib print
 *   SetuRuntime::unsupported(name, args...)   a call the emitter could not map
 *   SetuRuntime::methodCall(recv, name, args...)  a method the emitter could not map
 *   SetuRuntime::noMatch(value)       a `match` whose arms all missed
 *   SetuRuntime::fail(message)        the throw every helper reports through
 *
 * ## Errors
 *
 * An accessor on an absent value, an operator on operands it has no rule for, an out-of-range
 * index and every type mismatch throw a `RuntimeException` whose message is prefixed `setu: `.
 * Setu's own `throw` and `try` are not emitted by this work package (E9702), so the exception is
 * the honest form of the same thing: the message names what went wrong.
 *
 * Plan: BACK-011 (PHP 8.3 backend), WP-095.
 */

/** The name of the class that holds the runtime helpers. */
export const RUNTIME_CLASS = "SetuRuntime";

/** The name of the class that is one Option or Result value. */
export const RUNTIME_VALUE_CLASS = "SetuValue";

/** The prefix every name the shim defines starts with. Emitted Setu names never start with it:
 *  the emitter renames such a name with a trailing underscore. */
export const RUNTIME_PREFIX = "Setu";

/** The helper methods of `SetuRuntime` that the emitter's own code calls by name. The test that
 *  checks the shim provides what the emitted code calls reads this list. */
export const RUNTIME_METHODS: readonly string[] = [
  "none",
  "some",
  "ok",
  "err",
  "isSome",
  "isNone",
  "isOk",
  "isErr",
  "unwrap",
  "unwrapOr",
  "unwrapOrElse",
  "unwrapErr",
  "expect",
  "add",
  "sub",
  "mul",
  "div",
  "mod",
  "neg",
  "pos",
  "not",
  "truthy",
  "lt",
  "le",
  "gt",
  "ge",
  "eq",
  "index",
  "indexSet",
  "iterate",
  "field",
  "fieldSet",
  "show",
  "write",
  "unsupported",
  "methodCall",
  "noMatch",
  "fail",
];

/** The runtime shim, as PHP source. Emitted verbatim (one line per array entry) after the module
 *  header of the emitted file when the emitter runs with `runtime: "inline"`. */
export const PHP_RUNTIME_SOURCE: string = `// ---- Setu runtime shim (src/backend/php/runtime.ts) ----

// SetuValue is the PHP form of an Option or a Result: a tag ('none', 'some', 'ok' or 'err') and
// the value or error it carries.
final class SetuValue
{
    public function __construct(
        public readonly string $tag,
        public readonly mixed $value = null,
    ) {
    }
}

final class SetuRuntime
{
    private static ?SetuValue $noneValue = null;

    // ---- Option and Result: construction and test ----

    public static function none(): SetuValue
    {
        if (self::$noneValue === null) {
            self::$noneValue = new SetuValue('none');
        }
        return self::$noneValue;
    }

    public static function some(mixed $value): SetuValue
    {
        return new SetuValue('some', $value);
    }

    public static function ok(mixed $value): SetuValue
    {
        return new SetuValue('ok', $value);
    }

    public static function err(mixed $error): SetuValue
    {
        return new SetuValue('err', $error);
    }

    public static function isSome(mixed $value): bool
    {
        return $value instanceof SetuValue && $value->tag === 'some';
    }

    public static function isNone(mixed $value): bool
    {
        return $value instanceof SetuValue && $value->tag === 'none';
    }

    public static function isOk(mixed $value): bool
    {
        return $value instanceof SetuValue && $value->tag === 'ok';
    }

    public static function isErr(mixed $value): bool
    {
        return $value instanceof SetuValue && $value->tag === 'err';
    }

    // present reports whether a tag carries a value: Some or Ok.
    private static function present(mixed $value): bool
    {
        return $value instanceof SetuValue && ($value->tag === 'some' || $value->tag === 'ok');
    }

    // tagName is the tag of a SetuValue, or the shown value when it is not one.
    private static function tagName(mixed $value): string
    {
        if ($value instanceof SetuValue) {
            return $value->tag;
        }
        return self::show($value);
    }

    public static function unwrap(mixed $value): mixed
    {
        if (self::present($value)) {
            return $value->value;
        }
        self::fail('unwrap of ' . self::tagName($value));
        return null;
    }

    public static function unwrapOr(mixed $value, mixed $fallback): mixed
    {
        if (self::present($value)) {
            return $value->value;
        }
        return $fallback;
    }

    public static function unwrapOrElse(mixed $value, mixed $fallback): mixed
    {
        if (self::present($value)) {
            return $value->value;
        }
        if (is_callable($fallback)) {
            return $fallback();
        }
        self::fail('unwrapOrElse of ' . self::tagName($value) . ' with a fallback that is not a function');
        return null;
    }

    public static function unwrapErr(mixed $value): mixed
    {
        if ($value instanceof SetuValue && $value->tag === 'err') {
            return $value->value;
        }
        self::fail('unwrapErr of ' . self::tagName($value));
        return null;
    }

    public static function expect(mixed $value, mixed $message): mixed
    {
        if (self::present($value)) {
            return $value->value;
        }
        self::fail(self::show($message));
        return null;
    }

    // ---- operators ----

    public static function add(mixed $left, mixed $right): mixed
    {
        return self::arith('+', $left, $right);
    }

    public static function sub(mixed $left, mixed $right): mixed
    {
        return self::arith('-', $left, $right);
    }

    public static function mul(mixed $left, mixed $right): mixed
    {
        return self::arith('*', $left, $right);
    }

    public static function div(mixed $left, mixed $right): mixed
    {
        return self::arith('/', $left, $right);
    }

    public static function mod(mixed $left, mixed $right): mixed
    {
        return self::arith('%', $left, $right);
    }

    private static function arith(string $op, mixed $left, mixed $right): mixed
    {
        if (is_string($left)) {
            if ($op === '+' && is_string($right)) {
                return $left . $right;
            }
            return self::badOperands($op, $left, $right);
        }
        if (is_int($left) && is_int($right)) {
            return self::intArith($op, $left, $right);
        }
        if ((is_int($left) || is_float($left)) && (is_int($right) || is_float($right))) {
            return self::floatArith($op, (float) $left, (float) $right);
        }
        return self::badOperands($op, $left, $right);
    }

    private static function intArith(string $op, int $left, int $right): mixed
    {
        if ($op === '+') {
            return $left + $right;
        }
        if ($op === '-') {
            return $left - $right;
        }
        if ($op === '*') {
            return $left * $right;
        }
        if ($op === '/') {
            if ($right === 0) {
                self::fail('division by zero');
                return null;
            }
            return intdiv($left, $right);
        }
        if ($op === '%') {
            if ($right === 0) {
                self::fail('division by zero');
                return null;
            }
            return $left % $right;
        }
        return self::badOperator($op);
    }

    private static function floatArith(string $op, float $left, float $right): mixed
    {
        if ($op === '+') {
            return $left + $right;
        }
        if ($op === '-') {
            return $left - $right;
        }
        if ($op === '*') {
            return $left * $right;
        }
        if ($op === '/') {
            if ($right === 0.0) {
                self::fail('division by zero');
                return null;
            }
            return $left / $right;
        }
        return self::badOperator($op);
    }

    public static function neg(mixed $value): mixed
    {
        if (is_int($value) || is_float($value)) {
            return -$value;
        }
        self::fail("unary '-' is not defined for " . self::show($value));
        return null;
    }

    public static function pos(mixed $value): mixed
    {
        if (is_int($value) || is_float($value)) {
            return $value;
        }
        self::fail("unary '+' is not defined for " . self::show($value));
        return null;
    }

    // truthy is the condition of an if or a while: a bool is itself, and every other value is
    // true except null, so an absent Option is truthy here as it is in the Go backend.
    public static function truthy(mixed $value): bool
    {
        if (is_bool($value)) {
            return $value;
        }
        return $value !== null;
    }

    public static function not(mixed $value): bool
    {
        return !self::truthy($value);
    }

    private static function compare(mixed $left, mixed $right): int
    {
        if ((is_int($left) || is_float($left)) && (is_int($right) || is_float($right))) {
            $a = (float) $left;
            $b = (float) $right;
            if ($a < $b) {
                return -1;
            }
            if ($a > $b) {
                return 1;
            }
            return 0;
        }
        if (is_string($left) && is_string($right)) {
            return $left <=> $right;
        }
        self::fail('a comparison is not defined for ' . self::show($left) . ' and ' . self::show($right));
        return 0;
    }

    public static function lt(mixed $left, mixed $right): bool
    {
        return self::compare($left, $right) < 0;
    }

    public static function le(mixed $left, mixed $right): bool
    {
        return self::compare($left, $right) <= 0;
    }

    public static function gt(mixed $left, mixed $right): bool
    {
        return self::compare($left, $right) > 0;
    }

    public static function ge(mixed $left, mixed $right): bool
    {
        return self::compare($left, $right) >= 0;
    }

    // eq is Setu equality: structural, and strict about the kind of the two values. Two numbers
    // compare by value, two records or two structs field by field, two tags by tag and payload.
    public static function eq(mixed $left, mixed $right): bool
    {
        if ($left instanceof SetuValue && $right instanceof SetuValue) {
            return $left->tag === $right->tag && self::eq($left->value, $right->value);
        }
        if ((is_int($left) || is_float($left)) && (is_int($right) || is_float($right))) {
            return (float) $left === (float) $right;
        }
        if (is_array($left) && is_array($right)) {
            if (count($left) !== count($right)) {
                return false;
            }
            foreach ($left as $key => $item) {
                if (!array_key_exists($key, $right)) {
                    return false;
                }
                if (!self::eq($item, $right[$key])) {
                    return false;
                }
            }
            return true;
        }
        if (is_object($left) && is_object($right)) {
            if ($left::class !== $right::class) {
                return false;
            }
            return self::eq(get_object_vars($left), get_object_vars($right));
        }
        return $left === $right;
    }

    // ---- sequences and records ----

    private static function chars(string $text): array
    {
        $chars = preg_split('//u', $text, -1, PREG_SPLIT_NO_EMPTY);
        if ($chars === false) {
            return [];
        }
        return $chars;
    }

    public static function index(mixed $target, mixed $index): mixed
    {
        if (is_string($target)) {
            if (!is_int($index)) {
                self::fail('index of a string must be an int');
                return null;
            }
            $chars = self::chars($target);
            if ($index < 0 || $index >= count($chars)) {
                self::boundsError($index, count($chars));
                return null;
            }
            return $chars[$index];
        }
        if (is_array($target)) {
            if (is_int($index)) {
                if (!array_key_exists($index, $target)) {
                    self::boundsError($index, count($target));
                    return null;
                }
                return $target[$index];
            }
            if (is_string($index)) {
                if (!array_key_exists($index, $target)) {
                    self::fail("key '" . $index . "' is not in the record");
                    return null;
                }
                return $target[$index];
            }
            self::fail('index of a list must be an int');
            return null;
        }
        self::fail('index of ' . self::show($target));
        return null;
    }

    public static function indexSet(mixed $target, mixed $index, mixed $value): mixed
    {
        if (is_array($target)) {
            if (is_int($index)) {
                if (!array_key_exists($index, $target)) {
                    self::boundsError($index, count($target));
                    return null;
                }
                $target[$index] = $value;
                return $value;
            }
            if (is_string($index)) {
                $target[$index] = $value;
                return $value;
            }
            self::fail('index of a list must be an int');
            return null;
        }
        self::fail('index assignment to ' . self::show($target));
        return null;
    }

    public static function iterate(mixed $value): array
    {
        if (is_string($value)) {
            return self::chars($value);
        }
        if (is_array($value)) {
            return array_values($value);
        }
        self::fail('a for loop over ' . self::show($value));
        return [];
    }

    public static function field(mixed $value, string $name): mixed
    {
        if (is_array($value)) {
            if (!array_key_exists($name, $value)) {
                self::fail("field '" . $name . "' is not in the record");
                return null;
            }
            return $value[$name];
        }
        if (is_object($value)) {
            $vars = get_object_vars($value);
            if (array_key_exists($name, $vars)) {
                return $vars[$name];
            }
        }
        self::fail("field '" . $name . "' of " . self::show($value));
        return null;
    }

    public static function fieldSet(mixed $value, string $name, mixed $field): mixed
    {
        if (is_array($value)) {
            $value[$name] = $field;
            return $field;
        }
        if (is_object($value)) {
            $value->$name = $field;
            return $field;
        }
        self::fail("field '" . $name . "' of " . self::show($value));
        return null;
    }

    // ---- output and the unsupported paths ----

    public static function show(mixed $value): string
    {
        return self::showDepth($value, 0);
    }

    private static function showDepth(mixed $value, int $depth): string
    {
        if ($depth > 8) {
            return '...';
        }
        if ($value instanceof SetuValue) {
            if ($value->tag === 'none') {
                return 'None';
            }
            if ($value->tag === 'some') {
                return 'Some(' . self::showDepth($value->value, $depth + 1) . ')';
            }
            if ($value->tag === 'ok') {
                return 'Ok(' . self::showDepth($value->value, $depth + 1) . ')';
            }
            return 'Err(' . self::showDepth($value->value, $depth + 1) . ')';
        }
        if (is_bool($value)) {
            return $value ? 'true' : 'false';
        }
        if ($value === null) {
            return 'none';
        }
        if (is_int($value)) {
            return (string) $value;
        }
        if (is_float($value)) {
            if (is_finite($value) && floor($value) === $value && abs($value) < 1000000000000000.0) {
                return (string) (int) $value;
            }
            return (string) $value;
        }
        if (is_string($value)) {
            return $value;
        }
        if (is_array($value)) {
            $list = array_is_list($value);
            $parts = [];
            foreach ($value as $key => $item) {
                $shown = self::showDepth($item, $depth + 1);
                $parts[] = $list ? $shown : ((string) $key . ': ' . $shown);
            }
            return '[' . implode(', ', $parts) . ']';
        }
        if (is_object($value)) {
            $parts = [];
            foreach (get_object_vars($value) as $key => $item) {
                $parts[] = (string) $key . ': ' . self::showDepth($item, $depth + 1);
            }
            return $value::class . ' { ' . implode(', ', $parts) . ' }';
        }
        return get_debug_type($value);
    }

    // write is the provisional print: the Setu printable form of each value, one line per call.
    // It returns null rather than nothing, so a print call used as a value is still legal PHP.
    public static function write(mixed ...$values): mixed
    {
        $parts = [];
        foreach ($values as $value) {
            $parts[] = self::show($value);
        }
        echo implode(' ', $parts) . "\\n";
        return null;
    }

    private static function boundsError(int $index, int $length): void
    {
        self::fail('index ' . $index . ' out of bounds for length ' . $length);
    }

    private static function badOperator(string $op): mixed
    {
        self::fail("operator '" . $op . "' has no PHP form");
        return null;
    }

    private static function badOperands(string $op, mixed $left, mixed $right): mixed
    {
        self::fail(
            "operator '" . $op . "' is not defined for " . self::show($left) . ' and ' . self::show($right)
        );
        return null;
    }

    // unsupported is a call the emitter could not map to a PHP function. The arguments are still
    // evaluated, so a call with an effect is not dropped.
    public static function unsupported(string $name, mixed ...$args): mixed
    {
        self::fail("call to '" . $name . "' is not emitted by the PHP backend");
        return null;
    }

    // methodCall is a method call the emitter could not map to a helper.
    public static function methodCall(mixed $receiver, string $name, mixed ...$args): mixed
    {
        self::fail("method '" . $name . "' on " . self::show($receiver) . ' is not emitted by the PHP backend');
        return null;
    }

    // noMatch is a match whose arms all missed: the subject is still evaluated, so a subject with
    // an effect is not dropped.
    public static function noMatch(mixed $value): mixed
    {
        self::fail('a match arm did not match ' . self::show($value));
        return null;
    }

    // fail is the throw every helper reports through.
    public static function fail(string $message): void
    {
        throw new RuntimeException('setu: ' . $message);
    }
}`;

/** Options of one runtime shim selection. Reserved for a later work package that splices extra
 *  helpers into the shim (the Go backend's concurrency helpers are the model); WP-095 has none,
 *  so the shim is one fixed piece of source. */
export interface PhpRuntimeOptions {
  /** True to splice the async helpers into the shim. WP-095 emits no async code, so this is a
   *  placeholder and the shim is the same either way. */
  readonly async?: boolean;
}

/** The runtime shim's source as a list of lines, without a trailing newline. */
export function runtimeLines(_options: PhpRuntimeOptions = {}): readonly string[] {
  return PHP_RUNTIME_SOURCE.split("\n");
}
