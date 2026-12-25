/** Setu compiler — the Zig runtime shim (WP-099).
 *
 * The emitted Zig calls a handful of helpers the target does not have natively: the tagged union
 * the whole program is written in, the constructors of that union, structural equality, the
 * arithmetic and comparison operators over it, the bounds-checked index read and write, the field
 * read and write, the iteration of a sequence, the printable form of a value and a provisional
 * `print`. This module is those helpers, as one self-contained piece of Zig source that the
 * emitter places in the emitted file (option `runtime: "inline"`, the default), so the emitted
 * program is one `.zig` file that `zig build-exe module.zig` accepts on its own — no package, no
 * `build.zig`, no import but `std`.
 *
 * Why a string and not Zig. The shim is *emitted text*, not compiler code: the compiler never
 * imports it, the emitted program does. Keeping it as a string keeps the emitted module a single
 * Zig file.
 *
 * ## Names
 *
 * Every helper is a top-level function whose name starts with `setu`, the empty Option is the
 * constant `setuNone`, and every type the shim defines starts with `Setu`. Those are the only
 * names the shim adds to the emitted file's scope. The emitter renames any Setu name that is a
 * Zig keyword, a Zig builtin type, a name the emitted file binds or a name that starts with
 * `setu` or `Setu` (one trailing underscore), so a Setu declaration can never collide with a
 * helper. `print` is not a helper name: a Setu `print(x)` call emits `setuPrint(&.{x})`.
 *
 * ## The value model: one tagged union, `SetuValue`
 *
 * Zig is statically typed and the Setu type checker has not fed the backend yet (the HIR's type
 * slots hold the annotations as written, and a lambda parameter's slot is `null`), so WP-099
 * gives every Setu value one Zig type, `SetuValue`: a `union(enum)` of the shim with one field
 * per shape — `none`, `some`, `ok`, `err`, `int`, `double`, `boolean`, `text`, `list`, `record`,
 * `function` and `variant`. Every Setu binding is a `SetuValue`, every Setu function is
 * `fn f(a: SetuValue) SetuValue`, and every operator is a helper that switches on the shape of
 * its operands. Typed emission — a Zig `i64` per Setu `int`, a Zig struct per Setu struct that
 * travels as itself — is the package that maps Setu types, and it replaces this erasure rather
 * than adding to it.
 *
 * The consequence a reader should know: a Setu `struct` value is a `record` (a list of
 * name/value pairs), a Setu list is a slice inside `list`, and a record is copied on write, so an
 * index or field assignment must write the value back (`x = setuFieldSet(x, "x", v)`), which is
 * the form the emitter emits.
 *
 * ## Allocation
 *
 * The shim allocates the shapes that hold something the source wrote: the payload of a `some`,
 * `ok` or `err`, the field list of a record, the items of a list, a closure's environment and
 * the printable form of a value. It uses `std.heap.page_allocator` and nothing else — no
 * allocator is threaded through the emitted functions, so a Setu function keeps the plain
 * `fn f(a: SetuValue) SetuValue` signature. A bump arena and an explicit allocator parameter are
 * the package that maps Setu's memory model, and they replace this shim's allocator rather than
 * adding to it.
 *
 * ## The API
 *
 *   -- the value type --
 *   SetuValue                    none | some | ok | err | int | double | boolean | text | list |
 *                                record | function | variant
 *
 *   -- construction --
 *   setuNone                     the empty Option (a constant)
 *   setuSome(v) / setuOk(v) / setuErr(v) / setuInt(n) / setuDouble(x) / setuBool(b) /
 *   setuText(s) / setuListValue(items) / setuRecord(fields) / setuVariant(type, name, code) /
 *   setuFnValue(arity, env, call)
 *
 *   -- Option and Result, test --
 *   setuIsSome / setuIsNone / setuIsOk / setuIsErr
 *
 *   -- extraction (a present value, or a failure naming the tag) --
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
 *   setuIter(value)              the `SetuIter` a `for` loop walks with `.next()`
 *   setuIndex(target, i)         bounds-checked read of a text, list or record
 *   setuIndexSet(target, i, value) bounds-checked write, returned as the new value
 *   setuField(value, name) / setuFieldSet(value, name, field)
 *   setuVariantCode(value)       the code of an enum variant, or -1
 *
 *   -- calls and closures --
 *   setuCall(callee, args)       a call of a value that holds a closure
 *   setuArg(args, index)         the i-th argument of a call, or the empty Option
 *   setuEnv(values)              the captured values of a closure
 *
 *   -- output and the unsupported paths --
 *   setuShow(value)              the printable form of a value (what `print` writes)
 *   setuPrint(values)            a provisional stand-in for the stdlib print; it takes one slice
 *                                and returns the empty Option, so a `print` call is also a value
 *   setuUnsupported(name)        a call the emitter could not map
 *   setuMethodCall(recv, name)   a method the emitter could not map
 *   setuNoMatch()                a match whose arms did not cover the subject
 *   setuFail(message)            the failure every helper reports through
 *
 * ## Errors
 *
 * An accessor on an absent value, an operator on the wrong shapes and an out-of-range index stop
 * the program with `setuFail`, which writes `setu: <message>` to standard error and exits with
 * status 1. Setu exceptions are values (`Result[T, E]`) and the plan maps them to Zig error
 * unions in the package that lowers `Result`; this shim reports through the exit instead, so no
 * emitted function has to carry an error set.
 *
 * ## Not in this package
 *
 * An `i64` overflow and a division by zero: the first panics in Zig's safe modes (the shim does
 * not widen `int` to a big integer), the second stops the program through `setuFail`.
 *
 * Plan: BACK-017 (Zig 0.13 backend), WP-099.
 */

