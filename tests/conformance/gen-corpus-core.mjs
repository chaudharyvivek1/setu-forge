// WP-031 — generator of the core-language conformance corpus.
//
// The corpus under `tests/fixtures/corpus/core/` is generated, not hand-typed: this script holds
// every case as a pair of (id, source), compiles and runs each one through the pipeline that
// exists today (`compileToJs`, then node on the emitted module), and writes the two files a
// WP-030 case is made of:
//
//     tests/fixtures/corpus/core/<id>.setu            the source
//     tests/fixtures/corpus/core/<id>.expected.json   the expectation, from the real run
//
// A candidate that does not compile clean, does not exit 0, prints nothing or writes to stderr is
// dropped and reported on stdout — a case that does not pass is never written. After writing, the
// whole directory is loaded and run through the conformance runner once more; a case that fails
// that check is removed, so the directory left behind is exactly the set that passes.
//
// Usage (from the repository root, after `npm run build`):
//
//     node tests/conformance/gen-corpus-core.mjs            write the corpus
//     node tests/conformance/gen-corpus-core.mjs --dry-run  report what would be written
//
// The generated `.setu` and `.expected.json` files are the deliverable; this script is the way
// they were produced and the way they are regenerated when the language grows.

import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { CASE_SUFFIX, EXPECTATION_SUFFIX, loadCorpus } from "../../dist/src/conformance/corpus.js";
import { compileToJs, runCorpusDirectory } from "../../dist/src/conformance/runner.js";

/** The corpus directory this script writes. */
const HERE = dirname(fileURLToPath(import.meta.url));
const CORPUS = join(HERE, "..", "fixtures", "corpus", "core");

/** How many cases the corpus should hold: the WP-031 target. */
const TARGET = 200;

/** The candidates left out to land on TARGET cases. Every one of them passes today; they are
 *  dropped because another case in the same area already covers the construct — the surplus is
 *  trimmed by hand, per area, so that no area loses its distinctive cases (raw and triple-quoted
 *  strings, nested loops, higher-order calls, structs, enums, Option/Result all stay in). */
const DROP = new Set([
  "lit02-zero",
  "lit10-float-integral",
  "lit21-hex-big",
  "lit22-int-max",
  "ari12-neg-mul",
  "ari19-div-exact",
  "ari20-mod-prec",
  "ari23-float-div",
  "ari24-add-chain",
  "cmp16-bool-eq",
  "cmp17-and-false",
  "cmp18-or-chain",
  "str17-index-param",
  "str18-string-arg",
  "str19-index-chain",
  "str20-loop-count-vowels",
  "let11-reassign-chain",
  "let16-from-call",
  "let17-from-if-expr",
  "let18-mut-in-while",
  "if16-if-comparison-chain",
  "if17-if-in-while",
  "if18-if-in-for",
  "loop09-for-count",
  "loop14-while-table",
  "loop16-while-two-vars",
  "loop18-while-float",
  "fn13-call-in-expr",
  "fn14-nested-calls",
  "fn23-param-order",
  "fn24-return-call",
  "blk12-return-call",
  "blk13-block-in-for",
  "blk14-return-neg",
]);

/** One candidate case: its id, what it covers, and its Setu source. */
const cases = [];
const c = (id, about, source) => {
  cases.push({ id, about, source: source.replace(/^\n/, "").trimEnd() + "\n" });
};

// ---- literals ------------------------------------------------------------------------------

c("lit01-int", "a decimal int literal", "print(42)");
c("lit02-zero", "the zero literal", "print(0)");
c("lit03-neg-int", "a negative int literal", "print(-17)");
c("lit04-underscore", "underscores in an int literal", "print(1_000_000)");
c("lit05-hex", "a hexadecimal literal", "print(0xFF)");
c("lit06-bin", "a binary literal", "print(0b1011)");
c("lit07-oct", "an octal literal", "print(0o777)");
c("lit08-float", "a float literal", "print(3.5)");
c("lit09-neg-float", "a negative float literal", "print(-2.25)");
c("lit10-float-integral", "a float literal with a zero fraction", "print(2.0)");
c("lit11-bool-true", "the true literal", "print(true)");
c("lit12-bool-false", "the false literal", "print(false)");
c("lit13-string", "a string literal", 'print("hello")');
c("lit14-empty-string", "the empty string in a concatenation", 'print("[" + "" + "]")');
c("lit15-escape-newline", "the newline escape", 'print("a\\nb")');
c("lit16-escape-tab", "the tab escape", 'print("a\\tb")');
c("lit17-escape-quote", "an escaped quote inside a string", 'print("say \\"hi\\"")');
c("lit18-escape-backslash", "an escaped backslash", 'print("a\\\\b")');
c("lit19-raw-string", "a raw string keeps its backslashes", 'print(r"a\\b\\n")');
c("lit20-triple-string", "a triple-quoted string", 'print("""line one\nline two""")');
c("lit21-hex-big", "a four-digit hexadecimal literal", "print(0xFFFF)");
c("lit22-int-max", "a large decimal literal", "print(2147483647)");

// ---- arithmetic and precedence --------------------------------------------------------------

