/** Setu compiler — the Dart runtime shim (WP-098).
 *
 * The emitted Dart calls a handful of helpers the target does not have natively: the sealed class
 * the whole program is written in, structural equality, the arithmetic and comparison operators
 * over that value, the bounds-checked index read and write, the field read and write, the
 * iteration of a sequence, the printable form of a value and the provisional `print`. This module
 * is those helpers, as one self-contained piece of Dart source that the emitter places in the
 * emitted file (option `runtime: "inline"`, the default), so the emitted program runs on its own
 * with nothing else to install.
 *
 * Why a string and not Dart. The shim is *emitted text*, not compiler code: the compiler never
 * imports it, the emitted program does. Keeping it as a string keeps the emitted module a single
 * Dart file that `dart run module.dart` accepts on its own — no pubspec, no package, no import to
 * resolve. The shim imports nothing at all, not even dart:io.
 *
 * ## Names
 *
 * Every helper is a top-level function whose name starts with `setu`, and every class the shim
 * defines starts with `Setu`, so those are the only names the shim adds to the emitted file's
 * scope. The emitter renames any Setu name that is a Dart keyword, a name the core library
 * predeclares or a name that starts with `setu` or `Setu` (one trailing underscore), so a Setu
 * declaration can never collide with a helper. `print` is not a helper name: a Setu `print(x)`
 * call emits `setuPrint([x])`.
 *
 * ## The value model
 *
 * Dart is statically typed and the Setu type checker has not fed the backend yet (the HIR's type
 * slots hold the annotations as written), so WP-098 gives every Setu value one Dart type,
 * `SetuValue` — a `sealed class` with one `final class` per shape: `SetuNone`, `SetuSome`,
 * `SetuOk`, `SetuErr`, `SetuInt`, `SetuDouble`, `SetuBool`, `SetuText`, `SetuList`,
 * `SetuRecord`, `SetuFn` and `SetuEnum`. Every Setu binding is a `SetuValue`, every Setu function
 * is `SetuValue f(SetuValue a)`, and every operator is a helper that switches on the shape of its
 * operands. Typed emission — a Dart `int` per Setu `int`, a Dart class per Setu struct that
 * travels as itself — is the package that maps Setu types, and it replaces this erasure rather
 * than adding to it.
 *
 * The consequence a reader should know: a Setu `struct` value is a `SetuRecord` (a struct
 * declaration is emitted as a Dart class whose fields are `SetuValue`, and its `setuValue` getter
 * builds the record), a Setu list is a `List<SetuValue>` inside `SetuList`, and a record is a
 * `Map<String, SetuValue>` inside `SetuRecord` that is copied on write, so an index or field
 * assignment must write the value back (`x = setuIndexSet(x, i, v)`), which is the form the
 * emitter emits.
 *
 * ## The API
 *
 *   -- the value type --
 *   SetuValue                    SetuNone | SetuSome | SetuOk | SetuErr | SetuInt | SetuDouble |
 *                                SetuBool | SetuText | SetuList | SetuRecord | SetuFn | SetuEnum
 *
 *   -- Option and Result, construction and test --
 *   const SetuNone() is the empty Option; SetuSome(v) / SetuOk(v) / SetuErr(v) are the
 *   constructors (the emitter writes them directly)
 *   setuIsSome / setuIsNone / setuIsOk / setuIsErr
 *
 *   -- extraction (a present value, or a throw naming the tag) --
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
 *   setuIter(value)              the items a `for` loop visits
 *   setuIndex(target, i)         bounds-checked read of a text, list or record
 *   setuIndexSet(target, i, value) bounds-checked write, returned as the new value
 *   setuField(value, name) / setuFieldSet(value, name, field)
 *
 *   -- calls --
 *   setuCall(callee, args)       a call of a value that holds a closure
 *   setuArg(args, index)         the i-th argument of a call, or the empty Option
 *
 *   -- output and the unsupported paths --
 *   setuShow(value)              the printable form of a value (what `print` writes)
 *   setuPrint(values)            a provisional stand-in for the stdlib print; it takes one list
 *                                and returns the empty Option, so a `print` call is also a value
 *   setuUnsupported(name, args)  a call the emitter could not map
 *   setuMethodCall(recv, name, args)  a method the emitter could not map
 *   setuNoMatch()                a match whose arms did not cover the subject
 *   setuFail(message)            the failure every helper reports through
 *
 * ## Errors
 *
 * An accessor on an absent value and every type mismatch stop the program with a `SetuFailure`
 * whose message starts with `setu: `, thrown through `SetuRuntime.fail`, which `setuFail`
 * forwards to. Setu exceptions are values (`Result[T, E]`) and the plan maps them to Dart `throw`
 * in the package that lowers `Result`; this shim reports through the throw instead, so no
 * emitted function has to declare anything.
 *
 * Plan: BACK-016 (Dart 3 backend), WP-098.
 */

