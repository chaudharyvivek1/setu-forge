/** Setu compiler — the Lua 5.4 runtime shim (WP-097).
 *
 * The emitted Lua calls a handful of helpers the target does not have natively: the Option and
 * Result constructors and their accessors, structural equality, the arithmetic and comparison
 * operators, the bounds-checked index read and write, the field read and write, the iteration of
 * a sequence, the printable form of a value and the provisional `print`. This module is those
 * helpers, as one self-contained piece of Lua source that the emitter places in the emitted file
 * (option `runtime: "inline"`, the default), so the emitted program runs on its own with nothing
 * else to install.
 *
 * Why a string and not Lua. The shim is *emitted text*, not compiler code: the compiler never
 * runs it, the emitted program does. Keeping it as a string keeps the emitted module one Lua
 * chunk that `lua module.lua` runs on its own — no second file, no `require`, no module path.
 *
 * ## Names
 *
 * Every helper is a field of one table, `setu`, declared `local setu = {}` at the top of the
 * emitted file, so the only name the shim adds to the emitted chunk is `setu`. The emitter
 * renames any Setu name that starts with `setu`, is a Lua keyword, or is a Lua global the shim
 * uses (`print`, `pairs`, `table`, `error`, ...) with one trailing underscore, so a Setu
 * declaration can never collide with a helper. `print` is not a helper name: a Setu `print(x)`
 * call emits `setu.print(x)`.
 *
 * ## The value model
 *
 * Lua is dynamically typed, so the emitter maps a Setu value onto the Lua value that already
 * has the right behaviour and gives the rest a tag:
 *
 *   Setu int / float     a Lua number (an integer or a float: Lua 5.4 keeps the two apart)
 *   Setu Text            a Lua string
 *   Setu Bool            a Lua boolean
 *   Setu list            an array table, 1-based
 *   Setu record / struct a table keyed by field name
 *   Setu Option          a table tagged `__setu = "none"` or `"some"`
 *   Setu Result          a table tagged `__setu = "ok"` or `"err"`
 *
 * `nil` is not a Setu value: Setu has no null (an absent value is an Option), so `nil` appears
 * only as "no value" — the return of a function that falls off its end, and the missing key of a
 * table. Every helper here reports through `setu.fail`, which raises a Lua error whose message
 * starts with `setu: `.
 *
 * A tag is the same shape the Go, Python and JavaScript shims use — a tag and the value it
 * carries — stated in Lua's terms: `{ __setu = "some", value = v }`. `setu.NONE` is the one
 * table every Setu `none` names.
 *
 * The consequence a reader should know: Setu indexing is 0-based and Lua arrays are 1-based, so
 * every index goes through `setu.index`/`setu.index_set`, which translate and bounds-check. `+`
 * on two strings concatenates (Setu's own rule for Text), `/` on two ints is truncating integer
 * division like Setu's, and `%` is the truncating remainder.
 *
 * ## The API
 *
 *   -- the value model --
 *   setu.NONE                     the empty Option
 *   setu.some(v) / setu.ok(v) / setu.err(v)
 *   setu.is_some/setu.is_none/setu.is_ok/setu.is_err(v)
 *
 *   -- extraction (a present value, or an error naming the tag) --
 *   setu.unwrap(v) / setu.unwrap_or(v, fallback) / setu.unwrap_or_else(v, thunk) /
 *   setu.unwrap_err(v) / setu.expect(v, message)
 *
 *   -- operators --
 *   setu.add/setu.sub/setu.mul/setu.div/setu.mod(left, right)
 *   setu.neg(v) / setu.pos(v) / setu.negate(v) / setu.truthy(v)
 *   setu.lt/setu.le/setu.gt/setu.ge(left, right)
 *   setu.eq(left, right) / setu.ne(left, right)   structural equality
 *
 *   -- sequences and records --
 *   setu.index(target, i) / setu.index_set(target, i, value)
 *   setu.field(value, name) / setu.field_set(value, name, field)
 *   setu.iter(value)              the iterator a `for` loop walks
 *   setu.items(value)             the items of an iterable, as an array table
 *   setu.chars(text)              the characters of a string, as an array table
 *   setu.is_list(value)           true for an array table
 *
 *   -- output and the unsupported paths --
 *   setu.show(value)              the printable form of a value
 *   setu.print(values...)         a provisional stand-in for the stdlib print
 *   setu.discard(value)           evaluates a value that is not used
 *   setu.unsupported(name, args...)  a call the emitter could not map
 *   setu.method_call(recv, name, args...)  a method the emitter could not map
 *   setu.fail(message)            the error every helper reports through
 *
 * Plan: BACK-013 (Lua 5.4 backend), WP-097.
 */