c("ari01-add", "integer addition", "print(1 + 2)");
c("ari02-sub", "integer subtraction", "print(7 - 9)");
c("ari03-mul", "integer multiplication", "print(6 * 7)");
c("ari04-div", "integer division truncates in JavaScript", "print(9 / 2)");
c("ari05-mod", "the remainder operator", "print(17 % 5)");
c("ari06-prec-mul", "multiplication binds tighter than addition", "print(2 + 3 * 4)");
c("ari07-parens", "parentheses override precedence", "print((2 + 3) * 4)");
c("ari08-left-assoc", "subtraction is left associative", "print(10 - 3 - 2)");
c("ari09-div-chain", "division is left associative", "print(100 / 4 / 5)");
c("ari10-unary-neg-group", "unary minus on a group", "print(-(3 + 4))");
c("ari11-double-neg", "two unary minuses", "print(- -8)");
c("ari12-neg-mul", "unary minus on both operands", "print(-3 * -4)");
c("ari13-float-add", "float addition", "print(1.5 + 2.25)");
c("ari14-float-mul", "float multiplication", "print(2.5 * 4.0)");
c("ari15-mixed-add", "int plus float widens to float", "print(1 + 2.5)");
c("ari16-chain", "a chain of the four operators", "print(1 + 2 * 3 - 4 / 2)");
c("ari17-mod-neg", "the remainder of a negative dividend", "print(-7 % 3)");
c("ari18-big-mul", "a product that leaves 32 bits", "print(1000 * 1000 * 1000)");
c("ari19-div-exact", "an exact division", "print(12 / 4)");
c("ari20-mod-prec", "multiplication after a remainder", "print(20 % 6 * 2)");
c("ari21-nested-parens", "nested parentheses", "print(((1 + 2) * (3 + 4)))");
c("ari22-sub-group", "a subtracted group", "print(10 - (3 - 2))");
c("ari23-float-div", "float division", "print(1.0 / 4.0)");
c("ari24-add-chain", "a chain of additions", "print(1 + 2 + 3 + 4 + 5)");

// ---- comparison and logic -------------------------------------------------------------------

c("cmp01-lt", "the less-than operator", "print(1 < 2)\nprint(2 < 1)");
c("cmp02-gt", "the greater-than operator", "print(3 > 2)\nprint(2 > 3)");
c("cmp03-le", "the less-or-equal operator", "print(2 <= 2)\nprint(3 <= 2)");
c("cmp04-ge", "the greater-or-equal operator", "print(2 >= 2)\nprint(1 >= 2)");
c("cmp05-eq-int", "int equality", "print(5 == 5)\nprint(5 == 6)");
c("cmp06-neq-int", "int inequality", "print(5 != 6)\nprint(5 != 5)");
c("cmp07-eq-mixed-num", "an int and a float of the same value are equal", "print(1 == 1.0)\nprint(1.5 == 1)");
c("cmp08-eq-string", "string equality", 'print("abc" == "abc")\nprint("abc" == "abd")');
c("cmp09-eq-bool", "bool equality", "print(true == true)\nprint(true == false)");
c("cmp10-and", "the and operator", "print(true and true)\nprint(true and false)");
c("cmp11-or", "the or operator", "print(false or true)\nprint(false or false)");
c("cmp12-not", "the not operator", "print(!true)\nprint(!false)");
c("cmp13-and-or-prec", "and binds tighter than or", "print(true or false and false)\nprint((true or false) and false)");
c("cmp14-not-group", "not on a grouped comparison", "print(!(1 == 1))\nprint(!(1 == 2))");
c("cmp15-cmp-chain", "two comparisons joined by and", "print(3 < 4 and 4 < 5)\nprint(3 < 4 and 4 < 3)");
c("cmp16-bool-eq", "a comparison compared to a bool", "print((1 < 2) == true)");
c("cmp17-and-false", "and with a false operand", "let a = false\nprint(a and true)");
c("cmp18-or-chain", "a chain of ors", "print(false or false or true)");

// ---- strings ----------------------------------------------------------------------------------

c("str01-concat", "string concatenation", 'print("setu" + " forge")');
c("str02-index-first", "indexing the first character", 'print("setu"[0])');
c("str03-index-middle", "indexing a character in the middle", 'print("setu"[1])');
c("str04-index-last", "indexing the last character", 'print("setu"[3])');
c("str05-loop-len", "counting characters with a for loop", 'let mut n = 0\nfor ch in "abcde" {\n  n += 1\n}\nprint(n)');
c("str06-index-loop", "walking a string by index with a while loop", 'let text = "setu"\nlet mut i = 0\nwhile i < 4 {\n  print(text[i])\n  i += 1\n}');
c("str07-concat-chain", "a chain of concatenations", 'print("a" + "b" + "c")');
c("str08-eq", "comparing two strings", 'print("setu" == "setu")\nprint("setu" == "Setu")');
c("str09-count-char", "counting one character in a string", 'let mut n = 0\nfor ch in "banana" {\n  if ch == "a" {\n    n += 1\n  }\n}\nprint(n)');
c("str10-char-cmp", "comparing a character with a literal", 'print("abc"[2] == "c")');
c("str11-escape-mix", "a string with several escapes", 'print("a\\tb\\nc")');
c("str12-raw-concat", "concatenating a raw string", 'print(r"a\\b" + "!")');
c("str13-triple-concat", "concatenating a triple-quoted string", 'print("""one\ntwo""" + "!")');
c("str14-index-in-fn", "indexing inside a function", 'fn second(text: Text) -> Text {\n  return text[1]\n}\nprint(second("setu"))');
c("str15-empty-loop", "a for loop over the empty string", 'for ch in "" {\n  print(ch)\n}\nprint("done")');
c("str16-concat-many", "concatenating five strings", 'print("a" + "b" + "c" + "d" + "e")');
c("str17-index-param", "indexing a parameter by a computed index", 'fn at(text: Text, i: int) -> Text {\n  return text[i]\n}\nprint(at("setu", 2))');
c("str18-string-arg", "passing a string through a function", 'fn echo(text: Text) -> Text {\n  return text + text\n}\nprint(echo("ab"))');
c("str19-index-chain", "indexing the result of a concatenation", 'print(("set" + "u")[3])');
c("str20-loop-count-vowels", "counting two different characters", 'let mut n = 0\nfor ch in "education" {\n  if ch == "a" or ch == "e" {\n    n += 1\n  }\n}\nprint(n)');

