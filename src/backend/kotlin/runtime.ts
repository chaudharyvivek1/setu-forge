/** Setu compiler — the Kotlin runtime shim (WP-092).
 *
 * The emitted Kotlin calls a handful of helpers the JVM does not have natively: the Option and
 * Result constructors and their accessors, structural equality, the arithmetic and comparison
 * helpers that a value-typed Setu expression lowers to, the bounds-checked index read and write,
 * the function-value wrapper and the provisional `print`. This module is those helpers, as one
 * self-contained piece of Kotlin source that the emitter places above the module's own
 * declarations (option `runtime: "inline"`, the default), so the emitted file is one `.kt` file
 * that compiles on its own.
 *
 * Why a string and not TypeScript. The shim is *emitted text*, not compiler code: the compiler
 * never imports it, the emitted Kotlin does. Keeping it as a string keeps the emitted module a
 * single `.kt` file and keeps the shim free of any dependency on the compiler's module graph.
 *
 * ## The value model
 *
 * Every Setu value is a Kotlin `Any?`, and every operation on a value is a member of the
 * `SetuRuntime` object. One Kotlin type for every Setu type is what lets the emitted file compile
 * without the type checker having run: no expression's Kotlin type depends on a type the emitter
 * would have to infer. The representation of each value:
 *
 *   int, float        kotlin.Long, kotlin.Double
 *   bool              kotlin.Boolean
 *   Text, char        kotlin.String (a char literal is a one-character string)
 *   list              kotlin.collections.List
 *   Option, Result    a `SetuValue` — the sealed class below, one subclass per tag
 *   fn                a `(List<Any?>) -> Any?`, wrapped by `fn` and called by `call`
 *
 * The `sealed class SetuValue` is the one place the emitted file names a Setu value's shape
 * rather than `Any?`: an Option or a Result is a tag with one payload, and the four tags are the
 * four subclasses `SetuNone`, `SetuSome`, `SetuOk` and `SetuErr`. A `when` over a `SetuValue` is
 * therefore exhaustive without an `else`, and `truthy`, `show` and `eq` all dispatch on it.
 *
 * ## Structs and enums
 *
 * A Setu struct is emitted as a Kotlin `data class` that implements `SetuStruct`: the interface
 * gives the shim one reflective-free way to read a field by name (`field`) and to list the field
 * names (`fieldNames`), which is what `member` and `show` need. A Setu enum is emitted as a
 * `sealed class` that extends `SetuEnum`: `tag` is the variant name and `payload` its components,
 * the two Setu members every enum value has. Nothing in the shim uses reflection.
 *
 * ## Coroutines
 *
 * A Setu `async fn` is a Kotlin `suspend fun` (see `src/backend/kotlin/concurrency.ts`). The shim
 * holds the two helpers that mapping reaches for, in a separate piece of source
 * (`KOTLIN_COROUTINE_SOURCE`) that the emitter splices into the object only when the module
 * declares an async function, because `runBlocking` needs `kotlinx-coroutines-core` on the
 * classpath and a module without tasks must not need it:
 *
 *   blocking(block)   run a suspend body from blocking code (`runBlocking { block() }`)
 *   await(block)      await a suspend body inside a suspend context (the form a Setu `await`
 *                     lowers to the day the HIR has a node for it)
 *
 * `kotlinx.coroutines.runBlocking` is written out in full rather than imported, so the shim needs
 * no import line and a module without an async function never mentions the library.
 *
 * Plan: BACK-010 (Kotlin 1.9 backend), WP-092.
 */

/** The name of the runtime object in emitted Kotlin. Emitted identifiers never take this
 *  spelling: a Setu name that would collide is renamed by `kotlinIdent` in `emit.ts`. */
export const RUNTIME_NAME = "SetuRuntime";

/** The name of the emitted Kotlin file. Kotlin puts no constraint on the file name, but one name
 *  for every module is what the other backends do and what a caller writes to disk. */
export const KOTLIN_FILE_NAME = "SetuModule.kt";