/** The name of the shim table. Emitted Setu names never start with it: the emitter renames such
 *  a name with a trailing underscore. */
export const RUNTIME_NAME = "setu";

/** The name of the empty Option in the shim table. */
export const RUNTIME_NONE = "setu.NONE";

/** The Lua keywords, as a list the emitter's name rule reads. A Setu name that is one of these
 *  is emitted with a trailing underscore. */
export const LUA_KEYWORDS: readonly string[] = [
  "and",
  "break",
  "do",
  "else",
  "elseif",
  "end",
  "false",
  "for",
  "function",
  "goto",
  "if",
  "in",
  "local",
  "nil",
  "not",
  "or",
  "repeat",
  "return",
  "then",
  "true",
  "until",
  "while",
];

/** The Lua standard globals the shim itself uses. A Setu name that is one of these is emitted
 *  with a trailing underscore, so a Setu declaration can never shadow a name the shim needs. */
export const LUA_RESERVED: readonly string[] = [
  "assert",
  "error",
  "ipairs",
  "math",
  "next",
  "pairs",
  "pcall",
  "print",
  "rawequal",
  "rawget",
  "rawset",
  "require",
  "select",
  "setmetatable",
  "string",
  "table",
  "tonumber",
  "tostring",
  "type",
  "utf8",
  "xpcall",
];

/** The runtime shim, as Lua source. Emitted verbatim (one line per array entry) at the top of
 *  the emitted file when the emitter runs with `runtime: "inline"`. */