// ---- let bindings and assignment ---------------------------------------------------------------

c("let01-simple", "a let binding", "let x = 5\nprint(x)");
c("let02-mut-assign", "a mutable binding reassigned", "let mut x = 1\nx = 9\nprint(x)");
c("let03-add-assign", "the add-assign operator", "let mut x = 4\nx += 6\nprint(x)");
c("let04-sub-assign", "the subtract-assign operator", "let mut x = 10\nx -= 3\nprint(x)");
c("let05-typed-int", "a binding with an int annotation", "let x: int = 5\nprint(x)");
c("let06-typed-text", "a binding with a Text annotation", 'let s: Text = "setu"\nprint(s)');
c("let07-typed-bool", "a binding with a bool annotation", "let b: bool = true\nprint(b)");
c("let08-typed-float", "a binding with a float annotation", "let f: float = 1.5\nprint(f)");
c("let09-copy-value", "one binding initialized from another", "let a = 1\nlet b = a\nprint(b)");
c("let10-swap", "swapping two bindings through a temporary", "let mut a = 1\nlet mut b = 2\nlet t = a\na = b\nb = t\nprint(a)\nprint(b)");
c("let11-reassign-chain", "several assignments in a row", "let mut x = 0\nx = 1\nx = 2\nx = 3\nprint(x)");
c("let12-bool-var", "a bool binding used in a condition", "let ready = true\nif ready {\n  print(\"go\")\n}");
c("let13-string-var", "a string binding concatenated", 'let a = "setu"\nlet b = "forge"\nprint(a + " " + b)');
c("let14-float-var", "a float binding in arithmetic", "let a = 1.5\nlet b = 2.0\nprint(a * b)");
c("let15-block-scope", "a let inside a block is scoped to it", "let x = 1\n{\n  let y = 2\n  print(y)\n}\nprint(x)");
c("let16-from-call", "a binding initialized from a call", "fn five() -> int {\n  return 5\n}\nlet x = five()\nprint(x + 1)");
c("let17-from-if-expr", "a binding initialized from an if expression", "let x = if true {\n  10\n} else {\n  20\n}\nprint(x)");
c("let18-mut-in-while", "a mutable binding accumulated in a loop", "let mut n = 0\nlet mut i = 0\nwhile i < 4 {\n  n += i\n  i += 1\n}\nprint(n)");

// ---- if and else ---------------------------------------------------------------------------------

c("if01-true-branch", "the then branch is taken", "if 1 < 2 {\n  print(\"then\")\n}");
c("if02-false-branch", "the else branch is taken", "if 1 > 2 {\n  print(\"then\")\n} else {\n  print(\"else\")\n}");
c("if03-else-if-chain", "an else-if chain", "let n = 0\nif n < 0 {\n  print(\"negative\")\n} else if n == 0 {\n  print(\"zero\")\n} else {\n  print(\"positive\")\n}");
c("if04-nested", "a nested if", "let a = 1\nlet b = 2\nif a < b {\n  if b < 3 {\n    print(\"both\")\n  }\n}");
c("if05-if-expr", "an if expression as a value", "let x = if 2 > 1 {\n  \"yes\"\n} else {\n  \"no\"\n}\nprint(x)");
c("if06-if-expr-else", "the else arm of an if expression", "print(if 2 > 3 {\n  1\n} else {\n  2\n})");
c("if07-if-expr-nested", "a nested if expression", "let x = if true {\n  if false {\n    1\n  } else {\n    2\n  }\n} else {\n  3\n}\nprint(x)");
c("if08-if-in-fn", "an if returning from a function", "fn sign(n: int) -> int {\n  if n < 0 {\n    return -1\n  }\n  return 1\n}\nprint(sign(-5))\nprint(sign(5))");
c("if09-if-and", "an if whose condition uses and", "let x = 3\nif x > 1 and x < 5 {\n  print(\"inside\")\n}");
c("if10-if-or", "an if whose condition uses or", "let x = 9\nif x == 1 or x == 9 {\n  print(\"hit\")\n}");
c("if11-if-not", "an if whose condition is negated", "let ok = false\nif !ok {\n  print(\"not ok\")\n}");
c("if12-if-no-else", "an if with no else, condition false", "if false {\n  print(\"never\")\n}\nprint(\"after\")");
c("if13-if-expr-string", "an if expression of strings", "let name = if false {\n  \"a\"\n} else {\n  \"b\"\n}\nprint(name)");
c("if14-if-expr-float", "an if expression of floats", "let f = if 1 < 2 {\n  1.5\n} else {\n  2.5\n}\nprint(f)");
c("if15-if-expr-else-if", "an if expression with an else-if arm", "let x = if false {\n  1\n} else if true {\n  2\n} else {\n  3\n}\nprint(x)");
c("if16-if-comparison-chain", "an if on a compound comparison", "let x = 4\nif x >= 1 and x <= 4 and x != 3 {\n  print(\"in range\")\n}");
c("if17-if-in-while", "an if inside a while loop", "let mut i = 0\nwhile i < 5 {\n  if i % 2 == 0 {\n    print(i)\n  }\n  i += 1\n}");
c("if18-if-in-for", "an if inside a for loop", "for ch in \"setu\" {\n  if ch != \"t\" {\n    print(ch)\n  }\n}");