/** The prefix every helper of the runtime shim starts with. Emitted Setu names never start with
 *  it: the emitter renames such a name with a trailing underscore. */
export const RUNTIME_PREFIX = "setu";

/** The name of the sealed class the shim defines and every emitted Setu value has. */
export const SETU_VALUE_TYPE = "SetuValue";

/** The Dart spelling of the empty Option: the `SetuNone` value of the sealed class. */
export const SETU_NONE = "const SetuNone()";

/** The name of the Dart class that holds the runtime shim's failure channel and output. */
export const SETU_RUNTIME_CLASS = "SetuRuntime";

/** The runtime shim, as Dart source. Emitted verbatim (one line per array entry) when the
 *  emitter runs with `runtime: "inline"`. The text is a raw template literal, so every backslash
 *  in the Dart below is the backslash that reaches the emitted file. The Dart source spells no
 *  string interpolation, so it carries no `$` and no backtick. */
export const DART_RUNTIME_SOURCE: string = String.raw`// ---- Setu runtime shim (src/backend/dart/runtime.ts) ----

// SetuValue is the Dart form of every Setu value: a sealed class with one final class per shape.
// An Option and a Result are shapes of it, a list is SetuList, a struct value and a record are
// SetuRecord, a closure is SetuFn and an enum variant is SetuEnum.
sealed class SetuValue {
  const SetuValue();
}

final class SetuNone extends SetuValue {
  const SetuNone();
}

final class SetuSome extends SetuValue {
  final SetuValue value;
  const SetuSome(this.value);
}

final class SetuOk extends SetuValue {
  final SetuValue value;
  const SetuOk(this.value);
}

final class SetuErr extends SetuValue {
  final SetuValue value;
  const SetuErr(this.value);
}

final class SetuInt extends SetuValue {
  final int value;
  const SetuInt(this.value);
}

final class SetuDouble extends SetuValue {
  final double value;
  const SetuDouble(this.value);
}

final class SetuBool extends SetuValue {
  final bool value;
  const SetuBool(this.value);
}

final class SetuText extends SetuValue {
  final String value;
  const SetuText(this.value);
}

final class SetuList extends SetuValue {
  final List<SetuValue> items;
  const SetuList(this.items);
}

final class SetuRecord extends SetuValue {
  final Map<String, SetuValue> fields;
  const SetuRecord(this.fields);
}

final class SetuFn extends SetuValue {
  final SetuValue Function(List<SetuValue>) fn;
  const SetuFn(this.fn);
}

final class SetuEnum extends SetuValue {
  final String typeName;
  final String variant;
  const SetuEnum(this.typeName, this.variant);
}

// SetuFailure is the error every helper of the shim throws: a Setu error is a value, and a value
// the shim cannot read stops the program with a message that names what went wrong.
final class SetuFailure implements Exception {
  final String message;
  const SetuFailure(this.message);

  @override
  String toString() => message;
}

// SetuRuntime is the shim's one class: the failure channel and the program's output.
final class SetuRuntime {
  SetuRuntime._();

  static void write(String text) {
    print(text);
  }

  static Never fail(String message) {
    throw SetuFailure('setu: ' + message);
  }
}

// setuFail is the one failure path every helper reports through.
Never setuFail(String message) => SetuRuntime.fail(message);

// setuArg is the index-th argument of a call, or the empty Option when the caller passed fewer.
SetuValue setuArg(List<SetuValue> args, int index) {
  if (index < 0 || index >= args.length) {
    return const SetuNone();
  }
  return args[index];
}

// setuTruthy is the truth of a value in a condition: a condition in Setu is any value.
bool setuTruthy(SetuValue value) {
  return switch (value) {
    SetuBool(value: final flag) => flag,
    SetuNone() => false,
    SetuInt(value: final number) => number != 0,
    SetuDouble(value: final number) => number != 0,
    SetuText(value: final text) => text.isNotEmpty,
    SetuList(items: final items) => items.isNotEmpty,
    SetuRecord(fields: final fields) => fields.isNotEmpty,
    SetuSome() || SetuOk() || SetuErr() || SetuFn() || SetuEnum() => true,
  };
}

// ---- output ----------------------------------------------------------------------------------

String setuShow(SetuValue value) {
  return setuShowDepth(value, 0);
}

String setuShowDouble(double number) {
  if (number.isFinite && number == number.roundToDouble() && number.abs() < 1000000000000000) {
    return number.toInt().toString();
  }
  return number.toString();
}

String setuQuote(String text) {
  var out = '"';
  for (final rune in text.runes) {
    if (rune == 0x5C) {
      out = out + '\\';
    } else if (rune == 0x22) {
      out = out + '\"';
    } else if (rune == 0x0A) {
      out = out + '\n';
    } else if (rune == 0x0D) {
      out = out + '\r';
    } else if (rune == 0x09) {
      out = out + '\t';
    } else if (rune < 0x20 || rune == 0x7F) {
      out = out + '\\u{' + rune.toRadixString(16) + '}';
    } else {
      out = out + String.fromCharCode(rune);
    }
  }
  return out + '"';
}

String setuShowDepth(SetuValue value, int depth) {
  if (depth > 8) {
    return '...';
  }
  return switch (value) {
    SetuNone() => 'None',
    SetuSome(value: final inner) => 'Some(' + setuShowDepth(inner, depth + 1) + ')',
    SetuOk(value: final inner) => 'Ok(' + setuShowDepth(inner, depth + 1) + ')',
    SetuErr(value: final inner) => 'Err(' + setuShowDepth(inner, depth + 1) + ')',
    SetuInt(value: final number) => number.toString(),
    SetuDouble(value: final number) => setuShowDouble(number),
    SetuBool(value: final flag) => flag ? 'true' : 'false',
    SetuText(value: final text) => depth > 0 ? setuQuote(text) : text,
    SetuList(items: final items) => setuShowList(items, depth),
    SetuRecord(fields: final fields) => setuShowRecord(fields, depth),
    SetuFn() => '<fn>',
    SetuEnum(typeName: final type, variant: final variant) => type + '.' + variant,
  };
}

String setuShowList(List<SetuValue> items, int depth) {
  final parts = <String>[];
  for (final item in items) {
    parts.add(setuShowDepth(item, depth + 1));
  }
  return '[' + parts.join(', ') + ']';
}

String setuShowRecord(Map<String, SetuValue> fields, int depth) {
  final keys = fields.keys.toList()..sort();
  final parts = <String>[];
  for (final key in keys) {
    parts.add(key + ': ' + setuShowDepth(fields[key] ?? const SetuNone(), depth + 1));
  }
  return '{ ' + parts.join(', ') + ' }';
}

// setuPrint writes the printable form of each argument, one space between them, and returns the
// empty Option so that a print call is also a value.
SetuValue setuPrint(List<SetuValue> values) {
  final parts = <String>[];
  for (final value in values) {
    parts.add(setuShow(value));
  }
  SetuRuntime.write(parts.join(' '));
  return const SetuNone();
}

// ---- equality --------------------------------------------------------------------------------

bool setuEq(SetuValue left, SetuValue right) {
  return switch ((left, right)) {
    (SetuNone(), SetuNone()) => true,
    (SetuSome(value: final a), SetuSome(value: final b)) => setuEq(a, b),
    (SetuOk(value: final a), SetuOk(value: final b)) => setuEq(a, b),
    (SetuErr(value: final a), SetuErr(value: final b)) => setuEq(a, b),
    (SetuInt(value: final a), SetuInt(value: final b)) => a == b,
    (SetuInt(value: final a), SetuDouble(value: final b)) => a.toDouble() == b,
    (SetuDouble(value: final a), SetuInt(value: final b)) => a == b.toDouble(),
    (SetuDouble(value: final a), SetuDouble(value: final b)) => a == b,
    (SetuBool(value: final a), SetuBool(value: final b)) => a == b,
    (SetuText(value: final a), SetuText(value: final b)) => a == b,
    (SetuList(items: final a), SetuList(items: final b)) => setuEqList(a, b),
    (SetuRecord(fields: final a), SetuRecord(fields: final b)) => setuEqRecord(a, b),
    (SetuEnum(typeName: final at, variant: final av), SetuEnum(typeName: final bt, variant: final bv)) =>
      at == bt && av == bv,
    _ => false,
  };
}

bool setuEqList(List<SetuValue> a, List<SetuValue> b) {
  if (a.length != b.length) {
    return false;
  }
  for (var index = 0; index < a.length; index += 1) {
    if (!setuEq(a[index], b[index])) {
      return false;
    }
  }
  return true;
}

bool setuEqRecord(Map<String, SetuValue> a, Map<String, SetuValue> b) {
  if (a.length != b.length) {
    return false;
  }
  for (final entry in a.entries) {
    final other = b[entry.key];
    if (other == null) {
      return false;
    }
    if (!setuEq(entry.value, other)) {
      return false;
    }
  }
  return true;
}

// ---- arithmetic ------------------------------------------------------------------------------

SetuValue setuAdd(SetuValue left, SetuValue right) {
  return switch ((left, right)) {
    (SetuInt(value: final a), SetuInt(value: final b)) => SetuInt(a + b),
    (SetuInt(value: final a), SetuDouble(value: final b)) => SetuDouble(a.toDouble() + b),
    (SetuDouble(value: final a), SetuInt(value: final b)) => SetuDouble(a + b.toDouble()),
    (SetuDouble(value: final a), SetuDouble(value: final b)) => SetuDouble(a + b),
    (SetuText(value: final a), SetuText(value: final b)) => SetuText(a + b),
    (SetuList(items: final a), SetuList(items: final b)) => SetuList([...a, ...b]),
    _ => setuFail('cannot add ' + setuShow(left) + ' and ' + setuShow(right)),
  };
}

SetuValue setuSub(SetuValue left, SetuValue right) {
  return switch ((left, right)) {
    (SetuInt(value: final a), SetuInt(value: final b)) => SetuInt(a - b),
    (SetuInt(value: final a), SetuDouble(value: final b)) => SetuDouble(a.toDouble() - b),
    (SetuDouble(value: final a), SetuInt(value: final b)) => SetuDouble(a - b.toDouble()),
    (SetuDouble(value: final a), SetuDouble(value: final b)) => SetuDouble(a - b),
    _ => setuFail('cannot subtract ' + setuShow(right) + ' from ' + setuShow(left)),
  };
}

SetuValue setuMul(SetuValue left, SetuValue right) {
  return switch ((left, right)) {
    (SetuInt(value: final a), SetuInt(value: final b)) => SetuInt(a * b),
    (SetuInt(value: final a), SetuDouble(value: final b)) => SetuDouble(a.toDouble() * b),
    (SetuDouble(value: final a), SetuInt(value: final b)) => SetuDouble(a * b.toDouble()),
    (SetuDouble(value: final a), SetuDouble(value: final b)) => SetuDouble(a * b),
    _ => setuFail('cannot multiply ' + setuShow(left) + ' and ' + setuShow(right)),
  };
}

SetuValue setuDiv(SetuValue left, SetuValue right) {
  return switch ((left, right)) {
    (SetuInt(value: final a), SetuInt(value: final b)) =>
      b == 0 ? setuFail('division by zero') : SetuInt(a ~/ b),
    (SetuInt(value: final a), SetuDouble(value: final b)) => SetuDouble(a.toDouble() / b),
    (SetuDouble(value: final a), SetuInt(value: final b)) => SetuDouble(a / b.toDouble()),
    (SetuDouble(value: final a), SetuDouble(value: final b)) => SetuDouble(a / b),
    _ => setuFail('cannot divide ' + setuShow(left) + ' by ' + setuShow(right)),
  };
}

SetuValue setuMod(SetuValue left, SetuValue right) {
  return switch ((left, right)) {
    (SetuInt(value: final a), SetuInt(value: final b)) =>
      b == 0 ? setuFail('division by zero') : SetuInt(a % b),
    (SetuInt(value: final a), SetuDouble(value: final b)) => SetuDouble(a.toDouble() % b),
    (SetuDouble(value: final a), SetuInt(value: final b)) => SetuDouble(a % b.toDouble()),
    (SetuDouble(value: final a), SetuDouble(value: final b)) => SetuDouble(a % b),
    _ => setuFail('cannot take the remainder of ' + setuShow(left) + ' and ' + setuShow(right)),
  };
}

SetuValue setuNeg(SetuValue value) {
  return switch (value) {
    SetuInt(value: final number) => SetuInt(-number),
    SetuDouble(value: final number) => SetuDouble(-number),
    _ => setuFail('cannot negate ' + setuShow(value)),
  };
}

SetuValue setuPos(SetuValue value) {
  return switch (value) {
    SetuInt() || SetuDouble() => value,
    _ => setuFail('cannot take the sign of ' + setuShow(value)),
  };
}

SetuValue setuNot(SetuValue value) {
  return switch (value) {
    SetuBool(value: final flag) => SetuBool(!flag),
    _ => setuFail('cannot negate ' + setuShow(value)),
  };
}

// ---- comparison ------------------------------------------------------------------------------

// setuOrder is the three-way comparison of two values: -1 when the left one is smaller, 0 when
// they are equal and 1 when it is larger. The four relational helpers are read off it.
int setuOrder(SetuValue left, SetuValue right, String op) {
  return switch ((left, right)) {
    (SetuInt(value: final a), SetuInt(value: final b)) => a < b ? -1 : (a > b ? 1 : 0),
    (SetuInt(value: final a), SetuDouble(value: final b)) => setuOrderDouble(a.toDouble(), b),
    (SetuDouble(value: final a), SetuInt(value: final b)) => setuOrderDouble(a, b.toDouble()),
    (SetuDouble(value: final a), SetuDouble(value: final b)) => setuOrderDouble(a, b),
    (SetuText(value: final a), SetuText(value: final b)) => a.compareTo(b) < 0 ? -1 : (a.compareTo(b) > 0 ? 1 : 0),
    (SetuBool(value: final a), SetuBool(value: final b)) => a == b ? 0 : (a ? 1 : -1),
    _ => setuFail(op + ': cannot compare ' + setuShow(left) + ' and ' + setuShow(right)),
  };
}

int setuOrderDouble(double a, double b) {
  return a < b ? -1 : (a > b ? 1 : 0);
}

bool setuLt(SetuValue left, SetuValue right) => setuOrder(left, right, '<') < 0;

bool setuLe(SetuValue left, SetuValue right) => setuOrder(left, right, '<=') <= 0;

bool setuGt(SetuValue left, SetuValue right) => setuOrder(left, right, '>') > 0;

bool setuGe(SetuValue left, SetuValue right) => setuOrder(left, right, '>=') >= 0;

// ---- sequences and records -------------------------------------------------------------------

List<SetuValue> setuIter(SetuValue value) {
  return switch (value) {
    SetuText(value: final text) =>
      text.runes.map<SetuValue>((rune) => SetuText(String.fromCharCode(rune))).toList(),
    SetuList(items: final items) => items,
    _ => setuFail('a for loop over ' + setuShow(value)),
  };
}

SetuValue setuIndex(SetuValue target, SetuValue index) {
  return switch ((target, index)) {
    (SetuText(value: final text), SetuInt(value: final position)) => setuTextAt(text, position),
    (SetuList(items: final items), SetuInt(value: final position)) => setuItemAt(items, position),
    (SetuRecord(fields: final fields), SetuText(value: final key)) => setuFieldOf(fields, key),
    _ => setuFail('cannot index ' + setuShow(target) + ' with ' + setuShow(index)),
  };
}

SetuValue setuTextAt(String text, int position) {
  final runes = text.runes.toList();
  if (position < 0 || position >= runes.length) {
    return setuFail('index ' + position.toString() + ' out of bounds for length ' + runes.length.toString());
  }
  return SetuText(String.fromCharCode(runes[position]));
}

SetuValue setuItemAt(List<SetuValue> items, int position) {
  if (position < 0 || position >= items.length) {
    return setuFail('index ' + position.toString() + ' out of bounds for length ' + items.length.toString());
  }
  return items[position];
}

SetuValue setuFieldOf(Map<String, SetuValue> fields, String key) {
  final field = fields[key];
  if (field == null) {
    return setuFail('key ' + setuQuote(key) + ' is not in the record');
  }
  return field;
}

SetuValue setuIndexSet(SetuValue target, SetuValue index, SetuValue value) {
  return switch ((target, index)) {
    (SetuList(items: final items), SetuInt(value: final position)) => setuListSet(items, position, value),
    (SetuRecord(fields: final fields), SetuText(value: final key)) => setuRecordSet(fields, key, value),
    _ => setuFail('cannot assign to an index of ' + setuShow(target)),
  };
}

SetuValue setuListSet(List<SetuValue> items, int position, SetuValue value) {
  if (position < 0 || position >= items.length) {
    return setuFail('index ' + position.toString() + ' out of bounds for length ' + items.length.toString());
  }
  final copy = List<SetuValue>.of(items);
  copy[position] = value;
  return SetuList(copy);
}

SetuValue setuRecordSet(Map<String, SetuValue> fields, String key, SetuValue value) {
  final copy = Map<String, SetuValue>.of(fields);
  copy[key] = value;
  return SetuRecord(copy);
}

SetuValue setuField(SetuValue value, String name) {
  if (value is SetuRecord) {
    return setuFieldOf(value.fields, name);
  }
  return setuFail('field ' + setuQuote(name) + ' of ' + setuShow(value));
}

SetuValue setuFieldSet(SetuValue value, String name, SetuValue field) {
  if (value is SetuRecord) {
    return setuRecordSet(value.fields, name, field);
  }
  return setuFail('field ' + setuQuote(name) + ' of ' + setuShow(value));
}

// ---- Option and Result -----------------------------------------------------------------------

SetuValue setuUnwrap(SetuValue value) {
  return switch (value) {
    SetuSome(value: final inner) => inner,
    SetuOk(value: final inner) => inner,
    SetuNone() => setuFail('unwrap on None'),
    SetuErr(value: final error) => setuFail('unwrap on Err(' + setuShow(error) + ')'),
    _ => setuFail('unwrap on ' + setuShow(value)),
  };
}

SetuValue setuUnwrapOr(SetuValue value, SetuValue fallback) {
  return switch (value) {
    SetuSome(value: final inner) => inner,
    SetuOk(value: final inner) => inner,
    _ => fallback,
  };
}

SetuValue setuUnwrapOrElse(SetuValue value, SetuValue thunk) {
  return switch (value) {
    SetuSome(value: final inner) => inner,
    SetuOk(value: final inner) => inner,
    _ => setuCall(thunk, const <SetuValue>[]),
  };
}

SetuValue setuUnwrapErr(SetuValue value) {
  return switch (value) {
    SetuErr(value: final error) => error,
    SetuOk() => setuFail('unwrapErr on Ok(...)'),
    _ => setuFail('unwrapErr on ' + setuShow(value)),
  };
}

SetuValue setuExpect(SetuValue value, SetuValue message) {
  return switch (value) {
    SetuSome(value: final inner) => inner,
    SetuOk(value: final inner) => inner,
    _ => setuFail('expect: ' + setuShow(message)),
  };
}

SetuValue setuIsSome(SetuValue value) => SetuBool(value is SetuSome);

SetuValue setuIsNone(SetuValue value) => SetuBool(value is SetuNone);

SetuValue setuIsOk(SetuValue value) => SetuBool(value is SetuOk);

SetuValue setuIsErr(SetuValue value) => SetuBool(value is SetuErr);

// ---- calls and the unsupported paths ---------------------------------------------------------

SetuValue setuCall(SetuValue callee, List<SetuValue> args) {
  if (callee is SetuFn) {
    return callee.fn(args);
  }
  return setuFail('cannot call ' + setuShow(callee));
}

SetuValue setuUnsupported(String name, List<SetuValue> args) {
  return setuFail('the Dart backend does not map a call to ' + setuQuote(name));
}

SetuValue setuMethodCall(SetuValue receiver, String name, List<SetuValue> args) {
  return setuFail('the Dart backend does not map the method ' + setuQuote(name) + ' on ' + setuShow(receiver));
}

SetuValue setuNoMatch() {
  return setuFail('no match arm matched');
}`;

/** The runtime shim's source as a list of lines, without a trailing newline. */
export function runtimeLines(): readonly string[] {
  return DART_RUNTIME_SOURCE.split("\n");
}