export const LUA_RUNTIME_SOURCE: string = String.raw`-- ---- Setu runtime shim (src/backend/lua/runtime.ts) ----

-- setu is the runtime shim table: every helper the emitted code calls is a field of it.
local setu = {}

-- The value model. A Setu Option or Result is a table tagged with __setu; a Setu struct is a
-- plain table keyed by field name; a Setu list is an array table. nil is not a Setu value.

setu.NONE = { __setu = "none" }

function setu.some(value) return { __setu = "some", value = value } end
function setu.ok(value) return { __setu = "ok", value = value } end
function setu.err(value) return { __setu = "err", value = value } end

-- setu.fail is the error every helper reports through.
function setu.fail(message)
  error("setu: " .. tostring(message), 2)
end

-- The tag of a value: "some", "ok", "err", "none", or nil when the value is not a tag.
local function tag_of(value)
  if type(value) == "table" then return value.__setu end
  return nil
end

function setu.is_some(value) return tag_of(value) == "some" end
function setu.is_none(value) return tag_of(value) == "none" end
function setu.is_ok(value) return tag_of(value) == "ok" end
function setu.is_err(value) return tag_of(value) == "err" end

-- present is true for the two tags that carry a value: some and ok.
local function present(value)
  local tag = tag_of(value)
  return tag == "some" or tag == "ok"
end

function setu.unwrap(value)
  if not present(value) then setu.fail("unwrap on " .. setu.show(value)) end
  return value.value
end

function setu.unwrap_or(value, fallback)
  if present(value) then return value.value end
  return fallback
end

function setu.unwrap_or_else(value, thunk)
  if present(value) then return value.value end
  return thunk()
end

function setu.unwrap_err(value)
  if tag_of(value) == "err" then return value.value end
  setu.fail("unwrap_err on " .. setu.show(value))
end

function setu.expect(value, message)
  if not present(value) then setu.fail(message) end
  return value.value
end

-- ---- operators ----

local function arithmetic(op, left, right)
  if op == "+" and type(left) == "string" and type(right) == "string" then
    return left .. right
  end
  if type(left) ~= "number" or type(right) ~= "number" then
    setu.fail("operator '" .. op .. "' is not defined for " .. setu.show(left) .. " and " .. setu.show(right))
  end
  local both_integers = math.type(left) == "integer" and math.type(right) == "integer"
  if op == "+" then return left + right end
  if op == "-" then return left - right end
  if op == "*" then return left * right end
  if op == "/" then
    if both_integers then
      if right == 0 then setu.fail("division by zero") end
      -- Truncating integer division, as Setu defines it; Lua's // rounds toward minus infinity.
      local quotient = left // right
      if quotient * right ~= left and ((left < 0) ~= (right < 0)) then quotient = quotient + 1 end
      return quotient
    end
    return left / right
  end
  if op == "%" then
    if both_integers and right == 0 then setu.fail("division by zero") end
    local remainder = left % right
    -- Truncating remainder: the sign of the left operand, not of the right.
    if remainder ~= 0 and ((remainder < 0) ~= (left < 0)) then remainder = remainder - right end
    return remainder
  end
  setu.fail("operator '" .. op .. "' has no Lua form")
end

function setu.add(left, right) return arithmetic("+", left, right) end
function setu.sub(left, right) return arithmetic("-", left, right) end
function setu.mul(left, right) return arithmetic("*", left, right) end
function setu.div(left, right) return arithmetic("/", left, right) end
function setu.mod(left, right) return arithmetic("%", left, right) end

function setu.neg(value)
  if type(value) ~= "number" then
    setu.fail("unary '-' is not defined for " .. setu.show(value))
  end
  return -value
end

function setu.pos(value)
  if type(value) ~= "number" then
    setu.fail("unary '+' is not defined for " .. setu.show(value))
  end
  return value
end

function setu.truthy(value)
  if value == nil then return false end
  if type(value) == "boolean" then return value end
  return true
end

function setu.negate(value)
  return not setu.truthy(value)
end

local function compare(op, left, right)
  if type(left) == "number" and type(right) == "number" then
    if op == "<" then return left < right end
    if op == "<=" then return left <= right end
    if op == ">" then return left > right end
    return left >= right
  end
  if type(left) == "string" and type(right) == "string" then
    if op == "<" then return left < right end
    if op == "<=" then return left <= right end
    if op == ">" then return left > right end
    return left >= right
  end
  setu.fail("operator '" .. op .. "' is not defined for " .. setu.show(left) .. " and " .. setu.show(right))
end

function setu.lt(left, right) return compare("<", left, right) end
function setu.le(left, right) return compare("<=", left, right) end
function setu.gt(left, right) return compare(">", left, right) end
function setu.ge(left, right) return compare(">=", left, right) end

-- setu.eq is Setu's structural equality: two tags are equal when their tags and their values
-- are, two tables when every key of each is the same key of the other.
function setu.eq(left, right)
  if type(left) ~= type(right) then
    if type(left) == "number" and type(right) == "number" then return left == right end
    return false
  end
  if type(left) ~= "table" then return left == right end
  local left_tag = tag_of(left)
  if left_tag ~= tag_of(right) then return false end
  if left_tag == "none" then return true end
  if left_tag ~= nil then return setu.eq(left.value, right.value) end
  for key, value in pairs(left) do
    if not setu.eq(value, right[key]) then return false end
  end
  for key in pairs(right) do
    if left[key] == nil then return false end
  end
  return true
end

function setu.ne(left, right)
  return not setu.eq(left, right)
end

-- ---- sequences and records ----

-- setu.is_list is true for an array table: a table whose keys are exactly 1..n.
function setu.is_list(value)
  if type(value) ~= "table" then return false end
  if tag_of(value) ~= nil then return false end
  local count = 0
  for key in pairs(value) do
    if type(key) ~= "number" or key < 1 or key ~= math.floor(key) then return false end
    count = count + 1
  end
  for index = 1, count do
    if value[index] == nil then return false end
  end
  return true
end

-- setu.chars is the characters of a string, as an array table. UTF-8 aware: one entry per code
-- point, so "café" has four.
function setu.chars(text)
  local chars = {}
  if utf8 ~= nil then
    for _, code in utf8.codes(text) do chars[#chars + 1] = utf8.char(code) end
    return chars
  end
  for index = 1, #text do chars[index] = string.sub(text, index, index) end
  return chars
end

-- setu.items is the items a for loop visits: the characters of a string, the elements of a
-- list, or the sorted keys of a record.
function setu.items(value)
  if type(value) == "string" then return setu.chars(value) end
  if type(value) == "table" then
    if setu.is_list(value) then return value end
    if tag_of(value) == nil then
      local keys = {}
      for key in pairs(value) do keys[#keys + 1] = key end
      table.sort(keys, function(a, b) return tostring(a) < tostring(b) end)
      return keys
    end
  end
  setu.fail("a for loop over " .. setu.show(value))
end

-- setu.iter is the iterator a generic for loop walks: for _, item in setu.iter(value) do
function setu.iter(value)
  local items = setu.items(value)
  local index = 0
  return function()
    index = index + 1
    local item = items[index]
    if item == nil then return nil end
    return index, item
  end
end

-- setu.index reads target[i]. A Setu index is 0-based; a Lua array is 1-based, so the index is
-- translated and bounds-checked here.
function setu.index(target, index)
  if type(target) == "string" then
    if type(index) ~= "number" then setu.fail("index of a string must be an int") end
    local chars = setu.chars(target)
    local position = index + 1
    if position < 1 or position > #chars then
      setu.fail("index " .. tostring(index) .. " out of bounds for length " .. tostring(#chars))
    end
    return chars[position]
  end
  if type(target) == "table" then
    if type(index) == "number" then
      local position = index + 1
      if position < 1 or position > #target then
        setu.fail("index " .. tostring(index) .. " out of bounds for length " .. tostring(#target))
      end
      return target[position]
    end
    if type(index) == "string" then
      local field = target[index]
      if field == nil then setu.fail("field '" .. index .. "' is not in the record") end
      return field
    end
  end
  setu.fail("index of " .. setu.show(target))
end

function setu.index_set(target, index, value)
  if type(target) ~= "table" then setu.fail("index assignment to " .. setu.show(target)) end
  if type(index) == "number" then
    local position = index + 1
    if position < 1 or position > #target then
      setu.fail("index " .. tostring(index) .. " out of bounds for length " .. tostring(#target))
    end
    target[position] = value
    return value
  end
  if type(index) == "string" then
    target[index] = value
    return value
  end
  setu.fail("index of a record must be a string")
end

function setu.field(value, name)
  if type(value) ~= "table" then setu.fail("field '" .. name .. "' of " .. setu.show(value)) end
  local field = value[name]
  if field == nil then setu.fail("field '" .. name .. "' is not in the record") end
  return field
end

function setu.field_set(value, name, field)
  if type(value) ~= "table" then setu.fail("field '" .. name .. "' of " .. setu.show(value)) end
  value[name] = field
  return field
end

-- ---- the printable form ----

local function quote(text)
  local out = '"'
  for index = 1, #text do
    local char = string.sub(text, index, index)
    if char == '"' then out = out .. '\\"'
    elseif char == '\\' then out = out .. '\\\\'
    elseif char == '\n' then out = out .. '\\n'
    elseif char == '\r' then out = out .. '\\r'
    elseif char == '\t' then out = out .. '\\t'
    else out = out .. char end
  end
  return out .. '"'
end

function setu.show(value)
  return setu.show_depth(value, 0)
end

function setu.show_depth(value, depth)
  if depth > 8 then return "..." end
  if value == nil then return "none" end
  local kind = type(value)
  if kind == "boolean" then return tostring(value) end
  if kind == "number" then
    if math.type(value) == "integer" then return tostring(value) end
    if value == math.floor(value) and math.abs(value) < 1e15 then
      return string.format("%d", value)
    end
    return string.format("%.14g", value)
  end
  if kind == "string" then
    if depth > 0 then return quote(value) end
    return value
  end
  if kind == "function" then return "<function>" end
  if kind ~= "table" then return tostring(value) end
  local tag = tag_of(value)
  if tag == "none" then return "None" end
  if tag == "some" then return "Some(" .. setu.show_depth(value.value, depth + 1) .. ")" end
  if tag == "ok" then return "Ok(" .. setu.show_depth(value.value, depth + 1) .. ")" end
  if tag == "err" then return "Err(" .. setu.show_depth(value.value, depth + 1) .. ")" end
  if setu.is_list(value) then
    local parts = {}
    for index = 1, #value do parts[index] = setu.show_depth(value[index], depth + 1) end
    return "[" .. table.concat(parts, ", ") .. "]"
  end
  local keys = {}
  for key in pairs(value) do
    if type(key) == "string" and key ~= "__setu" and key ~= "__name" then keys[#keys + 1] = key end
  end
  table.sort(keys)
  local parts = {}
  for _, key in ipairs(keys) do
    parts[#parts + 1] = key .. ": " .. setu.show_depth(value[key], depth + 1)
  end
  local name = ""
  if type(value.__name) == "string" then name = value.__name .. " " end
  return name .. "{" .. table.concat(parts, ", ") .. "}"
end

-- ---- output and the unsupported paths ----

function setu.print(...)
  local parts = {}
  for index = 1, select("#", ...) do
    parts[index] = setu.show(select(index, ...))
  end
  print(table.concat(parts, " "))
end

-- setu.discard evaluates a value that is not used: Lua rejects an expression statement that is
-- not a call, so every other expression statement goes through this helper.
function setu.discard(value)
  return value
end

-- setu.unsupported is a call the emitter could not map to a Lua function. The arguments are
-- still evaluated, so a call with an effect is not dropped.
function setu.unsupported(name, ...)
  setu.fail("call to '" .. tostring(name) .. "' is not emitted by the Lua backend")
end

-- setu.method_call is a method call the emitter could not map to a helper.
function setu.method_call(receiver, name, ...)
  setu.fail("method '" .. tostring(name) .. "' on " .. setu.show(receiver) .. " is not emitted by the Lua backend")
end`;

/** Options of one runtime shim selection. */
export interface LuaRuntimeOptions {
  /** Kept for symmetry with the other backends' shims; the Lua shim has no optional part yet. */
  readonly unused?: never;
}

/** The runtime shim's source as a list of lines, without a trailing newline. */
export function runtimeLines(options: LuaRuntimeOptions = {}): readonly string[] {
  void options;
  return LUA_RUNTIME_SOURCE.split("\n");
}