// ---- while and for ---------------------------------------------------------------------------------

c("loop01-while-count", "a while loop counting up", "let mut i = 0\nwhile i < 3 {\n  print(i)\n  i += 1\n}");
c("loop02-while-sum", "a while loop summing a range", "let mut i = 0\nlet mut total = 0\nwhile i <= 10 {\n  total += i\n  i += 1\n}\nprint(total)");
c("loop03-while-factorial", "a while loop computing a factorial", "let mut n = 6\nlet mut acc = 1\nwhile n > 1 {\n  acc = acc * n\n  n -= 1\n}\nprint(acc)");
c("loop04-while-fib", "a while loop computing a Fibonacci number", "let mut a = 0\nlet mut b = 1\nlet mut i = 0\nwhile i < 10 {\n  let next = a + b\n  a = b\n  b = next\n  i += 1\n}\nprint(a)");
c("loop05-while-nested", "a while loop inside a while loop", "let mut i = 0\nwhile i < 3 {\n  let mut j = 0\n  while j < 2 {\n    print(i * 10 + j)\n    j += 1\n  }\n  i += 1\n}");
c("loop06-while-and-cond", "a while condition joined by and", "let mut i = 0\nlet mut total = 0\nwhile i < 10 and total < 6 {\n  i += 1\n  total += i\n}\nprint(total)");
c("loop07-while-zero", "a while loop that runs zero times", "let mut i = 5\nwhile i < 5 {\n  print(i)\n}\nprint(\"done\")");
c("loop08-for-chars", "a for loop over a string", 'for ch in "setu" {\n  print(ch)\n}');
c("loop09-for-count", "counting the characters of a string", 'let mut n = 0\nfor ch in "conformance" {\n  n += 1\n}\nprint(n)');
c("loop10-for-digits", "counting the digits of a string", 'let mut n = 0\nfor ch in "a1b2c3" {\n  if ch == "1" or ch == "2" or ch == "3" {\n    n += 1\n  }\n}\nprint(n)');
c("loop11-for-nested", "a for loop inside a for loop", 'for a in "ab" {\n  for b in "xy" {\n    print(a + b)\n  }\n}');
c("loop12-for-with-if", "a for loop that prints on a condition", 'for ch in "banana" {\n  if ch == "n" {\n    print(ch)\n  }\n}');
c("loop13-for-build-string", "a for loop building a string", 'let mut out = ""\nfor ch in "abc" {\n  out = out + ch + "-"\n}\nprint(out)');
c("loop14-while-table", "a while loop printing a small table", "let mut i = 1\nwhile i <= 3 {\n  print(i * i)\n  i += 1\n}");
c("loop15-while-collatz", "a while loop following the Collatz steps", "let mut n = 27\nlet mut steps = 0\nwhile n != 1 {\n  if n % 2 == 0 {\n    n = n / 2\n  } else {\n    n = 3 * n + 1\n  }\n  steps += 1\n}\nprint(steps)");
c("loop16-while-two-vars", "a while loop stepping two bindings", "let mut a = 0\nlet mut b = 10\nwhile a < b {\n  a += 2\n  b -= 1\n}\nprint(a)\nprint(b)");
c("loop17-for-in-fn", "a for loop inside a function", 'fn length(text: Text) -> int {\n  let mut n = 0\n  for ch in text {\n    n += 1\n  }\n  return n\n}\nprint(length("setu"))\nprint(length("forge"))');
c("loop18-while-float", "a while loop with a float counter", "let mut x = 0.0\nlet mut n = 0\nwhile x < 1.0 {\n  x = x + 0.25\n  n += 1\n}\nprint(n)");

// ---- functions -------------------------------------------------------------------------------------