/** The name of the sealed root of the tagged values: an Option and a Result are its subclasses. */
export const VALUE_TYPE_NAME = "SetuValue";

/** The interface a Setu struct implements, so the shim can read a field by name without
 *  reflection. */
export const STRUCT_TYPE_NAME = "SetuStruct";

/** The sealed base class a Setu enum extends: `tag` is the variant name, `payload` its
 *  components. */
export const ENUM_TYPE_NAME = "SetuEnum";

/** The runtime shim, as Kotlin source. Emitted verbatim (one line per array entry) above the
 *  module's declarations when the emitter runs with `runtime: "inline"`. */
export const KOTLIN_RUNTIME_SOURCE: string = [
  `// ---- Setu runtime shim (src/backend/kotlin/runtime.ts) ----`,
  ``,
  `/** A Setu struct: a field read by its emitted name, and the names of its fields. */`,
  `interface ${STRUCT_TYPE_NAME} {`,
  `    fun field(name: String): Any?`,
  `    val fieldNames: List<String>`,
  `}`,
  ``,
  `/** A Setu enum: the variant name and its payload components. */`,
  `abstract class ${ENUM_TYPE_NAME} {`,
  `    abstract val tag: String`,
  `    abstract val payload: List<Any?>`,
  `}`,
  ``,
  `/** A Setu Option or Result: a tag with one payload, one subclass per tag. */`,
  `sealed class ${VALUE_TYPE_NAME}`,
  ``,
  `object SetuNone : ${VALUE_TYPE_NAME}()`,
  ``,
  `data class SetuSome(val value: Any?) : ${VALUE_TYPE_NAME}()`,
  ``,
  `data class SetuOk(val value: Any?) : ${VALUE_TYPE_NAME}()`,
  ``,
  `data class SetuErr(val value: Any?) : ${VALUE_TYPE_NAME}()`,
  ``,
  `/** The exception a Setu throw raises: it carries the Setu value. */`,
  `class SetuError(val value: Any?) : RuntimeException(${RUNTIME_NAME}.show(value))`,
  ``,
  `object ${RUNTIME_NAME} {`,
  `    /** The empty Option: the same value the literal \`none\` gives. */`,
  `    val NONE: Any? = SetuNone`,
  ``,
  `    /** A bare Setu \`print\` used as a value rather than called. */`,
  `    val PRINT: (List<Any?>) -> Any? = { args -> print(*args.toTypedArray()) }`,
  ``,
  `    fun fn(body: (List<Any?>) -> Any?): Any? = body`,
  ``,
  `    @Suppress("UNCHECKED_CAST")`,
  `    fun call(callee: Any?, vararg args: Any?): Any? {`,
  `        val body = callee as? (List<Any?>) -> Any?`,
  `            ?: throw SetuError("not callable: " + show(callee))`,
  `        return body(args.toList())`,
  `    }`,
  ``,
  `    fun some(value: Any?): Any? = SetuSome(value)`,
  ``,
  `    fun ok(value: Any?): Any? = SetuOk(value)`,
  ``,
  `    fun err(value: Any?): Any? = SetuErr(value)`,
  ``,
  `    private fun tagOf(value: Any?): String = when (value) {`,
  `        is SetuSome -> "some"`,
  `        is SetuOk -> "ok"`,
  `        is SetuErr -> "err"`,
  `        else -> "none"`,
  `    }`,
  ``,
  `    private fun present(value: Any?): Boolean = value is SetuSome || value is SetuOk`,
  ``,
  `    private fun payloadOf(value: Any?): Any? = when (value) {`,
  `        is SetuSome -> value.value`,
  `        is SetuOk -> value.value`,
  `        is SetuErr -> value.value`,
  `        else -> null`,
  `    }`,
  ``,
  `    fun isSome(value: Any?): Boolean = value is SetuSome`,
  ``,
  `    fun isNone(value: Any?): Boolean = tagOf(value) == "none"`,
  ``,
  `    fun isOk(value: Any?): Boolean = value is SetuOk`,
  ``,
  `    fun isErr(value: Any?): Boolean = value is SetuErr`,
  ``,
  `    fun unwrap(value: Any?): Any? {`,
  `        if (present(value)) return payloadOf(value)`,
  `        throw SetuError("unwrap of " + tagOf(value))`,
  `    }`,
  ``,
  `    fun unwrapOr(value: Any?, fallback: Any?): Any? =`,
  `        if (present(value)) payloadOf(value) else fallback`,
  ``,
  `    fun unwrapOrElse(value: Any?, fallback: Any?): Any? =`,
  `        if (present(value)) payloadOf(value) else call(fallback)`,
  ``,
  `    fun unwrapErr(value: Any?): Any? {`,
  `        if (value is SetuErr) return value.value`,
  `        throw SetuError("unwrapErr of " + tagOf(value))`,
  `    }`,
  ``,
  `    fun expect(value: Any?, message: Any?): Any? {`,
  `        if (present(value)) return payloadOf(value)`,
  `        throw SetuError(message)`,
  `    }`,
  ``,
  `    fun expectErr(value: Any?, message: Any?): Any? {`,
  `        if (value is SetuErr) return value.value`,
  `        throw SetuError(message)`,
  `    }`,
  ``,
  `    /** The trailing branch of a \`when\` that has no catch-all arm: no arm matched. */`,
  `    fun noMatch(): Any? = throw SetuError("match: no arm matched")`,
  ``,
  `    fun thrown(value: Any?): SetuError = if (value is SetuError) value else SetuError(value)`,
  ``,
  `    fun caught(error: Throwable): Any? = if (error is SetuError) error.value else error.message`,
  ``,
  `    private fun isFloat(value: Any?): Boolean = value is Double || value is Float`,
  ``,
  `    private fun toDouble(value: Any?): Double =`,
  `        (value as? Number)?.toDouble() ?: throw SetuError("not a number: " + show(value))`,
  ``,
  `    private fun toLong(value: Any?): Long =`,
  `        (value as? Number)?.toLong() ?: throw SetuError("not a number: " + show(value))`,
  ``,
  `    fun add(left: Any?, right: Any?): Any? {`,
  `        if (left is String || right is String) return show(left) + show(right)`,
  `        if (isFloat(left) || isFloat(right)) return toDouble(left) + toDouble(right)`,
  `        return toLong(left) + toLong(right)`,
  `    }`,
  ``,
  `    fun sub(left: Any?, right: Any?): Any? =`,
  `        if (isFloat(left) || isFloat(right)) toDouble(left) - toDouble(right)`,
  `        else toLong(left) - toLong(right)`,
  ``,
  `    fun mul(left: Any?, right: Any?): Any? =`,
  `        if (isFloat(left) || isFloat(right)) toDouble(left) * toDouble(right)`,
  `        else toLong(left) * toLong(right)`,
  ``,
  `    fun div(left: Any?, right: Any?): Any? =`,
  `        if (isFloat(left) || isFloat(right)) toDouble(left) / toDouble(right)`,
  `        else toLong(left) / toLong(right)`,
  ``,
  `    fun mod(left: Any?, right: Any?): Any? =`,
  `        if (isFloat(left) || isFloat(right)) toDouble(left) % toDouble(right)`,
  `        else toLong(left) % toLong(right)`,
  ``,
  `    fun neg(value: Any?): Any? = if (isFloat(value)) -toDouble(value) else -toLong(value)`,
  ``,
  `    private fun compare(left: Any?, right: Any?): Int {`,
  `        if (left is String && right is String) return left.compareTo(right)`,
  `        val x = toDouble(left)`,
  `        val y = toDouble(right)`,
  `        return if (x < y) -1 else if (x > y) 1 else 0`,
  `    }`,
  ``,
  `    fun lt(left: Any?, right: Any?): Boolean = compare(left, right) < 0`,
  ``,
  `    fun le(left: Any?, right: Any?): Boolean = compare(left, right) <= 0`,
  ``,
  `    fun gt(left: Any?, right: Any?): Boolean = compare(left, right) > 0`,
  ``,
  `    fun ge(left: Any?, right: Any?): Boolean = compare(left, right) >= 0`,
  ``,
  `    fun truthy(value: Any?): Boolean = when (value) {`,
  `        null -> false`,
  `        is Boolean -> value`,
  `        is ${VALUE_TYPE_NAME} -> present(value)`,
  `        else -> true`,
  `    }`,
  ``,
  `    fun eq(left: Any?, right: Any?): Boolean {`,
  `        if (left === right) return true`,
  `        if (left == null || right == null) return false`,
  `        if (left is ${VALUE_TYPE_NAME} && right is ${VALUE_TYPE_NAME}) {`,
  `            return tagOf(left) == tagOf(right) && eq(payloadOf(left), payloadOf(right))`,
  `        }`,
  `        if (left is List<*> && right is List<*>) {`,
  `            if (left.size != right.size) return false`,
  `            for (i in left.indices) {`,
  `                if (!eq(left[i], right[i])) return false`,
  `            }`,
  `            return true`,
  `        }`,
  `        if (left is Number && right is Number) return toDouble(left) == toDouble(right)`,
  `        return left == right`,
  `    }`,
  ``,
  `    fun index(target: Any?, at: Any?): Any? {`,
  `        val position = toLong(at).toInt()`,
  `        if (target is String) {`,
  `            if (position < 0 || position >= target.length) {`,
  `                throw SetuError("index " + position + " out of bounds for length " + target.length)`,
  `            }`,
  `            return target.substring(position, position + 1)`,
  `        }`,
  `        if (target is List<*>) {`,
  `            if (position < 0 || position >= target.size) {`,
  `                throw SetuError("index " + position + " out of bounds for length " + target.size)`,
  `            }`,
  `            return target[position]`,
  `        }`,
  `        throw SetuError("index of " + show(target))`,
  `    }`,
  ``,
  `    @Suppress("UNCHECKED_CAST")`,
  `    fun indexSet(target: Any?, at: Any?, value: Any?): Any? {`,
  `        val position = toLong(at).toInt()`,
  `        if (target is MutableList<*>) {`,
  `            val items = target as MutableList<Any?>`,
  `            if (position < 0 || position >= items.size) {`,
  `                throw SetuError("index " + position + " out of bounds for length " + items.size)`,
  `            }`,
  `            items[position] = value`,
  `            return value`,
  `        }`,
  `        throw SetuError("index assignment into " + show(target))`,
  `    }`,
  ``,
  `    fun member(target: Any?, name: String): Any? {`,
  `        if (target is ${STRUCT_TYPE_NAME}) {`,
  `            if (!target.fieldNames.contains(name)) {`,
  `                throw SetuError("no member '" + name + "' on " + show(target))`,
  `            }`,
  `            return target.field(name)`,
  `        }`,
  `        if (target is ${ENUM_TYPE_NAME}) {`,
  `            if (name == "tag") return target.tag`,
  `            if (name == "payload") return target.payload`,
  `            throw SetuError("no member '" + name + "' on " + show(target))`,
  `        }`,
  `        if (target is Map<*, *>) {`,
  `            if (!target.containsKey(name)) {`,
  `                throw SetuError("no member '" + name + "' on " + show(target))`,
  `            }`,
  `            return target[name]`,
  `        }`,
  `        throw SetuError("no member '" + name + "' on " + show(target))`,
  `    }`,
  ``,
  `    @Suppress("UNCHECKED_CAST")`,
  `    fun setMember(target: Any?, name: String, value: Any?): Any? {`,
  `        if (target is MutableMap<*, *>) {`,
  `            val fields = target as MutableMap<String, Any?>`,
  `            fields[name] = value`,
  `            return value`,
  `        }`,
  `        throw SetuError("no member '" + name + "' to assign on " + show(target))`,
  `    }`,
  ``,
  `    fun iterable(target: Any?): List<Any?> {`,
  `        if (target is String) return target.map { it.toString() }`,
  `        if (target is List<*>) return target.toList()`,
  `        throw SetuError("for over " + show(target))`,
  `    }`,
  ``,
  `    fun show(value: Any?): String = show(value, 0)`,
  ``,
  `    private fun show(value: Any?, depth: Int): String {`,
  `        if (value == null) return "null"`,
  `        if (value is String) return value`,
  `        if (value is Boolean) return value.toString()`,
  `        if (isFloat(value)) {`,
  `            val number = toDouble(value)`,
  `            if (!number.isInfinite() && !number.isNaN() && number == Math.rint(number)`,
  `                && Math.abs(number) < 1e15`,
  `            ) {`,
  `                return number.toLong().toString()`,
  `            }`,
  `            return number.toString()`,
  `        }`,
  `        if (value is Number) return value.toString()`,
  `        if (value is ${STRUCT_TYPE_NAME}) {`,
  `            if (value.fieldNames.isEmpty()) return value.javaClass.simpleName`,
  `            val parts = value.fieldNames.joinToString(", ") { name ->`,
  `                name + ": " + show(value.field(name), depth + 1)`,
  `            }`,
  `            return value.javaClass.simpleName + " { " + parts + " }"`,
  `        }`,
  `        if (value is ${ENUM_TYPE_NAME}) {`,
  `            return value.tag + "(" + value.payload.joinToString(", ") { show(it, depth + 1) } + ")"`,
  `        }`,
  `        if (value is ${VALUE_TYPE_NAME}) {`,
  `            return when (value) {`,
  `                is SetuNone -> "None"`,
  `                is SetuSome -> "Some(" + show(value.value, depth + 1) + ")"`,
  `                is SetuOk -> "Ok(" + show(value.value, depth + 1) + ")"`,
  `                is SetuErr -> "Err(" + show(value.value, depth + 1) + ")"`,
  `            }`,
  `        }`,
  `        if (value is List<*>) return "[" + value.joinToString(", ") { show(it, depth + 1) } + "]"`,
  `        if (value is Function1<*, *>) return "<fn>"`,
  `        return value.toString()`,
  `    }`,
  ``,
  `    fun print(vararg args: Any?): Any? {`,
  `        kotlin.io.println(show(if (args.isNotEmpty()) args[0] else NONE))`,
  `        return NONE`,
  `    }`,
  `}`,
].join("\n");

