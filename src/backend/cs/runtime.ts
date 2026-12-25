/** Setu compiler — the C# runtime shim (WP-089).
 *
 * The emitted C# calls a handful of helpers the .NET base class library does not have natively:
 * the Option and Result constructors and their accessors, structural equality, the arithmetic
 * and comparison helpers a value-typed Setu expression lowers to, the bounds-checked index read
 * and write, the function-value wrapper and the provisional `print`. This module is those
 * helpers, as one self-contained piece of C# source that the emitter places inside `namespace
 * Setu` above the module class (option `runtime: "inline"`, the default), so the emitted file
 * compiles and runs on its own.
 *
 * Why a string and not TypeScript. The shim is *emitted text*, not compiler code: the compiler
 * never imports it, the emitted C# does. Keeping it as a string keeps the emitted module a
 * single `.cs` file and keeps the shim free of any dependency on the compiler's own module
 * graph. The shim is deliberately tiny: only the helpers the constructs of WP-089 need, no
 * standard library, no formatting library.
 *
 * Shape. One `public static class SetuRuntime` (`RUNTIME_NAME`) inside `namespace Setu`
 * (`CS_NAMESPACE`), holding every helper as a static member. It sits beside the module's
 * `public static class Program` (`CS_CLASS_NAME`).
 *
 * ## The value model
 *
 * Every Setu value is a C# `object?`: an `int` or `float` literal is a boxed `long` or
 * `double`, `true`/`false` a boxed `bool`, `Text` and a `char` a `string`, a list an
 * `IList<object?>`, an Option or Result a `Tagged`, a function value an `Fn`. One C# type for
 * every Setu type is what lets the emitted file compile without the type checker having run: no
 * expression's C# type depends on a type the emitter would have to infer. The representation of
 * each value:
 *
 *   int, float        long, double (boxed)
 *   bool              bool (boxed)
 *   Text, char        string (a char literal is a one-character string)
 *   list              System.Collections.Generic.IList<object?>
 *   Option, Result    a `Tagged` (a tag and one payload)
 *   fn                an `Fn` (a delegate over `object?[]` arguments)
 *   struct, enum      a C# `record` the emitter writes for the module's own declaration
 *
 * ## Option and Result
 *
 * A `Tagged` is the same shape the JavaScript, Java and Go shims use: a tag and a payload, with
 * the tags `none`, `some`, `ok` and `err`. One class covers both Option and Result, because the
 * tag already says which one a value is:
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
 * are equal), and everything else with `Equals`. `add` concatenates when either side is a
 * string, widens to `double` when either side is a `double`, and adds as `long` otherwise;
 * `div` of two longs is integer division, as Java's and C#'s `/` is. `lt`/`le`/`gt`/`ge` compare
 * numbers by value and strings ordinally.
 *
 * ## Functions
 *
 * A Setu lambda becomes an `Fn`, a delegate `object? Fn(object?[] args)`. `fn(body)` wraps a
 * lambda so the emitted expression has type `object?` everywhere; `call(callee, args...)`
 * invokes one. A named Setu function is a static method of `Program` and is called directly, so
 * `Fn` is only ever a lambda value.
 *
 * ## Errors
 *
 * `throw v` raises `SetuError(v)`, an `Exception` that carries the Setu value; `caught(e)`
 * unwraps it again for the catch clause, so a `throw "boom"` read in the catch clause is the
 * string `"boom"`. `thrown(v)` is the expression a `throw` statement hands to C#'s `throw`.
 *
 * ## Members and records
 *
 * A Setu `p.x` lowers to `member(p, "x")`, which reads a public property of the target by
 * reflection, so the emitter never has to know the static type of `p`. A struct is an emitted C#
 * `record`, whose positional parameters are public properties, so `p.x` is the record's `x`
 * property; an enum variant is a record nested in the enum's abstract record, and a variant also
 * answers the two Setu members every enum value has: `.tag` is the variant's name and `.payload`
 * the list of its components. `setMember` writes a key of an `IDictionary<string, object?>` and
 * is a run-time error on a record, because a record's properties are init-only.
 *
 * ## What the shim does not do
 *
 *   - there is no `Task` helper: an `async fn` is emitted as an `async Task<object?>` method and
 *     the shim only prints a task as `<task>`. The HIR has no `await` node, so no Setu source
 *     can await one yet;
 *   - a struct's printed form is the C# record `ToString` shape (`Point { x = 1, y = 2 }`), not
 *     the JavaScript backend's `Point { x: 1, y: 2 }`: the emitter writes a plain positional
 *     record, with no `ToString` override;
 *   - there is no list or map constructor helper: the HIR has no list-literal expression, so the
 *     only lists the shim ever sees are the payload of a variant.
 *
 * Plan: BACK-007 (C# backend), PASS-036 (code emitter), WP-089.
 */