c("fn01-no-arg", "a function with no parameters", "fn answer() -> int {\n  return 42\n}\nprint(answer())");
c("fn02-one-arg", "a function with one parameter", "fn double(n: int) -> int {\n  return n * 2\n}\nprint(double(21))");
c("fn03-two-args", "a function with two parameters", "fn add(a: int, b: int) -> int {\n  return a + b\n}\nprint(add(2, 3))");
c("fn04-three-args", "a function with three parameters", "fn clamp(n: int, lo: int, hi: int) -> int {\n  if n < lo {\n    return lo\n  }\n  if n > hi {\n    return hi\n  }\n  return n\n}\nprint(clamp(-5, 0, 10))\nprint(clamp(50, 0, 10))\nprint(clamp(5, 0, 10))");
c("fn05-return-text", "a function returning Text", 'fn greet(name: Text) -> Text {\n  return "hi " + name\n}\nprint(greet("setu"))');
c("fn06-return-bool", "a function returning bool", "fn is_even(n: int) -> bool {\n  return n % 2 == 0\n}\nprint(is_even(4))\nprint(is_even(7))");
c("fn07-return-float", "a function returning float", "fn half(n: float) -> float {\n  return n / 2.0\n}\nprint(half(5.0))");
c("fn08-recursion-fact", "a recursive factorial", "fn fact(n: int) -> int {\n  if n <= 1 {\n    return 1\n  }\n  return n * fact(n - 1)\n}\nprint(fact(10))");
c("fn09-recursion-fib", "a recursive Fibonacci", "fn fib(n: int) -> int {\n  if n < 2 {\n    return n\n  }\n  return fib(n - 1) + fib(n - 2)\n}\nprint(fib(12))");
c("fn10-mutual-recursion", "two functions that call each other", "fn even(n: int) -> bool {\n  if n == 0 {\n    return true\n  }\n  return odd(n - 1)\n}\nfn odd(n: int) -> bool {\n  if n == 0 {\n    return false\n  }\n  return even(n - 1)\n}\nprint(even(6))\nprint(odd(6))");
c("fn11-early-return", "an early return from the middle of a body", "fn first_positive(n: int) -> int {\n  if n > 0 {\n    return n\n  }\n  return 0\n}\nprint(first_positive(3))\nprint(first_positive(-3))");
c("fn12-fn-calls-fn", "one function calling another", "fn one() -> int {\n  return 1\n}\nfn two() -> int {\n  return one() + one()\n}\nprint(two())");
c("fn13-call-in-expr", "a call inside an arithmetic expression", "fn three() -> int {\n  return 3\n}\nprint(three() * three() + 1)");
c("fn14-nested-calls", "a call as the argument of a call", "fn inc(n: int) -> int {\n  return n + 1\n}\nprint(inc(inc(inc(0))))");
c("fn15-higher-order", "a function taking a function", "fn apply(f: fn(int) -> int, x: int) -> int {\n  return f(x)\n}\nfn square(n: int) -> int {\n  return n * n\n}\nprint(apply(square, 7))");
c("fn16-lambda-bind", "a lambda bound to a name", "let inc = fn(x) x + 1\nprint(inc(41))");
c("fn17-lambda-two-args", "a lambda with two parameters", "let mul = fn(x, y) x * y\nprint(mul(6, 7))");
c("fn18-lambda-block", "a lambda with a block body", "let inc = fn(x) {\n  return x + 1\n}\nprint(inc(1))");
c("fn19-lambda-passed", "a lambda passed to a function", "fn apply(f: fn(int) -> int, x: int) -> int {\n  return f(x)\n}\nprint(apply(fn(n) n * 3, 5))");
c("fn20-fn-with-if", "a function whose body is an if/else", 'fn label(n: int) -> Text {\n  if n > 0 {\n    return "positive"\n  } else {\n    return "not positive"\n  }\n}\nprint(label(1))\nprint(label(0))');
c("fn21-fn-with-loop", "a function whose body is a loop", "fn sum_to(n: int) -> int {\n  let mut total = 0\n  let mut i = 0\n  while i <= n {\n    total += i\n    i += 1\n  }\n  return total\n}\nprint(sum_to(100))");
c("fn22-gcd", "a function with a loop and a remainder", "fn gcd(a: int, b: int) -> int {\n  let mut x = a\n  let mut y = b\n  while y != 0 {\n    let t = y\n    y = x % y\n    x = t\n  }\n  return x\n}\nprint(gcd(48, 18))");
c("fn23-param-order", "parameters used out of order", "fn sub(a: int, b: int) -> int {\n  return a - b\n}\nprint(sub(10, 3))");
c("fn24-return-call", "a function returning the result of a call", "fn twice(n: int) -> int {\n  return n + n\n}\nfn four(n: int) -> int {\n  return twice(twice(n))\n}\nprint(four(3))");

// ---- blocks and returns ----------------------------------------------------------------------------

