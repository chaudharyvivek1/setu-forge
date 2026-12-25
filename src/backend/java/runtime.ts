/** Setu compiler — the Java runtime shim (WP-049).
 *
 * The emitted Java calls a handful of helpers the JVM does not have natively: the Option and
 * Result constructors and their accessors, structural equality, the arithmetic and comparison
 * helpers that a value-typed Setu expression lowers to, the bounds-checked index read and write,
 * the function-value wrapper and the provisional `print`. This module is those helpers, as one
 * self-contained piece of Java source that the emitter places above the module class (option
 * `runtime: "inline"`, the default) so the emitted file compiles and runs on its own.
 *
 * Why a string and not TypeScript. The shim is *emitted text*, not compiler code: the compiler
 * never imports it, the emitted Java does. Keeping it as a string keeps the emitted module a
 * single `.java` file — which is what the JVM requires of a file holding a public class — and
 * keeps the shim free of any dependency on the compiler's own module graph. The shim is
 * deliberately tiny: only the helpers the constructs of WP-049 need, no stdlib, no formatting
 * library, no reflection.
 *
 * Shape. One package-private top-level class, `SetuRuntime` (`RUNTIME_NAME`), holds every
 * helper as a static member. It sits beside the module's own public class in the same file, so
 * the emitted module is one compilation unit named `SetuModule.java` (`JAVA_CLASS_NAME`).
 *
 * ## The value model
 *
 * WP-049 is the *expression and statement* package: the typed mapping (Setu `int` to a Java
 * `long`, a struct to a record, an enum to a sealed interface) arrives with WP-050. Until then
 * every Setu value is a Java `Object`, and every operation on a value is a static helper here.
 * That keeps the emitter's output uniform — one Java type for every Setu type, so an arithmetic
 * expression never depends on a type the emitter would have to infer — and it is the reason the
 * emitted file compiles for any module the emitter accepts. The representation of each value:
 *
 *   int, float        java.lang.Long, java.lang.Double
 *   bool              java.lang.Boolean
 *   Text, char        java.lang.String (a char literal is a one-character string)
 *   list              java.util.List
 *   Option, Result    a `Tagged` (a tag and one payload), see below
 *   fn                an `Fn` (a lambda over `Object...` arguments)
 *
 * ## Option and Result
 *
 * A `Tagged` is the same shape the JavaScript shim uses: `{ tag, payload }` with the tags
 * `none`, `some`, `ok` and `err`. One class covers both Option and Result, because the tag
 * already says which one a value is:
 *
 *   NONE                  the empty Option, a singleton
 *   some(v) / ok(v) / err(v)
 *   isSome/isNone/isOk/isErr(value)
 *   unwrap(value)         the payload, or a SetuError when the value is empty
 *   unwrapOr(value, fallback)
 *   unwrapOrElse(value, fallback)   the fallback is an `Fn`, called only when empty
 *   unwrapErr(value)      the payload of an Err, or a SetuError
 *   expect(value, message) / expectErr(value, message)
 *
 * ## Equality, arithmetic and comparison
 *
 * Setu `==` is structural, so it lowers to `eq(a, b)`: two `Tagged` values are equal when their
 * tags and payloads are equal, two lists element-wise, two numbers by value (so `1` and `1.0`
 * are equal), and everything else by `equals`. `add` concatenates when either side is a String,
 * widens to double when either side is a Double, and adds as `long` otherwise; `div` of two
 * longs is integer division, as Java's `/` is. `lt`/`le`/`gt`/`ge` compare numbers by value and
 * Strings lexicographically.
 *
 * ## Functions
 *
 * A Setu lambda becomes an `Fn`, an interface with one varargs method, `Object call(Object...
 * args)`. `fn(body)` wraps a lambda so the emitted expression has type `Object` everywhere;
 * `call(callee, args...)` invokes one. A named Setu function is a static method of the module
 * class and is called directly, so `Fn` is only ever a lambda value.
 *
 * ## Errors
 *
 * `throw v` raises `SetuError(v)`, a RuntimeException that carries the Setu value; `caught(e)`
 * unwraps it again for the catch clause, so a `throw "boom"` read in the catch clause is the
 * string `"boom"`. `thrown(v)` is the expression a `throw` statement hands to Java's `throw`.
 *
 * ## Members
 *
 * A Setu `p.x` lowers to `member(p, "x")`, which reads a key of a java.util.Map; `setMember`
 * writes one. In the `types: "native"` mode of WP-050 a struct is a Java `record` and so is an
 * enum variant, so `member` also reads a record component: it calls the component's accessor
 * (`x()`) by reflection, which is why the emitter does not have to know the static type of `p`.
 * A record is immutable, so `setMember` on one is a run-time error, as it is on anything that is
 * not a `Map`.
 *
 * ## Records, sealed types and the switch (WP-050)
 *
 * The emitter writes a struct as a `record` and an enum as a `sealed interface` with one nested
 * `record` per variant; the shim has nothing to add to the type declarations themselves, only
 * three things the emitted code reaches for:
 *
 *   noMatch()             the `default` arm of a `match` switch expression with no catch-all arm:
 *                         throws `SetuError("match: no arm matched")`, so a fall-through is a
 *                         run-time error and not a wrong value
 *   component(v, name)    the accessor of one record component, called by reflection (used by
 *                         `member` and by `show`)
 *   recordShow(v, depth)  the printed form of a record: `Point { x: 1, y: 2 }` for a struct and
 *                         `Circle(2.5)` for an enum variant — a variant is a record nested in a
 *                         sealed interface, which is how `show` tells the two apart. The shapes
 *                         are the ones the JavaScript backend prints for the same values.
 *
 * A variant record also answers the two Setu members every enum value has: `v.tag` is the
 * variant's name and `v.payload` the list of its components, so `enm10-enum-tag` and
 * `enm11-enum-payload-index` of the corpus read the same way in this backend as in the others.
 *
 * ## Virtual threads (WP-051)
 *
 * A Setu `async fn` is started on a Java virtual thread. The shim holds the three helpers that
 * mapping reaches for, in a separate piece of source (`JAVA_CONCURRENCY_SOURCE`) that the
 * emitter splices into the runtime class only when the module declares an async function,
 * because `Thread.ofVirtual()` needs Java 21 and a module without tasks should not need it:
 *
 *   spawn(body)      starts `Supplier<Object> body` with `Thread.ofVirtual().start(...)` and
 *                    returns a `Task` handle at once
 *   await(handle)    the join of that thread: `CompletableFuture.get()`, rethrowing what the
 *                    body threw, so a Setu `try`/`catch` sees the same value
 *   Task             the handle: a `CompletableFuture<Object>` and its `toString` (`<task>`)
 *
 * Plan: BACK-004 (Java backend), PASS-035 (runtime shim selector), WP-049, WP-050, WP-051.
 */