/** The prefix every helper of the runtime shim starts with. Emitted Setu names never start with
 *  it: the emitter renames such a name with a trailing underscore. */
export const RUNTIME_PREFIX = "setu";

/** The name of the tagged union the shim defines and every emitted Setu value has. */
export const SETU_VALUE_TYPE = "SetuValue";

/** The Zig spelling of the empty Option: the constant the shim defines. */
export const SETU_NONE = "setuNone";

/** The runtime shim, as Zig source. Emitted verbatim (one line per array entry) when the emitter
 *  runs with `runtime: "inline"`. The text is a raw template literal, so every backslash in the
 *  Zig below is the backslash that reaches the emitted file. The Zig source spells no string
 *  interpolation, so it carries no `$` and no backtick. The file's `const std = @import("std");`
 *  is written by the emitter in its header, not here. */
export const ZIG_RUNTIME_SOURCE: string = String.raw`// ---- Setu runtime shim (src/backend/zig/runtime.ts) ----

// The allocator the shim uses for the shapes that hold something the source wrote: the payload
// of a some, ok or err, a record's fields, a list's items, a closure's environment and the
// printable form of a value. Nothing else in the emitted file allocates.
const setu_allocator = std.heap.page_allocator;

// SetuValue is the Zig form of every Setu value: a tagged union with one field per shape.
const SetuValue = union(enum) {
    none: void,
    some: *SetuValue,
    ok: *SetuValue,
    err: *SetuValue,
    int: i64,
    double: f64,
    boolean: bool,
    text: []const u8,
    list: *SetuList,
    record: *SetuRecord,
    function: *SetuFn,
    variant: SetuVariant,
};

// SetuList is a Setu list: the items in order.
const SetuList = struct {
    items: []SetuValue,
};

// SetuField is one field of a Setu record: the field's name and its value.
const SetuField = struct {
    name: []const u8,
    value: SetuValue,
};

// SetuRecord is a Setu record, and a Setu struct value: the fields in declaration order.
const SetuRecord = struct {
    fields: []SetuField,
};

// SetuVariant is an enum variant: the enum's name, the variant's name and the variant's code,
// which is its position in the enum declaration (what a Zig switch dispatches on).
const SetuVariant = struct {
    type_name: []const u8,
    name: []const u8,
    code: i64,
};

// SetuFn is a Setu closure: the arguments it takes, the values it captured from the scope it was
// written in, and the top-level Zig function that is its body. A closure is a lifted function of
// the emitted module, so no Zig closure is needed and none is created.
const SetuFn = struct {
    arity: usize,
    env: []const SetuValue,
    call: *const fn (env: []const SetuValue, args: []const SetuValue) SetuValue,
};

// setuFail is the one failure path: it writes "setu: <message>" to standard error and exits with
// status 1. A value the shim cannot read stops the program instead of producing a wrong one.
fn setuFail(message: []const u8) noreturn {
    std.io.getStdErr().writer().print("setu: {s}\n", .{message}) catch {};
    std.process.exit(1);
}

// setuFailOp reports a binary operation on two values of the wrong shapes.
fn setuFailOp(op: []const u8, left: SetuValue, right: SetuValue) noreturn {
    var buffer: [160]u8 = undefined;
    const message = std.fmt.bufPrint(&buffer, "cannot apply {s} to {s} and {s}", .{ op, setuTag(left), setuTag(right) }) catch "type mismatch";
    setuFail(message);
}

// setuFailUnary reports a unary operation on a value of the wrong shape.
fn setuFailUnary(op: []const u8, value: SetuValue) noreturn {
    var buffer: [120]u8 = undefined;
    const message = std.fmt.bufPrint(&buffer, "cannot apply {s} to {s}", .{ op, setuTag(value) }) catch "type mismatch";
    setuFail(message);
}

// setuNew allocates one value of type T and stores the value in it.
fn setuNew(comptime T: type, value: T) *T {
    const pointer = setu_allocator.create(T) catch setuFail("out of memory");
    pointer.* = value;
    return pointer;
}

// setuCopy allocates a slice of T and copies the values into it.
fn setuCopy(comptime T: type, values: []const T) []T {
    const out = setu_allocator.alloc(T, values.len) catch setuFail("out of memory");
    for (values, 0..) |value, index| out[index] = value;
    return out;
}

// setuTag is the name of a value's shape, for an error message.
fn setuTag(value: SetuValue) []const u8 {
    return switch (value) {
        .none => "None",
        .some => "Some",
        .ok => "Ok",
        .err => "Err",
        .int => "int",
        .double => "float",
        .boolean => "bool",
        .text => "text",
        .list => "list",
        .record => "record",
        .function => "fn",
        .variant => "enum",
    };
}

// ---- construction --------------------------------------------------------------------------

// setuNone is the empty Option: the value of the literal none and of a bare None.
const setuNone: SetuValue = SetuValue{ .none = {} };

fn setuInt(value: i64) SetuValue {
    return SetuValue{ .int = value };
}

fn setuDouble(value: f64) SetuValue {
    return SetuValue{ .double = value };
}

fn setuBool(value: bool) SetuValue {
    return SetuValue{ .boolean = value };
}

fn setuText(value: []const u8) SetuValue {
    return SetuValue{ .text = value };
}

fn setuSome(value: SetuValue) SetuValue {
    return SetuValue{ .some = setuNew(SetuValue, value) };
}

fn setuOk(value: SetuValue) SetuValue {
    return SetuValue{ .ok = setuNew(SetuValue, value) };
}

fn setuErr(value: SetuValue) SetuValue {
    return SetuValue{ .err = setuNew(SetuValue, value) };
}

fn setuListValue(items: []const SetuValue) SetuValue {
    return SetuValue{ .list = setuNew(SetuList, SetuList{ .items = setuCopy(SetuValue, items) }) };
}

fn setuRecord(fields: []const SetuField) SetuValue {
    return SetuValue{ .record = setuNew(SetuRecord, SetuRecord{ .fields = setuCopy(SetuField, fields) }) };
}

fn setuVariant(type_name: []const u8, name: []const u8, code: i64) SetuValue {
    return SetuValue{ .variant = SetuVariant{ .type_name = type_name, .name = name, .code = code } };
}

fn setuFnValue(arity: usize, env: []const SetuValue, call: *const fn (env: []const SetuValue, args: []const SetuValue) SetuValue) SetuValue {
    return SetuValue{ .function = setuNew(SetuFn, SetuFn{ .arity = arity, .env = env, .call = call }) };
}

// setuEnv is the environment of a closure: a copy of the values the closure captured.
fn setuEnv(values: []const SetuValue) []const SetuValue {
    return setuCopy(SetuValue, values);
}

// setuArg is the index-th argument of a call, or the empty Option when the caller passed fewer.
fn setuArg(args: []const SetuValue, index: usize) SetuValue {
    if (index >= args.len) return setuNone;
    return args[index];
}

// setuVariantCode is the code of an enum variant, or -1 when the value is not a variant.
fn setuVariantCode(value: SetuValue) i64 {
    return switch (value) {
        .variant => |variant| variant.code,
        else => -1,
    };
}

// ---- truth and equality --------------------------------------------------------------------

// setuTruthy is the truth of a value in a condition: a condition in Setu is any value.
fn setuTruthy(value: SetuValue) bool {
    return switch (value) {
        .boolean => |flag| flag,
        .none => false,
        .int => |number| number != 0,
        .double => |number| number != 0,
        .text => |text| text.len != 0,
        .list => |list| list.items.len != 0,
        .record => |record| record.fields.len != 0,
        .some, .ok, .err, .function, .variant => true,
    };
}

// setuIsNumber is true for the two numeric shapes.
fn setuIsNumber(value: SetuValue) bool {
    return switch (value) {
        .int, .double => true,
        else => false,
    };
}

// setuNumber reads a numeric value as a float, for a comparison of an int with a float.
fn setuNumber(value: SetuValue) f64 {
    return switch (value) {
        .int => |number| @as(f64, @floatFromInt(number)),
        .double => |number| number,
        else => setuFailUnary("as a number", value),
    };
}

// setuEq is structural equality: the value of Setu's ==.
fn setuEq(left: SetuValue, right: SetuValue) bool {
    if (setuIsNumber(left) and setuIsNumber(right)) return setuNumber(left) == setuNumber(right);
    switch (left) {
        .none => return switch (right) {
            .none => true,
            else => false,
        },
        .boolean => |flag| return switch (right) {
            .boolean => |other| flag == other,
            else => false,
        },
        .text => |text| return switch (right) {
            .text => |other| std.mem.eql(u8, text, other),
            else => false,
        },
        .some => |inner| return switch (right) {
            .some => |other| setuEq(inner.*, other.*),
            else => false,
        },
        .ok => |inner| return switch (right) {
            .ok => |other| setuEq(inner.*, other.*),
            else => false,
        },
        .err => |inner| return switch (right) {
            .err => |other| setuEq(inner.*, other.*),
            else => false,
        },
        .list => |list| return switch (right) {
            .list => |other| setuEqList(list.items, other.items),
            else => false,
        },
        .record => |record| return switch (right) {
            .record => |other| setuEqRecord(record.fields, other.fields),
            else => false,
        },
        .variant => |variant| return switch (right) {
            .variant => |other| std.mem.eql(u8, variant.type_name, other.type_name) and std.mem.eql(u8, variant.name, other.name),
            else => false,
        },
        .function => return false,
        .int, .double => return false,
    }
}

fn setuEqList(a: []const SetuValue, b: []const SetuValue) bool {
    if (a.len != b.len) return false;
    for (a, 0..) |item, index| {
        if (!setuEq(item, b[index])) return false;
    }
    return true;
}

fn setuEqRecord(a: []const SetuField, b: []const SetuField) bool {
    if (a.len != b.len) return false;
    for (a) |field| {
        var found = false;
        for (b) |other| {
            if (std.mem.eql(u8, field.name, other.name)) {
                if (!setuEq(field.value, other.value)) return false;
                found = true;
                break;
            }
        }
        if (!found) return false;
    }
    return true;
}

// ---- arithmetic ----------------------------------------------------------------------------

// setuConcat joins two texts into a new one.
fn setuConcat(left: []const u8, right: []const u8) []const u8 {
    const out = setu_allocator.alloc(u8, left.len + right.len) catch setuFail("out of memory");
    @memcpy(out[0..left.len], left);
    @memcpy(out[left.len..], right);
    return out;
}

fn setuAdd(left: SetuValue, right: SetuValue) SetuValue {
    switch (left) {
        .text => |a| switch (right) {
            .text => |b| return setuText(setuConcat(a, b)),
            else => return setuFailOp("+", left, right),
        },
        .int => |a| switch (right) {
            .int => |b| return setuInt(a + b),
            .double => |b| return setuDouble(@as(f64, @floatFromInt(a)) + b),
            else => return setuFailOp("+", left, right),
        },
        .double => |a| switch (right) {
            .int => |b| return setuDouble(a + @as(f64, @floatFromInt(b))),
            .double => |b| return setuDouble(a + b),
            else => return setuFailOp("+", left, right),
        },
        else => return setuFailOp("+", left, right),
    }
}

fn setuSub(left: SetuValue, right: SetuValue) SetuValue {
    switch (left) {
        .int => |a| switch (right) {
            .int => |b| return setuInt(a - b),
            .double => |b| return setuDouble(@as(f64, @floatFromInt(a)) - b),
            else => return setuFailOp("-", left, right),
        },
        .double => |a| switch (right) {
            .int => |b| return setuDouble(a - @as(f64, @floatFromInt(b))),
            .double => |b| return setuDouble(a - b),
            else => return setuFailOp("-", left, right),
        },
        else => return setuFailOp("-", left, right),
    }
}

fn setuMul(left: SetuValue, right: SetuValue) SetuValue {
    switch (left) {
        .int => |a| switch (right) {
            .int => |b| return setuInt(a * b),
            .double => |b| return setuDouble(@as(f64, @floatFromInt(a)) * b),
            else => return setuFailOp("*", left, right),
        },
        .double => |a| switch (right) {
            .int => |b| return setuDouble(a * @as(f64, @floatFromInt(b))),
            .double => |b| return setuDouble(a * b),
            else => return setuFailOp("*", left, right),
        },
        else => return setuFailOp("*", left, right),
    }
}

// setuDiv is division: two ints give the truncated quotient, which is what Setu's / means.
fn setuDiv(left: SetuValue, right: SetuValue) SetuValue {
    switch (left) {
        .int => |a| switch (right) {
            .int => |b| {
                if (b == 0) return setuFail("division by zero");
                return setuInt(@divTrunc(a, b));
            },
            .double => |b| {
                if (b == 0) return setuFail("division by zero");
                return setuDouble(@as(f64, @floatFromInt(a)) / b);
            },
            else => return setuFailOp("/", left, right),
        },
        .double => |a| switch (right) {
            .int => |b| {
                if (b == 0) return setuFail("division by zero");
                return setuDouble(a / @as(f64, @floatFromInt(b)));
            },
            .double => |b| {
                if (b == 0) return setuFail("division by zero");
                return setuDouble(a / b);
            },
            else => return setuFailOp("/", left, right),
        },
        else => return setuFailOp("/", left, right),
    }
}

// setuMod is the remainder of two ints.
fn setuMod(left: SetuValue, right: SetuValue) SetuValue {
    switch (left) {
        .int => |a| switch (right) {
            .int => |b| {
                if (b == 0) return setuFail("remainder by zero");
                return setuInt(@rem(a, b));
            },
            else => return setuFailOp("%", left, right),
        },
        else => return setuFailOp("%", left, right),
    }
}

fn setuNeg(value: SetuValue) SetuValue {
    switch (value) {
        .int => |number| return setuInt(-number),
        .double => |number| return setuDouble(-number),
        else => return setuFailUnary("-", value),
    }
}

fn setuPos(value: SetuValue) SetuValue {
    switch (value) {
        .int, .double => return value,
        else => return setuFailUnary("+", value),
    }
}

fn setuNot(value: SetuValue) SetuValue {
    return setuBool(!setuTruthy(value));
}

// ---- comparison ----------------------------------------------------------------------------

// setuOrder is the three-way comparison of two values: -1 when the left one is smaller, 0 when
// they are equal and 1 when it is larger. The four relational helpers are read off it.
fn setuOrder(left: SetuValue, right: SetuValue, op: []const u8) i8 {
    switch (left) {
        .int => |a| switch (right) {
            .int => |b| {
                if (a < b) return -1;
                if (a > b) return 1;
                return 0;
            },
            .double => |b| return setuOrderFloat(@as(f64, @floatFromInt(a)), b),
            else => return setuFailOp(op, left, right),
        },
        .double => |a| switch (right) {
            .int => |b| return setuOrderFloat(a, @as(f64, @floatFromInt(b))),
            .double => |b| return setuOrderFloat(a, b),
            else => return setuFailOp(op, left, right),
        },
        .text => |a| switch (right) {
            .text => |b| {
                switch (std.mem.order(u8, a, b)) {
                    .lt => return -1,
                    .eq => return 0,
                    .gt => return 1,
                }
            },
            else => return setuFailOp(op, left, right),
        },
        else => return setuFailOp(op, left, right),
    }
}

fn setuOrderFloat(a: f64, b: f64) i8 {
    if (a < b) return -1;
    if (a > b) return 1;
    return 0;
}

fn setuLt(left: SetuValue, right: SetuValue) bool {
    return setuOrder(left, right, "<") < 0;
}

fn setuLe(left: SetuValue, right: SetuValue) bool {
    return setuOrder(left, right, "<=") <= 0;
}

fn setuGt(left: SetuValue, right: SetuValue) bool {
    return setuOrder(left, right, ">") > 0;
}

fn setuGe(left: SetuValue, right: SetuValue) bool {
    return setuOrder(left, right, ">=") >= 0;
}

// ---- sequences and records -----------------------------------------------------------------

// SetuIter is the cursor a for loop walks: the value it walks and how far it has got.
const SetuIter = struct {
    value: SetuValue,
    index: usize,

    fn next(self: *SetuIter) ?SetuValue {
        switch (self.value) {
            .text => |text| {
                if (self.index >= text.len) return null;
                const start = self.index;
                self.index += 1;
                return setuText(text[start..self.index]);
            },
            .list => |list| {
                if (self.index >= list.items.len) return null;
                const item = list.items[self.index];
                self.index += 1;
                return item;
            },
            .record => |record| {
                if (self.index >= record.fields.len) return null;
                const field = record.fields[self.index];
                self.index += 1;
                return setuText(field.name);
            },
            else => return setuFail("cannot iterate over a value that is not a text, a list or a record"),
        }
    }
};

fn setuIter(value: SetuValue) SetuIter {
    return SetuIter{ .value = value, .index = 0 };
}

fn setuIndex(target: SetuValue, index: SetuValue) SetuValue {
    switch (target) {
        .text => |text| switch (index) {
            .int => |position| {
                if (position < 0) return setuFail("index out of range");
                const start = std.math.cast(usize, position) orelse return setuFail("index out of range");
                if (start >= text.len) return setuFail("index out of range");
                return setuText(text[start .. start + 1]);
            },
            else => return setuFail("a text is indexed by an int"),
        },
        .list => |list| switch (index) {
            .int => |position| {
                if (position < 0) return setuFail("index out of range");
                const at = std.math.cast(usize, position) orelse return setuFail("index out of range");
                if (at >= list.items.len) return setuFail("index out of range");
                return list.items[at];
            },
            else => return setuFail("a list is indexed by an int"),
        },
        .record => |record| switch (index) {
            .text => |key| {
                for (record.fields) |field| {
                    if (std.mem.eql(u8, field.name, key)) return field.value;
                }
                return setuFail("no such field");
            },
            else => return setuFail("a record is indexed by a text"),
        },
        else => return setuFail("cannot index this value"),
    }
}

// setuIndexSet is the write form of setuIndex: it returns a copy of the target with the position
// changed, because a list and a record are copied on write.
fn setuIndexSet(target: SetuValue, index: SetuValue, value: SetuValue) SetuValue {
    switch (target) {
        .list => |list| switch (index) {
            .int => |position| {
                if (position < 0) return setuFail("index out of range");
                const at = std.math.cast(usize, position) orelse return setuFail("index out of range");
                if (at >= list.items.len) return setuFail("index out of range");
                const items = setuCopy(SetuValue, list.items);
                items[at] = value;
                return setuListValue(items);
            },
            else => return setuFail("a list is indexed by an int"),
        },
        .record => |record| switch (index) {
            .text => |key| {
                const fields = setuCopy(SetuField, record.fields);
                for (fields) |*field| {
                    if (std.mem.eql(u8, field.name, key)) {
                        field.value = value;
                        return setuRecord(fields);
                    }
                }
                return setuFail("no such field");
            },
            else => return setuFail("a record is indexed by a text"),
        },
        else => return setuFail("cannot assign to an index of this value"),
    }
}

fn setuField(value: SetuValue, name: []const u8) SetuValue {
    switch (value) {
        .record => |record| {
            for (record.fields) |field| {
                if (std.mem.eql(u8, field.name, name)) return field.value;
            }
            return setuFail("no such field");
        },
        else => return setuFail("only a record has fields"),
    }
}

fn setuFieldSet(value: SetuValue, name: []const u8, new_value: SetuValue) SetuValue {
    switch (value) {
        .record => |record| {
            const fields = setuCopy(SetuField, record.fields);
            for (fields) |*field| {
                if (std.mem.eql(u8, field.name, name)) {
                    field.value = new_value;
                    return setuRecord(fields);
                }
            }
            return setuFail("no such field");
        },
        else => return setuFail("only a record has fields"),
    }
}

// ---- Option and Result ---------------------------------------------------------------------

fn setuUnwrap(value: SetuValue) SetuValue {
    switch (value) {
        .some => |inner| return inner.*,
        .ok => |inner| return inner.*,
        .none => return setuFail("unwrap on None"),
        .err => return setuFail("unwrap on Err"),
        else => return setuFail("unwrap on a value that is not an Option or a Result"),
    }
}

fn setuUnwrapOr(value: SetuValue, fallback: SetuValue) SetuValue {
    switch (value) {
        .some => |inner| return inner.*,
        .ok => |inner| return inner.*,
        else => return fallback,
    }
}

fn setuUnwrapOrElse(value: SetuValue, thunk: SetuValue) SetuValue {
    switch (value) {
        .some => |inner| return inner.*,
        .ok => |inner| return inner.*,
        else => return setuCall(thunk, &.{}),
    }
}

fn setuUnwrapErr(value: SetuValue) SetuValue {
    switch (value) {
        .err => |inner| return inner.*,
        .ok => return setuFail("unwrapErr on Ok"),
        else => return setuFail("unwrapErr on a value that is not a Result"),
    }
}

fn setuExpect(value: SetuValue, message: SetuValue) SetuValue {
    switch (value) {
        .some => |inner| return inner.*,
        .ok => |inner| return inner.*,
        else => {
            var buffer: [200]u8 = undefined;
            const text = std.fmt.bufPrint(&buffer, "expect: {s}", .{setuShow(message)}) catch "expect failed";
            return setuFail(text);
        },
    }
}

fn setuIsSome(value: SetuValue) SetuValue {
    return switch (value) {
        .some => setuBool(true),
        else => setuBool(false),
    };
}

fn setuIsNone(value: SetuValue) SetuValue {
    return switch (value) {
        .none => setuBool(true),
        else => setuBool(false),
    };
}

fn setuIsOk(value: SetuValue) SetuValue {
    return switch (value) {
        .ok => setuBool(true),
        else => setuBool(false),
    };
}

fn setuIsErr(value: SetuValue) SetuValue {
    return switch (value) {
        .err => setuBool(true),
        else => setuBool(false),
    };
}

// ---- output --------------------------------------------------------------------------------

// setuShow is the printable form of a value: what print writes.
fn setuShow(value: SetuValue) []const u8 {
    var out = std.ArrayList(u8).init(setu_allocator);
    setuShowInto(value, out.writer(), 0) catch setuFail("out of memory");
    return out.toOwnedSlice() catch setuFail("out of memory");
}

fn setuShowInto(value: SetuValue, writer: anytype, depth: usize) !void {
    if (depth > 8) {
        try writer.writeAll("...");
        return;
    }
    switch (value) {
        .none => try writer.writeAll("None"),
        .some => |inner| {
            try writer.writeAll("Some(");
            try setuShowInto(inner.*, writer, depth + 1);
            try writer.writeAll(")");
        },
        .ok => |inner| {
            try writer.writeAll("Ok(");
            try setuShowInto(inner.*, writer, depth + 1);
            try writer.writeAll(")");
        },
        .err => |inner| {
            try writer.writeAll("Err(");
            try setuShowInto(inner.*, writer, depth + 1);
            try writer.writeAll(")");
        },
        .int => |number| try writer.print("{d}", .{number}),
        .double => |number| try writer.print("{d}", .{number}),
        .boolean => |flag| try writer.writeAll(if (flag) "true" else "false"),
        .text => |text| {
            try writer.writeAll("\"");
            try writer.writeAll(text);
            try writer.writeAll("\"");
        },
        .list => |list| {
            try writer.writeAll("[");
            for (list.items, 0..) |item, index| {
                if (index > 0) try writer.writeAll(", ");
                try setuShowInto(item, writer, depth + 1);
            }
            try writer.writeAll("]");
        },
        .record => |record| {
            try writer.writeAll("{");
            for (record.fields, 0..) |field, index| {
                if (index > 0) try writer.writeAll(", ");
                try writer.print("{s}: ", .{field.name});
                try setuShowInto(field.value, writer, depth + 1);
            }
            try writer.writeAll("}");
        },
        .function => try writer.writeAll("<fn>"),
        .variant => |variant| try writer.print("{s}.{s}", .{ variant.type_name, variant.name }),
    }
}

// setuPrint writes the printable form of each argument, one space between them, and returns the
// empty Option so that a print call is also a value.
fn setuPrint(values: []const SetuValue) SetuValue {
    const stdout = std.io.getStdOut().writer();
    for (values, 0..) |value, index| {
        if (index > 0) stdout.writeAll(" ") catch setuFail("cannot write output");
        stdout.writeAll(setuShow(value)) catch setuFail("cannot write output");
    }
    stdout.writeAll("\n") catch setuFail("cannot write output");
    return setuNone;
}

// ---- calls and the unsupported paths -------------------------------------------------------

fn setuCall(callee: SetuValue, args: []const SetuValue) SetuValue {
    switch (callee) {
        .function => |function| return function.call(function.env, args),
        else => return setuFail("cannot call a value that is not a function"),
    }
}

fn setuUnsupported(name: []const u8) SetuValue {
    var buffer: [200]u8 = undefined;
    const message = std.fmt.bufPrint(&buffer, "the Zig backend does not map a call to {s}", .{name}) catch "the Zig backend does not map this call";
    return setuFail(message);
}

fn setuMethodCall(receiver: SetuValue, name: []const u8) SetuValue {
    var buffer: [240]u8 = undefined;
    const message = std.fmt.bufPrint(&buffer, "the Zig backend does not map the method {s} on {s}", .{ name, setuShow(receiver) }) catch "the Zig backend does not map this method";
    return setuFail(message);
}

fn setuNoMatch() SetuValue {
    return setuFail("no match arm matched");
}`;

/** The runtime shim's source as a list of lines, without a trailing newline. */
export function runtimeLines(): readonly string[] {
  return ZIG_RUNTIME_SOURCE.split("\n");
}