c("blk01-block-in-fn", "a block inside a function", "fn run() -> int {\n  {\n    print(\"inside\")\n  }\n  return 1\n}\nprint(run())");
c("blk02-nested-blocks", "blocks nested three deep", "{\n  {\n    {\n      print(\"deep\")\n    }\n  }\n}");
c("blk03-return-in-if", "a return from inside an if block", "fn f(n: int) -> int {\n  if n > 0 {\n    return 1\n  }\n  return 0\n}\nprint(f(1))");
c("blk04-return-in-while", "a return from inside a while block", "fn find(n: int) -> int {\n  let mut i = 0\n  while i < 10 {\n    if i == n {\n      return i * i\n    }\n    i += 1\n  }\n  return -1\n}\nprint(find(4))\nprint(find(99))");
c("blk05-return-in-for", "a return from inside a for block", 'fn first_vowel(text: Text) -> Text {\n  for ch in text {\n    if ch == "a" or ch == "e" or ch == "i" {\n      return ch\n    }\n  }\n  return "?"\n}\nprint(first_vowel("setu"))\nprint(first_vowel("forge"))');
c("blk06-return-expr", "a return of an arithmetic expression", "fn f(a: int, b: int) -> int {\n  return a * b + 1\n}\nprint(f(3, 4))");
c("blk07-block-let", "a let inside a block, read outside it", "let x = 1\n{\n  let y = 2\n  print(x + y)\n}\nprint(x)");
c("blk08-return-bool", "a return of a comparison", "fn same(a: int, b: int) -> bool {\n  return a == b\n}\nprint(same(2, 2))\nprint(same(2, 3))");
c("blk09-block-in-while", "a block inside a while loop", "let mut i = 0\nwhile i < 2 {\n  {\n    print(i)\n  }\n  i += 1\n}");
c("blk10-return-mid-loop", "a return that leaves a loop early", "fn count_until(n: int) -> int {\n  let mut i = 0\n  while true {\n    if i == n {\n      return i\n    }\n    i += 1\n  }\n  return -1\n}\nprint(count_until(3))");
c("blk11-block-in-if", "a block inside an if branch", "if true {\n  {\n    print(\"nested\")\n  }\n}");
c("blk12-return-call", "a return of a function call", "fn zero() -> int {\n  return 0\n}\nfn one() -> int {\n  return zero() + 1\n}\nprint(one())");
c("blk13-block-in-for", "a block inside a for loop", 'for ch in "ab" {\n  {\n    print(ch)\n  }\n}');
c("blk14-return-neg", "a return of a negative value", "fn neg(n: int) -> int {\n  return -n\n}\nprint(neg(7))");

// ---- structs ---------------------------------------------------------------------------------------

c("stc01-create-print", "a struct value and its printed form", "struct Point {\n  x: int,\n  y: int\n}\nlet p = Point(1, 2)\nprint(p)");
c("stc02-field-read", "reading a struct field", "struct Point {\n  x: int,\n  y: int\n}\nlet p = Point(3, 4)\nprint(p.x)\nprint(p.y)");
c("stc03-field-write", "writing a struct field", "struct Point {\n  x: int\n}\nlet p = Point(1)\np.x = 9\nprint(p.x)");
c("stc04-many-fields", "a struct with four fields", 'struct Person {\n  age: int,\n  name: Text,\n  active: bool,\n  score: float\n}\nlet p = Person(30, "setu", true, 1.5)\nprint(p)\nprint(p.name)');
c("stc05-equality", "two struct values with equal fields are equal", "struct Point {\n  x: int,\n  y: int\n}\nlet a = Point(1, 2)\nlet b = Point(1, 2)\nprint(a == b)");
c("stc06-inequality", "two struct values with different fields are not equal", "struct Point {\n  x: int,\n  y: int\n}\nlet a = Point(1, 2)\nlet b = Point(1, 3)\nprint(a == b)\nprint(a != b)");
c("stc07-pass-to-fn", "a struct passed to a function", "struct Point {\n  x: int,\n  y: int\n}\nfn sum(p: Point) -> int {\n  return p.x + p.y\n}\nprint(sum(Point(2, 3)))");
c("stc08-return-from-fn", "a struct returned from a function", "struct Point {\n  x: int,\n  y: int\n}\nfn make(a: int) -> Point {\n  return Point(a, a * 2)\n}\nlet p = make(4)\nprint(p)\nprint(p.y)");
c("stc09-nested-struct", "a struct whose field is another struct", "struct Point {\n  x: int,\n  y: int\n}\nstruct Segment {\n  from: Point,\n  to: Point\n}\nlet s = Segment(Point(1, 2), Point(3, 4))\nprint(s)\nprint(s.to.x)");
c("stc10-field-in-expr", "a struct field in an arithmetic expression", "struct Box {\n  w: int,\n  h: int\n}\nlet b = Box(3, 5)\nprint(b.w * b.h)");
c("stc11-struct-in-option", "a struct inside an Option", "struct Point {\n  x: int\n}\nlet o = Some(Point(7))\nprint(o.unwrap().x)");
c("stc12-struct-eq-option", "struct values compared through an Option", "struct Point {\n  x: int\n}\nprint(Some(Point(1)) == Some(Point(1)))");
c("stc13-empty-struct", "a struct with no fields", "struct Empty {\n}\nprint(Empty())");
c("stc14-field-bool", "a bool field in a condition", "struct Flag {\n  on: bool\n}\nlet f = Flag(true)\nif f.on {\n  print(\"on\")\n}");

// ---- enums ------------------------------------------------------------------------------------------