/** The name of the runtime class in emitted Java. Emitted identifiers never take this spelling:
 *  a Setu name that would collide is renamed by `javaIdent` in `emit.ts`. */
export const RUNTIME_NAME = "SetuRuntime";

/** The name of the public class of an emitted module. A Java file must be named after its public
 *  class, so the emitted file is always `<JAVA_CLASS_NAME>.java`, whatever the Setu module is
 *  called. */
export const JAVA_CLASS_NAME = "SetuModule";

/** The runtime shim, as Java source. Emitted verbatim (one line per array entry) above the
 *  module class when the emitter runs with `runtime: "inline"`. */
export const JAVA_RUNTIME_SOURCE: string = [
  `@SuppressWarnings({"unchecked", "rawtypes"})`,
  `final class ${RUNTIME_NAME} {`,
  `  private ${RUNTIME_NAME}() {`,
  `  }`,
  ``,
  `  /** A Setu function value: a lambda that accepts any number of arguments. */`,
  `  interface Fn {`,
  `    Object call(Object... args);`,
  `  }`,
  ``,
  `  /** A Setu Option or Result: a tag and one payload. */`,
  `  static final class Tagged {`,
  `    final String tag;`,
  `    final Object payload;`,
  ``,
  `    Tagged(String tag, Object payload) {`,
  `      this.tag = tag;`,
  `      this.payload = payload;`,
  `    }`,
  `  }`,
  ``,
  `  /** The exception a Setu throw raises: it carries the Setu value. */`,
  `  static final class SetuError extends RuntimeException {`,
  `    private static final long serialVersionUID = 1L;`,
  ``,
  `    final Object value;`,
  ``,
  `    SetuError(Object value) {`,
  `      super(show(value));`,
  `      this.value = value;`,
  `    }`,
  `  }`,
  ``,
  `  static final Object NONE = new Tagged("none", null);`,
  ``,
  `  /** A bare Setu print used as a value rather than called. */`,
  `  static final Fn PRINT = (Object... args) -> print(args);`,
  ``,
  `  static Object fn(Fn body) {`,
  `    return body;`,
  `  }`,
  ``,
  `  static Object call(Object callee, Object... args) {`,
  `    if (callee instanceof Fn) return ((Fn) callee).call(args);`,
  `    throw new SetuError("not callable: " + show(callee));`,
  `  }`,
  ``,
  `  static Object some(Object value) {`,
  `    return new Tagged("some", value);`,
  `  }`,
  ``,
  `  static Object ok(Object value) {`,
  `    return new Tagged("ok", value);`,
  `  }`,
  ``,
  `  static Object err(Object value) {`,
  `    return new Tagged("err", value);`,
  `  }`,
  ``,
  `  private static String tagOf(Object value) {`,
  `    if (value instanceof Tagged) return ((Tagged) value).tag;`,
  `    return "none";`,
  `  }`,
  ``,
  `  private static boolean present(Object value) {`,
  `    String tag = tagOf(value);`,
  `    return tag.equals("some") || tag.equals("ok");`,
  `  }`,
  ``,
  `  static boolean isSome(Object value) {`,
  `    return tagOf(value).equals("some");`,
  `  }`,
  ``,
  `  static boolean isNone(Object value) {`,
  `    return tagOf(value).equals("none");`,
  `  }`,
  ``,
  `  static boolean isOk(Object value) {`,
  `    return tagOf(value).equals("ok");`,
  `  }`,
  ``,
  `  static boolean isErr(Object value) {`,
  `    return tagOf(value).equals("err");`,
  `  }`,
  ``,
  `  static Object unwrap(Object value) {`,
  `    if (present(value)) return ((Tagged) value).payload;`,
  `    throw new SetuError("unwrap of " + tagOf(value));`,
  `  }`,
  ``,
  `  static Object unwrapOr(Object value, Object fallback) {`,
  `    if (present(value)) return ((Tagged) value).payload;`,
  `    return fallback;`,
  `  }`,
  ``,
  `  static Object unwrapOrElse(Object value, Object fallback) {`,
  `    if (present(value)) return ((Tagged) value).payload;`,
  `    return call(fallback);`,
  `  }`,
  ``,
  `  static Object unwrapErr(Object value) {`,
  `    if (tagOf(value).equals("err")) return ((Tagged) value).payload;`,
  `    throw new SetuError("unwrapErr of " + tagOf(value));`,
  `  }`,
  ``,
  `  static Object expect(Object value, Object message) {`,
  `    if (present(value)) return ((Tagged) value).payload;`,
  `    throw new SetuError(message);`,
  `  }`,
  ``,
  `  static Object expectErr(Object value, Object message) {`,
  `    if (tagOf(value).equals("err")) return ((Tagged) value).payload;`,
  `    throw new SetuError(message);`,
  `  }`,
  ``,
  `  static Object choice(boolean condition, Supplier<Object> then, Supplier<Object> otherwise) {`,
  `    if (condition) return then.get();`,
  `    return otherwise.get();`,
  `  }`,
  ``,
  `  static void discard(Object value) {`,
  `  }`,
  ``,
  `  /** The default arm of a match switch expression: no arm matched the value. */`,
  `  static Object noMatch() {`,
  `    throw new SetuError("match: no arm matched");`,
  `  }`,
  ``,
  `  static RuntimeException thrown(Object value) {`,
  `    if (value instanceof SetuError) return (SetuError) value;`,
  `    return new SetuError(value);`,
  `  }`,
  ``,
  `  static Object caught(Throwable error) {`,
  `    if (error instanceof SetuError) return ((SetuError) error).value;`,
  `    return error.getMessage();`,
  `  }`,
  ``,
  `  private static boolean isNumber(Object value) {`,
  `    return value instanceof Number;`,
  `  }`,
  ``,
  `  private static double toDouble(Object value) {`,
  `    return ((Number) value).doubleValue();`,
  `  }`,
  ``,
  `  private static long toLong(Object value) {`,
  `    return ((Number) value).longValue();`,
  `  }`,
  ``,
  `  private static boolean isFloat(Object value) {`,
  `    return value instanceof Double || value instanceof Float;`,
  `  }`,
  ``,
  `  static Object add(Object left, Object right) {`,
  `    if (left instanceof String || right instanceof String) return show(left) + show(right);`,
  `    if (isFloat(left) || isFloat(right)) return Double.valueOf(toDouble(left) + toDouble(right));`,
  `    return Long.valueOf(toLong(left) + toLong(right));`,
  `  }`,
  ``,
  `  static Object sub(Object left, Object right) {`,
  `    if (isFloat(left) || isFloat(right)) return Double.valueOf(toDouble(left) - toDouble(right));`,
  `    return Long.valueOf(toLong(left) - toLong(right));`,
  `  }`,
  ``,
  `  static Object mul(Object left, Object right) {`,
  `    if (isFloat(left) || isFloat(right)) return Double.valueOf(toDouble(left) * toDouble(right));`,
  `    return Long.valueOf(toLong(left) * toLong(right));`,
  `  }`,
  ``,
  `  static Object div(Object left, Object right) {`,
  `    if (isFloat(left) || isFloat(right)) return Double.valueOf(toDouble(left) / toDouble(right));`,
  `    return Long.valueOf(toLong(left) / toLong(right));`,
  `  }`,
  ``,
  `  static Object mod(Object left, Object right) {`,
  `    if (isFloat(left) || isFloat(right)) return Double.valueOf(toDouble(left) % toDouble(right));`,
  `    return Long.valueOf(toLong(left) % toLong(right));`,
  `  }`,
  ``,
  `  static Object neg(Object value) {`,
  `    if (isFloat(value)) return Double.valueOf(-toDouble(value));`,
  `    return Long.valueOf(-toLong(value));`,
  `  }`,
  ``,
  `  private static int compare(Object left, Object right) {`,
  `    if (left instanceof String && right instanceof String) {`,
  `      return ((String) left).compareTo((String) right);`,
  `    }`,
  `    double x = toDouble(left);`,
  `    double y = toDouble(right);`,
  `    if (x < y) return -1;`,
  `    if (x > y) return 1;`,
  `    return 0;`,
  `  }`,
  ``,
  `  static boolean lt(Object left, Object right) {`,
  `    return compare(left, right) < 0;`,
  `  }`,
  ``,
  `  static boolean le(Object left, Object right) {`,
  `    return compare(left, right) <= 0;`,
  `  }`,
  ``,
  `  static boolean gt(Object left, Object right) {`,
  `    return compare(left, right) > 0;`,
  `  }`,
  ``,
  `  static boolean ge(Object left, Object right) {`,
  `    return compare(left, right) >= 0;`,
  `  }`,
  ``,
  `  static boolean truthy(Object value) {`,
  `    if (value == null) return false;`,
  `    if (value instanceof Boolean) return ((Boolean) value).booleanValue();`,
  `    if (value instanceof Tagged) return present(value);`,
  `    return true;`,
  `  }`,
  ``,
  `  static boolean eq(Object left, Object right) {`,
  `    if (left == right) return true;`,
  `    if (left == null || right == null) return false;`,
  `    if (left instanceof Tagged && right instanceof Tagged) {`,
  `      Tagged x = (Tagged) left;`,
  `      Tagged y = (Tagged) right;`,
  `      return x.tag.equals(y.tag) && eq(x.payload, y.payload);`,
  `    }`,
  `    if (left instanceof List && right instanceof List) {`,
  `      List items = (List) left;`,
  `      List others = (List) right;`,
  `      if (items.size() != others.size()) return false;`,
  `      for (int i = 0; i < items.size(); i += 1) {`,
  `        if (!eq(items.get(i), others.get(i))) return false;`,
  `      }`,
  `      return true;`,
  `    }`,
  `    if (isNumber(left) && isNumber(right)) return toDouble(left) == toDouble(right);`,
  `    return left.equals(right);`,
  `  }`,
  ``,
  `  static Object index(Object target, Object at) {`,
  `    int position = (int) toLong(at);`,
  `    if (target instanceof String) {`,
  `      String text = (String) target;`,
  `      if (position < 0 || position >= text.length()) {`,
  `        throw new SetuError("index " + position + " out of bounds for length " + text.length());`,
  `      }`,
  `      return String.valueOf(text.charAt(position));`,
  `    }`,
  `    if (target instanceof List) {`,
  `      List items = (List) target;`,
  `      if (position < 0 || position >= items.size()) {`,
  `        throw new SetuError("index " + position + " out of bounds for length " + items.size());`,
  `      }`,
  `      return items.get(position);`,
  `    }`,
  `    throw new SetuError("index of " + show(target));`,
  `  }`,
  ``,
  `  static Object indexSet(Object target, Object at, Object value) {`,
  `    if (target instanceof List) {`,
  `      List items = (List) target;`,
  `      int position = (int) toLong(at);`,
  `      if (position < 0 || position >= items.size()) {`,
  `        throw new SetuError("index " + position + " out of bounds for length " + items.size());`,
  `      }`,
  `      items.set(position, value);`,
  `      return value;`,
  `    }`,
  `    throw new SetuError("index assignment into " + show(target));`,
  `  }`,
  ``,
  `  /** The accessor of one record component, called by reflection. */`,
  `  private static Object component(Object target, String name) {`,
  `    try {`,
  `      return target.getClass().getMethod(name).invoke(target);`,
  `    } catch (ReflectiveOperationException error) {`,
  `      throw new SetuError(`,
  `          "no member '" + name + "' on record " + target.getClass().getSimpleName());`,
  `    }`,
  `  }`,
  ``,
  `  /** True when the record is an enum variant: a record nested in a sealed interface. */`,
  `  private static boolean isVariantRecord(Object target) {`,
  `    Class<?> enclosing = target.getClass().getEnclosingClass();`,
  `    return enclosing != null && enclosing.isInterface() && enclosing.isSealed();`,
  `  }`,
  ``,
  `  /** A record as the JavaScript backend prints the same value: a struct as`,
  `   *  "Point { x: 1, y: 2 }" and an enum variant as "Circle(2.5)". */`,
  `  private static String recordShow(Object target, int depth) {`,
  `    java.lang.reflect.RecordComponent[] parts = target.getClass().getRecordComponents();`,
  `    String name = target.getClass().getSimpleName();`,
  `    if (isVariantRecord(target)) {`,
  `      StringBuilder out = new StringBuilder(name).append("(");`,
  `      for (int i = 0; i < parts.length; i += 1) {`,
  `        if (i > 0) out.append(", ");`,
  `        out.append(show(component(target, parts[i].getName()), depth + 1));`,
  `      }`,
  `      return out.append(")").toString();`,
  `    }`,
  `    if (parts.length == 0) return name;`,
  `    StringBuilder out = new StringBuilder(name).append(" { ");`,
  `    for (int i = 0; i < parts.length; i += 1) {`,
  `      if (i > 0) out.append(", ");`,
  `      out.append(parts[i].getName()).append(": ");`,
  `      out.append(show(component(target, parts[i].getName()), depth + 1));`,
  `    }`,
  `    return out.append(" }").toString();`,
  `  }`,
  ``,
  `  /** The payload of an enum variant record, as a list, in component order. */`,
  `  private static Object payloadOf(Object target) {`,
  `    java.lang.reflect.RecordComponent[] parts = target.getClass().getRecordComponents();`,
  `    List<Object> out = new ArrayList<Object>();`,
  `    for (int i = 0; i < parts.length; i += 1) {`,
  `      out.add(component(target, parts[i].getName()));`,
  `    }`,
  `    return out;`,
  `  }`,
  ``,
  `  static Object member(Object target, String name) {`,
  `    if (target instanceof Record) {`,
  `      if (isVariantRecord(target)) {`,
  `        if (name.equals("tag")) return target.getClass().getSimpleName();`,
  `        if (name.equals("payload")) return payloadOf(target);`,
  `      }`,
  `      return component(target, name);`,
  `    }`,
  `    if (target instanceof Map) {`,
  `      Map fields = (Map) target;`,
  `      if (!fields.containsKey(name)) {`,
  `        throw new SetuError("no member '" + name + "' on " + show(target));`,
  `      }`,
  `      return fields.get(name);`,
  `    }`,
  `    throw new SetuError("no member '" + name + "' on " + show(target));`,
  `  }`,
  ``,
  `  static Object setMember(Object target, String name, Object value) {`,
  `    if (target instanceof Map) {`,
  `      Map fields = (Map) target;`,
  `      fields.put(name, value);`,
  `      return value;`,
  `    }`,
  `    throw new SetuError("no member '" + name + "' to assign on " + show(target));`,
  `  }`,
  ``,
  `  static Iterable<Object> iterable(Object target) {`,
  `    List<Object> out = new ArrayList<Object>();`,
  `    if (target instanceof String) {`,
  `      String text = (String) target;`,
  `      for (int i = 0; i < text.length(); i += 1) {`,
  `        out.add(String.valueOf(text.charAt(i)));`,
  `      }`,
  `      return out;`,
  `    }`,
  `    if (target instanceof List) {`,
  `      List items = (List) target;`,
  `      for (int i = 0; i < items.size(); i += 1) {`,
  `        out.add(items.get(i));`,
  `      }`,
  `      return out;`,
  `    }`,
  `    throw new SetuError("for over " + show(target));`,
  `  }`,
  ``,
  `  static String show(Object value) {`,
  `    return show(value, 0);`,
  `  }`,
  ``,
  `  private static String show(Object value, int depth) {`,
  `    if (value == null) return "null";`,
  `    if (value instanceof String) return (String) value;`,
  `    if (value instanceof Boolean) return ((Boolean) value).toString();`,
  `    if (isFloat(value)) {`,
  `      double number = toDouble(value);`,
  `      if (!Double.isInfinite(number) && !Double.isNaN(number) && number == Math.rint(number)`,
  `          && Math.abs(number) < 1e15) {`,
  `        return String.valueOf((long) number);`,
  `      }`,
  `      return String.valueOf(number);`,
  `    }`,
  `    if (value instanceof Number) return value.toString();`,
  `    if (value instanceof Record) return recordShow(value, depth);`,
  `    if (value instanceof Tagged) {`,
  `      Tagged tagged = (Tagged) value;`,
  `      if (tagged.tag.equals("none")) return "None";`,
  `      if (tagged.tag.equals("some")) return "Some(" + show(tagged.payload, depth + 1) + ")";`,
  `      if (tagged.tag.equals("ok")) return "Ok(" + show(tagged.payload, depth + 1) + ")";`,
  `      return "Err(" + show(tagged.payload, depth + 1) + ")";`,
  `    }`,
  `    if (value instanceof List) {`,
  `      List items = (List) value;`,
  `      StringBuilder out = new StringBuilder("[");`,
  `      for (int i = 0; i < items.size(); i += 1) {`,
  `        if (i > 0) out.append(", ");`,
  `        out.append(show(items.get(i), depth + 1));`,
  `      }`,
  `      return out.append("]").toString();`,
  `    }`,
  `    if (value instanceof Fn) return "<fn>";`,
  `    return String.valueOf(value);`,
  `  }`,
  ``,
  `  static Object print(Object... args) {`,
  `    System.out.println(show(args.length > 0 ? args[0] : NONE));`,
  `    return NONE;`,
  `  }`,
  `}`,
].join("\n");