/** The name of the runtime class in emitted C#. Emitted identifiers never take this spelling: a
 *  Setu name that would collide is renamed by `csIdent` in `emit.ts`. */
export const RUNTIME_NAME = "SetuRuntime";

/** The namespace every emitted module sits in. */
export const CS_NAMESPACE = "Setu";

/** The name of the module class of an emitted C# file: every Setu function becomes a static
 *  method of it and its `Main` runs the module's initialiser. */
export const CS_CLASS_NAME = "Program";

/** The runtime shim, as C# source, indented for the inside of `namespace Setu { ... }`. Emitted
 *  verbatim (one line per array entry) above the module class when the emitter runs with
 *  `runtime: "inline"`. */
export const CS_RUNTIME_SOURCE: string = [
  `  /// <summary>The Setu runtime shim: the helpers the emitted module calls.</summary>`,
  `  public static class ${RUNTIME_NAME}`,
  `  {`,
  `    /// <summary>A Setu function value: a delegate over any number of arguments.</summary>`,
  `    public delegate object? Fn(object?[] args);`,
  ``,
  `    /// <summary>A Setu Option or Result: a tag and one payload.</summary>`,
  `    public sealed class Tagged`,
  `    {`,
  `      public readonly string tag;`,
  `      public readonly object? payload;`,
  ``,
  `      public Tagged(string tag, object? payload)`,
  `      {`,
  `        this.tag = tag;`,
  `        this.payload = payload;`,
  `      }`,
  `    }`,
  ``,
  `    /// <summary>The exception a Setu throw raises: it carries the Setu value.</summary>`,
  `    public sealed class SetuError : Exception`,
  `    {`,
  `      public readonly object? value;`,
  ``,
  `      public SetuError(object? value) : base(show(value))`,
  `      {`,
  `        this.value = value;`,
  `      }`,
  `    }`,
  ``,
  `    public static readonly object? NONE = new Tagged("none", null);`,
  ``,
  `    /// <summary>A bare Setu print used as a value rather than called.</summary>`,
  `    public static readonly Fn PRINT = args => print(args);`,
  ``,
  `    public static object? fn(Fn body)`,
  `    {`,
  `      return body;`,
  `    }`,
  ``,
  `    public static object? call(object? callee, params object?[] args)`,
  `    {`,
  `      if (callee is Fn body) return body(args);`,
  `      throw new SetuError("not callable: " + show(callee));`,
  `    }`,
  ``,
  `    public static object? some(object? value)`,
  `    {`,
  `      return new Tagged("some", value);`,
  `    }`,
  ``,
  `    public static object? ok(object? value)`,
  `    {`,
  `      return new Tagged("ok", value);`,
  `    }`,
  ``,
  `    public static object? err(object? value)`,
  `    {`,
  `      return new Tagged("err", value);`,
  `    }`,
  ``,
  `    private static string tagOf(object? value)`,
  `    {`,
  `      return value is Tagged tagged ? tagged.tag : "none";`,
  `    }`,
  ``,
  `    private static bool present(object? value)`,
  `    {`,
  `      string tag = tagOf(value);`,
  `      return tag == "some" || tag == "ok";`,
  `    }`,
  ``,
  `    public static bool isSome(object? value)`,
  `    {`,
  `      return tagOf(value) == "some";`,
  `    }`,
  ``,
  `    public static bool isNone(object? value)`,
  `    {`,
  `      return tagOf(value) == "none";`,
  `    }`,
  ``,
  `    public static bool isOk(object? value)`,
  `    {`,
  `      return tagOf(value) == "ok";`,
  `    }`,
  ``,
  `    public static bool isErr(object? value)`,
  `    {`,
  `      return tagOf(value) == "err";`,
  `    }`,
  ``,
  `    public static object? unwrap(object? value)`,
  `    {`,
  `      if (present(value)) return ((Tagged) value!).payload;`,
  `      throw new SetuError("unwrap of " + tagOf(value));`,
  `    }`,
  ``,
  `    public static object? unwrapOr(object? value, object? fallback)`,
  `    {`,
  `      if (present(value)) return ((Tagged) value!).payload;`,
  `      return fallback;`,
  `    }`,
  ``,
  `    public static object? unwrapOrElse(object? value, object? fallback)`,
  `    {`,
  `      if (present(value)) return ((Tagged) value!).payload;`,
  `      return call(fallback);`,
  `    }`,
  ``,
  `    public static object? unwrapErr(object? value)`,
  `    {`,
  `      if (tagOf(value) == "err") return ((Tagged) value!).payload;`,
  `      throw new SetuError("unwrapErr of " + tagOf(value));`,
  `    }`,
  ``,
  `    public static object? expect(object? value, object? message)`,
  `    {`,
  `      if (present(value)) return ((Tagged) value!).payload;`,
  `      throw new SetuError(message);`,
  `    }`,
  ``,
  `    public static object? expectErr(object? value, object? message)`,
  `    {`,
  `      if (tagOf(value) == "err") return ((Tagged) value!).payload;`,
  `      throw new SetuError(message);`,
  `    }`,
  ``,
  `    public static object? choice(bool condition, Func<object?> then, Func<object?> otherwise)`,
  `    {`,
  `      return condition ? then() : otherwise();`,
  `    }`,
  ``,
  `    public static void discard(object? value)`,
  `    {`,
  `    }`,
  ``,
  `    /// <summary>The default arm of a match switch expression: no arm matched the value.</summary>`,
  `    public static object? noMatch()`,
  `    {`,
  `      throw new SetuError("match: no arm matched");`,
  `    }`,
  ``,
  `    public static Exception thrown(object? value)`,
  `    {`,
  `      if (value is SetuError error) return error;`,
  `      return new SetuError(value);`,
  `    }`,
  ``,
  `    public static object? caught(Exception error)`,
  `    {`,
  `      if (error is SetuError setu) return setu.value;`,
  `      return error.Message;`,
  `    }`,
  ``,
  `    private static bool isNumber(object? value)`,
  `    {`,
  `      return value is long || value is int || value is double || value is float;`,
  `    }`,
  ``,
  `    private static bool isFloat(object? value)`,
  `    {`,
  `      return value is double || value is float;`,
  `    }`,
  ``,
  `    private static double toDouble(object? value)`,
  `    {`,
  `      return Convert.ToDouble(value, CultureInfo.InvariantCulture);`,
  `    }`,
  ``,
  `    private static long toLong(object? value)`,
  `    {`,
  `      return Convert.ToInt64(value, CultureInfo.InvariantCulture);`,
  `    }`,
  ``,
  `    public static object? add(object? left, object? right)`,
  `    {`,
  `      if (left is string || right is string) return show(left) + show(right);`,
  `      if (isFloat(left) || isFloat(right)) return toDouble(left) + toDouble(right);`,
  `      return toLong(left) + toLong(right);`,
  `    }`,
  ``,
  `    public static object? sub(object? left, object? right)`,
  `    {`,
  `      if (isFloat(left) || isFloat(right)) return toDouble(left) - toDouble(right);`,
  `      return toLong(left) - toLong(right);`,
  `    }`,
  ``,
  `    public static object? mul(object? left, object? right)`,
  `    {`,
  `      if (isFloat(left) || isFloat(right)) return toDouble(left) * toDouble(right);`,
  `      return toLong(left) * toLong(right);`,
  `    }`,
  ``,
  `    public static object? div(object? left, object? right)`,
  `    {`,
  `      if (isFloat(left) || isFloat(right)) return toDouble(left) / toDouble(right);`,
  `      long divisor = toLong(right);`,
  `      if (divisor == 0) throw new SetuError("divide by zero");`,
  `      return toLong(left) / divisor;`,
  `    }`,
  ``,
  `    public static object? mod(object? left, object? right)`,
  `    {`,
  `      if (isFloat(left) || isFloat(right)) return toDouble(left) % toDouble(right);`,
  `      long divisor = toLong(right);`,
  `      if (divisor == 0) throw new SetuError("divide by zero");`,
  `      return toLong(left) % divisor;`,
  `    }`,
  ``,
  `    public static object? neg(object? value)`,
  `    {`,
  `      if (isFloat(value)) return -toDouble(value);`,
  `      return -toLong(value);`,
  `    }`,
  ``,
  `    private static int compare(object? left, object? right)`,
  `    {`,
  `      if (left is string first && right is string second)`,
  `      {`,
  `        return string.CompareOrdinal(first, second);`,
  `      }`,
  `      double x = toDouble(left);`,
  `      double y = toDouble(right);`,
  `      if (x < y) return -1;`,
  `      if (x > y) return 1;`,
  `      return 0;`,
  `    }`,
  ``,
  `    public static bool lt(object? left, object? right)`,
  `    {`,
  `      return compare(left, right) < 0;`,
  `    }`,
  ``,
  `    public static bool le(object? left, object? right)`,
  `    {`,
  `      return compare(left, right) <= 0;`,
  `    }`,
  ``,
  `    public static bool gt(object? left, object? right)`,
  `    {`,
  `      return compare(left, right) > 0;`,
  `    }`,
  ``,
  `    public static bool ge(object? left, object? right)`,
  `    {`,
  `      return compare(left, right) >= 0;`,
  `    }`,
  ``,
  `    public static bool truthy(object? value)`,
  `    {`,
  `      if (value == null) return false;`,
  `      if (value is bool flag) return flag;`,
  `      if (value is Tagged) return present(value);`,
  `      return true;`,
  `    }`,
  ``,
  `    public static bool eq(object? left, object? right)`,
  `    {`,
  `      if (ReferenceEquals(left, right)) return true;`,
  `      if (left == null || right == null) return false;`,
  `      if (left is Tagged x && right is Tagged y)`,
  `      {`,
  `        return x.tag == y.tag && eq(x.payload, y.payload);`,
  `      }`,
  `      if (left is IList<object?> items && right is IList<object?> others)`,
  `      {`,
  `        if (items.Count != others.Count) return false;`,
  `        for (int i = 0; i < items.Count; i += 1)`,
  `        {`,
  `          if (!eq(items[i], others[i])) return false;`,
  `        }`,
  `        return true;`,
  `      }`,
  `      if (isNumber(left) && isNumber(right)) return toDouble(left) == toDouble(right);`,
  `      return left.Equals(right);`,
  `    }`,
  ``,
  `    public static object? index(object? target, object? at)`,
  `    {`,
  `      int position = (int) toLong(at);`,
  `      if (target is string text)`,
  `      {`,
  `        if (position < 0 || position >= text.Length)`,
  `        {`,
  `          throw new SetuError("index " + position + " out of bounds for length " + text.Length);`,
  `        }`,
  `        return text[position].ToString();`,
  `      }`,
  `      if (target is IList<object?> items)`,
  `      {`,
  `        if (position < 0 || position >= items.Count)`,
  `        {`,
  `          throw new SetuError("index " + position + " out of bounds for length " + items.Count);`,
  `        }`,
  `        return items[position];`,
  `      }`,
  `      throw new SetuError("index of " + show(target));`,
  `    }`,
  ``,
  `    public static object? indexSet(object? target, object? at, object? value)`,
  `    {`,
  `      if (target is IList<object?> items)`,
  `      {`,
  `        int position = (int) toLong(at);`,
  `        if (position < 0 || position >= items.Count)`,
  `        {`,
  `          throw new SetuError("index " + position + " out of bounds for length " + items.Count);`,
  `        }`,
  `        items[position] = value;`,
  `        return value;`,
  `      }`,
  `      throw new SetuError("index assignment into " + show(target));`,
  `    }`,
  ``,
  `    /// <summary>The components of an enum variant record, in declaration order.</summary>`,
  `    private static IList<object?> payloadOf(object target)`,
  `    {`,
  `      var parts = new List<object?>();`,
  `      var properties = target.GetType().GetProperties(`,
  `          BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly);`,
  `      foreach (var property in properties) parts.Add(property.GetValue(target));`,
  `      return parts;`,
  `    }`,
  ``,
  `    public static object? member(object? target, string name)`,
  `    {`,
  `      if (target == null) throw new SetuError("no member '" + name + "' on null");`,
  `      if (target is IDictionary<string, object?> fields)`,
  `      {`,
  `        if (!fields.ContainsKey(name))`,
  `        {`,
  `          throw new SetuError("no member '" + name + "' on " + show(target));`,
  `        }`,
  `        return fields[name];`,
  `      }`,
  `      var property = target.GetType().GetProperty(name);`,
  `      if (property != null) return property.GetValue(target);`,
  `      // A variant record answers the two Setu members every enum value has.`,
  `      if (target.GetType().IsNested)`,
  `      {`,
  `        if (name == "tag") return target.GetType().Name;`,
  `        if (name == "payload") return payloadOf(target);`,
  `      }`,
  `      throw new SetuError("no member '" + name + "' on " + show(target));`,
  `    }`,
  ``,
  `    public static object? setMember(object? target, string name, object? value)`,
  `    {`,
  `      if (target is IDictionary<string, object?> fields)`,
  `      {`,
  `        fields[name] = value;`,
  `        return value;`,
  `      }`,
  `      throw new SetuError("no member '" + name + "' to assign on " + show(target));`,
  `    }`,
  ``,
  `    public static IEnumerable<object?> iterable(object? target)`,
  `    {`,
  `      if (target is string text)`,
  `      {`,
  `        foreach (char ch in text) yield return ch.ToString();`,
  `        yield break;`,
  `      }`,
  `      if (target is IEnumerable items)`,
  `      {`,
  `        foreach (var item in items) yield return item;`,
  `        yield break;`,
  `      }`,
  `      throw new SetuError("for over " + show(target));`,
  `    }`,
  ``,
  `    public static string show(object? value)`,
  `    {`,
  `      return show(value, 0);`,
  `    }`,
  ``,
  `    private static string show(object? value, int depth)`,
  `    {`,
  `      if (value == null) return "null";`,
  `      if (value is string text) return text;`,
  `      if (value is bool flag) return flag ? "true" : "false";`,
  `      if (isFloat(value))`,
  `      {`,
  `        double number = toDouble(value);`,
  `        if (!double.IsInfinity(number) && !double.IsNaN(number)`,
  `            && number == Math.Round(number) && Math.Abs(number) < 1e15)`,
  `        {`,
  `          return ((long) number).ToString(CultureInfo.InvariantCulture);`,
  `        }`,
  `        return number.ToString("R", CultureInfo.InvariantCulture);`,
  `      }`,
  `      if (value is long whole) return whole.ToString(CultureInfo.InvariantCulture);`,
  `      if (value is int small) return small.ToString(CultureInfo.InvariantCulture);`,
  `      if (value is Tagged tagged)`,
  `      {`,
  `        if (tagged.tag == "none") return "None";`,
  `        if (tagged.tag == "some") return "Some(" + show(tagged.payload, depth + 1) + ")";`,
  `        if (tagged.tag == "ok") return "Ok(" + show(tagged.payload, depth + 1) + ")";`,
  `        return "Err(" + show(tagged.payload, depth + 1) + ")";`,
  `      }`,
  `      if (value is IEnumerable items && value is not string)`,
  `      {`,
  `        var out_ = new StringBuilder("[");`,
  `        bool first = true;`,
  `        foreach (var item in items)`,
  `        {`,
  `          if (!first) out_.Append(", ");`,
  `          first = false;`,
  `          out_.Append(show(item, depth + 1));`,
  `        }`,
  `        return out_.Append("]").ToString();`,
  `      }`,
  `      if (value is Fn) return "<fn>";`,
  `      if (value is System.Threading.Tasks.Task) return "<task>";`,
  `      return value.ToString() ?? "";`,
  `    }`,
  ``,
  `    public static object? print(params object?[] args)`,
  `    {`,
  `      Console.Out.WriteLine(show(args.Length > 0 ? args[0] : NONE));`,
  `      return NONE;`,
  `    }`,
  `  }`,
].join("\n");

/** What `runtimeLines` may add to the shim. */
export interface CsRuntimeOptions {
  /** True when the module declares an `async fn`, so the emitted file needs
   *  `System.Threading.Tasks` for `Task<object?>`. The shim text itself does not change. */
  readonly tasks?: boolean;
}

/** The runtime shim's source as a list of lines, without the trailing newline. The lines are
 *  indented for the inside of `namespace Setu { ... }`. */
export function runtimeLines(_options: CsRuntimeOptions = {}): readonly string[] {
  return CS_RUNTIME_SOURCE.split("\n");
}

/** The `using` directives the emitted file needs, in the order the emitter writes them. */
export const CS_RUNTIME_IMPORTS: readonly string[] = [
  "using System;",
  "using System.Collections;",
  "using System.Collections.Generic;",
  "using System.Globalization;",
  "using System.Reflection;",
  "using System.Text;",
];

/** The `using` directive the module needs for an `async fn`: `Task<object?>`. */
export const CS_TASKS_IMPORT = "using System.Threading.Tasks;";