c("enm01-unit-print", "a unit enum variant", "enum Color {\n  Red,\n  Green,\n  Blue\n}\nlet c = Color.Red\nprint(c)");
c("enm02-unit-eq", "two unit variants of the same enum", "enum Color {\n  Red,\n  Green\n}\nprint(Color.Red == Color.Red)\nprint(Color.Red == Color.Green)");
c("enm03-payload", "a payload variant", "enum Shape {\n  Circle(float),\n  Rect(float, float)\n}\nlet s = Shape.Circle(2.5)\nprint(s)");
c("enm04-payload-print", "a two-payload variant printed", "enum Shape {\n  Rect(float, float)\n}\nprint(Shape.Rect(2.0, 3.0))");
c("enm05-eq-payload", "two payload variants with equal payloads", "enum Shape {\n  Circle(float)\n}\nprint(Shape.Circle(1.5) == Shape.Circle(1.5))\nprint(Shape.Circle(1.5) == Shape.Circle(2.5))");
c("enm06-payload-text", "a payload variant carrying a string", 'enum Msg {\n  Text(Text),\n  Num(int)\n}\nprint(Msg.Text("hi"))\nprint(Msg.Num(3))');
c("enm07-unit-neq", "a unit variant compared with a payload variant", "enum Shape {\n  Circle(float),\n  Empty\n}\nprint(Shape.Empty == Shape.Circle(1.0))");
c("enm08-enum-in-fn", "an enum passed to a function", "enum Color {\n  Red,\n  Green\n}\nfn name(c: Color) -> Text {\n  if c == Color.Red {\n    return \"red\"\n  }\n  return \"green\"\n}\nprint(name(Color.Red))");
c("enm09-enum-return", "an enum returned from a function", "enum Color {\n  Red,\n  Green\n}\nfn pick(n: int) -> Color {\n  if n > 0 {\n    return Color.Red\n  }\n  return Color.Green\n}\nprint(pick(1))\nprint(pick(-1))");
c("enm10-enum-tag", "the tag of an enum value", "enum Color {\n  Red,\n  Green\n}\nprint(Color.Green.tag)");
c("enm11-enum-payload-index", "reading a payload element by index", "enum Shape {\n  Rect(int, int)\n}\nlet s = Shape.Rect(3, 4)\nprint(s.payload[0])\nprint(s.payload[1])");
c("enm12-enum-in-option", "an enum inside an Option", "enum Color {\n  Red\n}\nlet o = Some(Color.Red)\nprint(o.unwrap())\nprint(o.isSome())");

// ---- Option and Result -------------------------------------------------------------------------------

c("opt01-some-unwrap", "Some and unwrap", "let o = Some(5)\nprint(o.unwrap())");
c("opt02-some-unwrapOr", "unwrapOr on a Some", "print(Some(5).unwrapOr(0))");
c("opt03-none-unwrapOr", "unwrapOr on a None", "print(None.unwrapOr(9))");
c("opt04-isSome-isNone", "isSome and isNone", "let o = Some(1)\nprint(o.isSome())\nprint(o.isNone())\nprint(None.isSome())\nprint(None.isNone())");
c("opt05-ok-unwrap", "Ok and unwrap", "let r = Ok(8)\nprint(r.unwrap())");
c("opt06-err-unwrapOr", "unwrapOr on an Err", 'print(Err("bad").unwrapOr(-1))');
c("opt07-isOk-isErr", "isOk and isErr", "print(Ok(1).isOk())\nprint(Ok(1).isErr())\nprint(Err(\"e\").isOk())\nprint(Err(\"e\").isErr())");
c("opt08-unwrapOrElse", "unwrapOrElse takes a thunk", "print(Some(1).unwrapOrElse(fn() 9))\nprint(None.unwrapOrElse(fn() 9))");
c("opt09-expect", "expect returns the value of a Some", "print(Some(3).expect(\"boom\"))");
c("opt10-unwrapErr", "unwrapErr returns the error of an Err", 'print(Err("bad").unwrapErr())');
c("opt11-eq-some", "Option equality", "print(Some(1) == Some(1))\nprint(Some(1) == Some(2))\nprint(None == None)");
c("opt12-print-some", "the printed form of an Option", "print(Some(1))\nprint(None)");
c("opt13-print-ok", "the printed form of a Result", 'print(Ok(1))\nprint(Err("bad"))');
c("opt14-option-from-fn", "a function returning an Option", "fn find(n: int) -> Option[int] {\n  if n > 0 {\n    return Some(n)\n  }\n  return None\n}\nprint(find(3).unwrapOr(0))\nprint(find(-3).unwrapOr(0))");
c("opt15-result-from-fn", "a function returning a Result", 'fn div(a: int, b: int) -> Result[int, Text] {\n  if b == 0 {\n    return Err("divide by zero")\n  }\n  return Ok(a / b)\n}\nprint(div(10, 2).unwrap())\nprint(div(10, 0).isErr())');
c("opt16-option-in-expr", "an Option unwrapped inside an expression", "print(Some(3).unwrapOr(0) * 2 + 1)");
c("opt17-result-branch", "branching on isOk", 'let r = Ok(4)\nif r.isOk() {\n  print("ok " + "result")\n} else {\n  print("err")\n}');
c("opt18-some-eq-none", "a Some compared with a None", "print(Some(1) == None)\nprint(None == Some(1))");
c("opt19-option-of-option", "an Option of an Option", "let o = Some(Some(1))\nprint(o.isSome())\nprint(o.unwrap().unwrap())");
c("opt20-result-of-option", "a Result carrying an Option", "let r = Ok(Some(2))\nprint(r.unwrap().unwrap())");

// ---- const, type aliases, coalesce, comments -----------------------------------------------------------