/** The concurrency members of the shim (WP-051): the task handle, the virtual-thread start and the
 *  await. They are a separate piece of source because they need Java 21 (`Thread.ofVirtual`), and
 *  a module that declares no `async fn` must not pay for that: the emitter splices these lines
 *  into the runtime class only when the module has an async function. */
export const JAVA_CONCURRENCY_SOURCE: string = [
  `  /** A Setu task: the handle a spawn returns, completing with the body's value. */`,
  `  static final class Task {`,
  `    final CompletableFuture<Object> future;`,
  ``,
  `    Task(CompletableFuture<Object> future) {`,
  `      this.future = future;`,
  `    }`,
  ``,
  `    public String toString() {`,
  `      return "<task>";`,
  `    }`,
  `  }`,
  ``,
  `  /** Start a task body on a Java virtual thread and return its handle at once. */`,
  `  static Object spawn(Supplier<Object> body) {`,
  `    CompletableFuture<Object> future = new CompletableFuture<Object>();`,
  `    Thread.ofVirtual().start(() -> {`,
  `      try {`,
  `        future.complete(body.get());`,
  `      } catch (Throwable error) {`,
  `        future.completeExceptionally(error);`,
  `      }`,
  `    });`,
  `    return new Task(future);`,
  `  }`,
  ``,
  `  /** Await a task: the join of its virtual thread, which is CompletableFuture.get(). A body that`,
  `   *  threw rethrows what it threw, so a Setu try/catch sees the same value. */`,
  `  static Object await(Object handle) {`,
  `    if (!(handle instanceof Task)) {`,
  `      throw new SetuError("await: not a task: " + show(handle));`,
  `    }`,
  `    try {`,
  `      return ((Task) handle).future.get();`,
  `    } catch (InterruptedException error) {`,
  `      Thread.currentThread().interrupt();`,
  `      throw new SetuError("await: interrupted");`,
  `    } catch (ExecutionException error) {`,
  `      Throwable cause = error.getCause();`,
  `      if (cause instanceof RuntimeException) throw (RuntimeException) cause;`,
  `      if (cause instanceof Error) throw (Error) cause;`,
  `      throw new SetuError(cause == null ? "await: failed" : show(cause));`,
  `    }`,
  `  }`,
].join("\n");

/** What `runtimeLines` may add to the shim. */
export interface RuntimeLinesOptions {
  /** True to splice the virtual-thread members (`JAVA_CONCURRENCY_SOURCE`) into the runtime
   *  class, which needs Java 21. The emitter sets it when the module declares an `async fn`. */
  readonly concurrency?: boolean;
}

/** The runtime shim's source as a list of lines, without the trailing newline. With
 *  `concurrency: true` the virtual-thread members are spliced in before the class's closing
 *  brace; without it the text is the WP-049/WP-050 shim, unchanged. */
export function runtimeLines(options: RuntimeLinesOptions = {}): readonly string[] {
  const base = JAVA_RUNTIME_SOURCE.split("\n");
  if (options.concurrency !== true) return base;
  const closing = base.pop();
  return [...base, ...JAVA_CONCURRENCY_SOURCE.split("\n"), closing ?? "}"];
}