/** The coroutine members of the shim: the blocking entry point and the await form. They are a
 *  separate piece of source because they need `kotlinx-coroutines-core` on the classpath, and a
 *  module that declares no `async fn` must not need it: the emitter splices these lines into the
 *  runtime object only when the module has an async function. */
export const KOTLIN_COROUTINE_SOURCE: string = [
  ``,
  `    /** Run a suspend body from blocking code: the entry point of the coroutine mapping. */`,
  `    fun blocking(block: suspend () -> Any?): Any? = kotlinx.coroutines.runBlocking { block() }`,
  ``,
  `    /** Await a suspend body inside a suspend context: the form a Setu \`await\` lowers to. */`,
  `    suspend fun await(block: suspend () -> Any?): Any? = block()`,
].join("\n");

/** What `runtimeLines` may add to the shim. */
export interface RuntimeLinesOptions {
  /** True to splice the coroutine members (`KOTLIN_COROUTINE_SOURCE`) into the runtime object,
   *  which needs `kotlinx-coroutines-core`. The emitter sets it when the module declares an
   *  `async fn` and the `coroutines` option is `"suspend"`. */
  readonly coroutines?: boolean;
}

/** The runtime shim's source as a list of lines, without the trailing newline. With
 *  `coroutines: true` the coroutine members are spliced in before the object's closing brace;
 *  without it the text is the plain shim. */
export function runtimeLines(options: RuntimeLinesOptions = {}): readonly string[] {
  const base = KOTLIN_RUNTIME_SOURCE.split("\n");
  if (options.coroutines !== true) return base;
  const closing = base.pop();
  return [...base, ...KOTLIN_COROUTINE_SOURCE.split("\n"), closing ?? "}"];
}