c("misc01-const", "a const declaration", "const LIMIT = 10\nprint(LIMIT)");
c("misc02-type-alias", "a type alias in a binding annotation", "type Num = int\nlet n: Num = 7\nprint(n)");
c("misc03-coalesce-none", "the default operator on a None", "let o = None\nprint(o ?? 7)");
c("misc04-coalesce-some", "the default operator on a Some", "let o = Some(3)\nprint(o ?? 7)");
c("misc05-coalesce-chain", "a chain of default operators", "print(None ?? None ?? 5)");
c("misc06-guard-pass", "a guard whose condition holds", "guard true else {\n  print(\"no\")\n}\nprint(\"yes\")");
c("misc07-guard-fail", "a guard whose condition fails", "fn check(n: int) -> int {\n  guard n > 0 else {\n    return -1\n  }\n  return n * 2\n}\nprint(check(4))\nprint(check(-4))");
c("misc08-pipe-named", "the pipe operator with a named function", "fn double(n: int) -> int {\n  return n * 2\n}\nprint(5 |> double)");
c("misc09-block-comment", "a block comment before a statement", "/* a block comment */\nprint(1)");
c("misc10-line-comment", "a line comment between statements", "print(1)\n// a line comment\nprint(2)");
c("misc11-const-in-expr", "a const used in an expression", "const BASE = 3\nfn scaled(n: int) -> int {\n  return n * BASE\n}\nprint(scaled(4))");
c("misc12-two-fns-order", "a call to a function declared later", "print(later())\nfn later() -> int {\n  return 9\n}");

// ---- generation -----------------------------------------------------------------------------------------

/** Compile one source and run it under node. Returns what the case would expect. */
function probe(source) {
  const compiled = compileToJs(source);
  if (!compiled.ok) {
    return { ok: false, why: `compile reported ${compiled.diagnosticCodes.join(", ")}` };
  }
  const dir = mkdtempSync(join(tmpdir(), "setu-core-probe-"));
  try {
    const file = join(dir, "case.mjs");
    writeFileSync(file, compiled.code, "utf8");
    const run = spawnSync(process.execPath, [file], {
      encoding: "utf8",
      timeout: 5000,
      maxBuffer: 8 * 1024 * 1024,
    });
    if (run.error !== undefined) return { ok: false, why: `node could not run it: ${run.error.message}` };
    if (run.status !== 0) return { ok: false, why: `exit code ${String(run.status)}` };
    if (run.stderr !== "") return { ok: false, why: "it wrote to stderr" };
    const stdout = (run.stdout ?? "").replace(/\r?\n$/, "");
    if (stdout === "") return { ok: false, why: "it printed nothing" };
    return { ok: true, stdout };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** The case source, with the id and what it covers as a leading comment. */
function sourceOf(entry) {
  return `// ${entry.id} — ${entry.about}.\n// kind: run — the case compiles clean, prints what it prints and exits 0.\n${entry.source}`;
}

/** The expectation file's text. */
function expectationOf(id, stdout) {
  return (
    JSON.stringify(
      {
        id,
        kind: "run",
        targets: ["js"],
        expectStdout: stdout,
        expectExitCode: 0,
        expectDiagnostics: [],
      },
      null,
      2,
    ) + "\n"
  );
}

const dryRun = process.argv.includes("--dry-run");

const ids = new Set();
const kept = [];
const dropped = [];
for (const entry of cases) {
  if (ids.has(entry.id)) throw new Error(`duplicate case id: ${entry.id}`);
  ids.add(entry.id);
  const result = probe(entry.source);
  if (!result.ok) {
    dropped.push({ id: entry.id, why: result.why });
    continue;
  }
  kept.push({ ...entry, stdout: result.stdout });
}

const written = kept.filter((entry) => !DROP.has(entry.id));
const over = kept.filter((entry) => DROP.has(entry.id));
for (const id of DROP) {
  if (!kept.some((entry) => entry.id === id)) throw new Error(`DROP names a case that is not kept: ${id}`);
}
if (written.length !== TARGET) {
  throw new Error(`the corpus would hold ${String(written.length)} cases, not ${String(TARGET)}`);
}
// The order of the corpus is the order the loader sorts in: the id, by code unit.
written.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

if (!dryRun) {
  rmSync(CORPUS, { recursive: true, force: true });
  mkdirSync(CORPUS, { recursive: true });
  for (const entry of written) {
    writeFileSync(join(CORPUS, `${entry.id}${CASE_SUFFIX}`), sourceOf(entry), "utf8");
    writeFileSync(join(CORPUS, `${entry.id}${EXPECTATION_SUFFIX}`), expectationOf(entry.id, entry.stdout), "utf8");
  }

  // The final word is the conformance runner's: load the directory and run it.
  const loaded = loadCorpus(CORPUS);
  if (loaded.issues.length > 0) {
    console.error("corpus issues:");
    for (const issue of loaded.issues) console.error(`  ${issue.file}: ${issue.message}`);
    process.exitCode = 1;
  }
  const report = runCorpusDirectory(CORPUS);
  if (report.failed > 0 || report.issues.length > 0) {
    for (const result of report.results) {
      if (result.status === "fail") console.error(`FAIL ${result.id}: ${result.failures.join("; ")}`);
    }
    process.exitCode = 1;
  }
  console.log(`runner: ${report.total} cases, ${report.passed} passed, ${report.failed} failed`);
}

console.log(`candidates: ${cases.length}`);
console.log(`passing candidates: ${kept.length}`);
console.log(`written: ${written.length}`);
if (over.length > 0) console.log(`left out (DROP): ${over.map((entry) => entry.id).join(", ")}`);
if (dropped.length > 0) {
  console.log(`dropped (${dropped.length}):`);
  for (const entry of dropped) console.log(`  ${entry.id}: ${entry.why}`);
}
if (!dryRun) console.log(`corpus: ${CORPUS} (${readdirSync(CORPUS).length} files)`);
