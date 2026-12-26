/** Setu compiler — the random program generator of the differential fuzzer (WP-100).
 *
 * `generateProgram(seed)` returns a Setu program that is a pure function of the seed: the same
 * seed always gives the same source text, byte for byte, on any machine. The generator draws from
 * its own `Prng` (`src/fuzz/prng.ts`), never from `Math.random` or the clock.
 *
 * ## The language the generator writes
 *
 * The subset is the core language both the JavaScript backend and the Python backend emit, so
 * that a generated program has something to compare:
 *
 *   - values: `int`, `float`, `Text` (string) and `bool` literals and variables;
 *   - expressions: `+ - *` on ints, `%` on an int with a non-zero literal divisor (the remainder
 *     truncated toward zero, which both backends compute — see below), `+ - * /` on floats, string
 *     concatenation, comparisons of two ints or two floats, `and`, `or`, `!`;
 *   - statements: `let`, `let mut`, assignment (`=`, `+=`), `if`/`else`, `print(...)`;
 *   - `while` — always with a step cap: a fresh counter is set to 0, the condition is
 *     `counter < cap` with `cap` a small literal, and the body ends with `counter += 1`. A loop
 *     therefore always terminates, and a generated program can never hang the fuzzer;
 *   - functions: `fn fN(a: int, b: int) -> int { ... return <int expr> }`, with the body built
 *     from int expressions over the parameters and any earlier function.
 *
 * ## What the generator deliberately leaves out
 *
 * The point is a differential comparison of *two backends*, so the generator stays inside the
 * part of the language where the two backends must agree, and leaves out the places where a
 * difference is a known, documented fact rather than a bug:
 *
 *   - integers past 2^53 — JavaScript numbers are doubles, Python ints are arbitrary precision;
 *   - floats whose magnitude is below 1e-3 or above 1e16 — the two runtimes print a float with
 *     the language's own shortest round-trip form, and Python switches to exponent notation
 *     (`1e-05`) where JavaScript writes a decimal (`0.00001`);
 *   - division by anything but a non-zero literal — `1 / 0` is `Infinity` in JavaScript and a
 *     `ZeroDivisionError` in Python;
 *   - mutation of a loop counter inside the loop body, and `let` inside a block, which would
 *     need scope tracking the generator does not do;
 *   - strings with escapes or non-ASCII text, which the two runtimes could quote differently.
 *
 * Those exclusions keep a divergence report meaningful: a divergence from this generator is a
 * real difference between the backends, not a restatement of a documented one. They are
 * recorded in `EXCLUDED_CONSTRUCTS` so a reader of a report can see what the fuzzer does not
 * cover.
 *
 * Plan: WP-100 (differential fuzzer), T-038, T-039.
 */

import { deriveSeed, makePrng, type Prng } from "./prng.js";

/** A generated program: the seed it came from and the source text. */
export interface GeneratedProgram {
  /** The program seed. `generateProgram(seed)` always returns this source for this seed. */
  readonly seed: number;
  /** The Setu source text, ending in one newline. */
  readonly source: string;
}

/** What the generator does not write, and why. Kept beside the generator so a divergence report
 *  can say what the fuzzer is blind to. */
export const EXCLUDED_CONSTRUCTS: readonly string[] = Object.freeze([
  "ints past 2^53 (JavaScript doubles vs Python arbitrary-precision ints)",
  "floats below 1e-3 or above 1e16 (the two runtimes print exponent notation differently)",
  "division by a non-literal (1 / 0 is Infinity in JavaScript, ZeroDivisionError in Python)",
  "mutation of a loop counter inside the loop body",
  "`let` inside a block (no block scope tracking)",
  "strings with escapes or non-ASCII text",
]);

/** The kinds of variable the generator can declare. */
type VarKind = "int" | "intMut" | "intLoop" | "float" | "string" | "bool";

/** One variable in scope. */
interface Variable {
  readonly name: string;
  readonly kind: VarKind;
}

/** Int literals the generator draws from: small, so no arithmetic can pass 2^53. */
const INT_LITERALS: readonly number[] = Object.freeze([-5, -3, -1, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 12]);

/** Float literals: moderate magnitudes, so a result stays inside the printable range both
 *  runtimes agree on. */
const FLOAT_LITERALS: readonly string[] = Object.freeze([
  "0.25",
  "0.5",
  "1.5",
  "2.25",
  "3.75",
  "4.5",
  "7.25",
  "10.5",
]);

/** Float divisors: all >= 0.5 and non-zero, so a division cannot make a tiny or infinite value. */
const FLOAT_DIVISORS: readonly string[] = Object.freeze(["0.5", "1.5", "2.5", "3.5"]);

/** Int divisors: non-zero literals, so `int / int` is a float and never a division by zero. */
const INT_DIVISORS: readonly string[] = Object.freeze(["2", "3", "4", "7", "10"]);

/** String literals: plain ASCII words, no escapes, so both runtimes print them the same. */
const STRING_LITERALS: readonly string[] = Object.freeze([
  '"alpha"',
  '"beta"',
  '"gamma"',
  '"setu"',
  '"forge"',
  '"x"',
  '"yz"',
  '"hello world"',
]);

/** The comparison operators the generator writes. `==` and `!=` lower to the runtime's structural
 *  equality in both backends, so the two agree on them too. */
const COMPARISONS: readonly string[] = Object.freeze(["<", "<=", ">", ">=", "==", "!="]);

/** The int operators that take two int expressions. `%` is written separately, with a literal
 *  divisor, so a generated remainder can never divide by a zero the program computed. */
const INT_OPERATORS: readonly string[] = Object.freeze(["+", "-", "*"]);

/** The float operators. `/` is added separately, with a literal divisor. */
const FLOAT_OPERATORS: readonly string[] = Object.freeze(["+", "-", "*"]);

/** The most loop iterations a generated `while` may run: a small literal, so a program is short. */
const LOOP_CAPS: readonly number[] = Object.freeze([2, 3, 4, 5]);

/** One program generator: a `Prng` plus the names in scope. It is created per seed and never
 *  reused, so two calls with the same seed draw the same numbers in the same order. */
class ProgramGenerator {
  private readonly rng: Prng;
  /** The variables in scope, in declaration order. */
  private vars: Variable[] = [];
  /** The functions defined so far; a function may only call one defined before it. */
  private readonly functions: string[] = [];
  /** The next number for a fresh name: `v0`, `v1`, ... and `i0`, `i1`, ... for loop counters. */
  private variableCount = 0;
  private loopCount = 0;

  constructor(rng: Prng) {
    this.rng = rng;
  }

  /** One whole program: an optional few functions, then a few top-level statements. */
  program(): string {
    const lines: string[] = [`// setu-fuzz program, seed ${String(this.rng.seed)}`];
    const functionCount = this.rng.int(3);
    for (let index = 0; index < functionCount; index++) {
      lines.push(...this.functionDefinition(index));
    }
    if (functionCount > 0) lines.push("");
    lines.push(...this.statements(3 + this.rng.int(4)));
    return `${lines.join("\n")}\n`;
  }

  // ---- names ----------------------------------------------------------------------------------

  /** A fresh variable name. */
  private freshVariable(prefix: string): string {
    const name = `${prefix}${this.variableCount}`;
    this.variableCount += 1;
    return name;
  }

  /** A fresh loop-counter name. */
  private freshLoopCounter(): string {
    const name = `i${this.loopCount}`;
    this.loopCount += 1;
    return name;
  }

  /** The variables of the given kinds, in declaration order. */
  private varsOf(...kinds: readonly VarKind[]): Variable[] {
    return this.vars.filter((variable) => kinds.includes(variable.kind));
  }

  /** The mutable int variables a statement may assign to: loop counters are not among them, so
   *  a loop always keeps its step. */
  private assignable(): Variable[] {
    return this.varsOf("intMut");
  }

  // ---- functions ------------------------------------------------------------------------------

  /** `fn fN(a: int, b: int) -> int { ... }`: a few `let mut` bindings and an int `return`. */
  private functionDefinition(index: number): string[] {
    const name = `f${index}`;
    const outer = this.vars;
    this.vars = [
      { name: "a", kind: "int" },
      { name: "b", kind: "int" },
    ];
    const body: string[] = [];
    const localCount = this.rng.int(2);
    for (let local = 0; local < localCount; local++) {
      const localName = this.freshVariable("t");
      const value = this.intExpression(1);
      body.push(`  let mut ${localName} = ${value}`);
      this.vars.push({ name: localName, kind: "intMut" });
    }
    body.push(`  return ${this.intExpression(2)}`);
    this.vars = outer;
    this.functions.push(name);
    return [`fn ${name}(a: int, b: int) -> int {`, ...body, "}"];
  }

  // ---- statements -----------------------------------------------------------------------------

  /** `count` top-level statements, with at least one `print` among them. */
  private statements(count: number): string[] {
    const lines: string[] = [];
    for (let index = 0; index < count; index++) lines.push(...this.statement());
    if (!lines.some((line) => line.includes("print("))) lines.push(`print(${this.intExpression(1)})`);
    return lines;
  }

  /** One top-level statement. */
  private statement(): string[] {
    const roll = this.rng.int(100);
    if (roll < 20) return this.letStatement("int");
    if (roll < 34) return this.letStatement("intMut");
    if (roll < 42) return this.letStatement("float");
    if (roll < 48) return this.letStatement("string");
    if (roll < 53) return this.letStatement("bool");
    if (roll < 70) return [`print(${this.valueExpression(2)})`];
    if (roll < 82) return this.ifStatement();
    if (roll < 94) return this.whileStatement();
    const assignment = this.assignment();
    if (assignment !== null) return [assignment];
    return [`print(${this.valueExpression(1)})`];
  }

  /** `let name = <value>` or `let mut name = <value>`. The variable enters scope after its own
   *  initializer, so the initializer can never read it. */
  private letStatement(kind: VarKind): string[] {
    const name = this.freshVariable("v");
    const value = this.valueExpressionFor(kind);
    this.vars.push({ name, kind });
    return [`let${kind === "intMut" ? " mut" : ""} ${name} = ${value}`];
  }

  /** `v = <int>` or `v += <int>` on a mutable int variable, or `null` when there is none. */
  private assignment(): string | null {
    const targets = this.assignable();
    if (targets.length === 0) return null;
    const target = this.rng.pick(targets);
    const operator = this.rng.pick(["=", "+="]);
    return `${target.name} ${operator} ${this.intExpression(1)}`;
  }

  /** `if <bool> { ... } else { ... }`: the two branches hold prints and assignments only, so no
   *  name has to be tracked across a block boundary. */
  private ifStatement(): string[] {
    const lines: string[] = [`if ${this.boolExpression(2)} {`, ...this.indent(this.blockLines()), "}"];
    if (this.rng.bool(0.75)) {
      lines.push("else {", ...this.indent(this.blockLines()), "}");
    }
    return lines;
  }

  /** A capped `while` loop: a fresh counter, a literal cap, and `counter += 1` at the end of the
   *  body, so the loop always terminates. */
  private whileStatement(): string[] {
    const counter = this.freshLoopCounter();
    const cap = this.rng.pick(LOOP_CAPS);
    this.vars.push({ name: counter, kind: "intLoop" });
    const body = [...this.blockLines(), `${counter} += 1`];
    return [`let mut ${counter} = 0`, `while ${counter} < ${String(cap)} {`, ...this.indent(body), "}"];
  }

  /** The body of a block: prints and assignments only. */
  private blockLines(): string[] {
    const lines: string[] = [];
    const count = 1 + this.rng.int(3);
    for (let index = 0; index < count; index++) {
      const roll = this.rng.int(100);
      const assignment = this.assignment();
      if (roll < 55 || assignment === null) {
        lines.push(`print(${this.valueExpression(2)})`);
      } else {
        lines.push(assignment);
      }
    }
    return lines;
  }

  /** Every line prefixed with two spaces. */
  private indent(lines: readonly string[]): string[] {
    return lines.map((line) => `  ${line}`);
  }

  // ---- expressions ----------------------------------------------------------------------------

  /** An expression of the variable's kind, for a `let` initializer. */
  private valueExpressionFor(kind: VarKind): string {
    switch (kind) {
      case "int":
      case "intMut":
      case "intLoop":
        return this.intExpression(1);
      case "float":
        return this.floatExpression(2);
      case "string":
        return this.stringExpression(1);
      case "bool":
        return this.boolExpression(2);
    }
  }

  /** A value to print: int, float, string or bool, drawn by kind. */
  private valueExpression(depth: number): string {
    const roll = this.rng.int(100);
    if (roll < 40) return this.intExpression(depth);
    if (roll < 65) return this.floatExpression(depth);
    if (roll < 85) return this.stringExpression(depth);
    return this.boolExpression(depth);
  }

  /** An int expression: a literal or a variable, `+ - *` over two of them, `-(...)`, or the
   *  remainder `%` with a non-zero literal divisor. The dividend is any int expression, so a
   *  negative remainder is generated as often as a positive one: `-7 % 3` is `-1` in both
   *  backends now that the Python backend truncates like the JavaScript one. */
  private intExpression(depth: number): string {
    if (depth <= 0 || this.rng.int(100) < 45) return this.intAtom();
    const roll = this.rng.int(100);
    if (roll < 10) return `-(${this.intExpression(depth - 1)})`;
    if (roll < 25) return `(${this.intExpression(depth - 1)} % ${this.rng.pick(INT_DIVISORS)})`;
    const operator = this.rng.pick(INT_OPERATORS);
    return `(${this.intExpression(depth - 1)} ${operator} ${this.intExpression(depth - 1)})`;
  }

  /** An int literal, an int variable, or a call to an earlier function of the program. */
  private intAtom(): string {
    const roll = this.rng.int(100);
    if (roll < 40) return String(this.rng.pick(INT_LITERALS));
    const intVars = this.varsOf("int", "intMut", "intLoop");
    if (roll < 80) {
      if (intVars.length > 0) return this.rng.pick(intVars).name;
      return String(this.rng.pick(INT_LITERALS));
    }
    if (this.functions.length > 0) {
      const callee = this.rng.pick(this.functions);
      // The arguments are atoms, never calls, so a call cannot recurse.
      return `${callee}(${this.intAtom()}, ${this.intAtom()})`;
    }
    return String(this.rng.pick(INT_LITERALS));
  }

  /** A float expression: a float literal, a float variable or `int / int`, combined with
   *  `+ - *` and division by a literal. */
  private floatExpression(depth: number): string {
    if (depth <= 0 || this.rng.int(100) < 50) return this.floatAtom();
    const roll = this.rng.int(100);
    if (roll < 25) return `(${this.floatExpression(depth - 1)} / ${this.rng.pick(FLOAT_DIVISORS)})`;
    const operator = this.rng.pick(FLOAT_OPERATORS);
    return `(${this.floatExpression(depth - 1)} ${operator} ${this.floatExpression(depth - 1)})`;
  }

  /** A float literal, a float variable, or `int / int` (which is a float in both backends). */
  private floatAtom(): string {
    const roll = this.rng.int(100);
    if (roll < 50) return this.rng.pick(FLOAT_LITERALS);
    const floatVars = this.varsOf("float");
    if (roll < 80 && floatVars.length > 0) return this.rng.pick(floatVars).name;
    return `(${this.intExpression(1)} / ${this.rng.pick(INT_DIVISORS)})`;
  }

  /** A bool expression: a literal, a bool variable, a comparison of two ints or two floats, or
   *  `and`, `or`, `!` over those. */
  private boolExpression(depth: number): string {
    if (depth <= 0 || this.rng.int(100) < 55) return this.boolAtom();
    const roll = this.rng.int(100);
    if (roll < 15) return `!(${this.boolExpression(depth - 1)})`;
    const operator = this.rng.pick(["and", "or"]);
    return `(${this.boolExpression(depth - 1)} ${operator} ${this.boolExpression(depth - 1)})`;
  }

  /** A bool atom: a literal, a bool variable, or a comparison. */
  private boolAtom(): string {
    const roll = this.rng.int(100);
    if (roll < 12) return this.rng.pick(["true", "false"]);
    const boolVars = this.varsOf("bool");
    if (roll < 28 && boolVars.length > 0) return this.rng.pick(boolVars).name;
    const operator = this.rng.pick(COMPARISONS);
    if (roll < 80) {
      return `(${this.intExpression(1)} ${operator} ${this.intExpression(1)})`;
    }
    return `(${this.floatExpression(1)} ${operator} ${this.floatExpression(1)})`;
  }

  /** A string expression: a literal, a string variable, or a concatenation of two. */
  private stringExpression(depth: number): string {
    if (depth <= 0 || this.rng.int(100) < 60) return this.stringAtom();
    const stringVars = this.varsOf("string");
    const left = this.stringAtom();
    const right = stringVars.length > 0 && this.rng.bool(0.3) ? this.rng.pick(stringVars).name : this.stringAtom();
    return `(${left} + " " + ${right})`;
  }

  /** A string literal or a string variable. */
  private stringAtom(): string {
    const roll = this.rng.int(100);
    const stringVars = this.varsOf("string");
    if (roll < 30 && stringVars.length > 0) return this.rng.pick(stringVars).name;
    return this.rng.pick(STRING_LITERALS);
  }
}

/** Generate the Setu program of one seed.
 *
 * Pure: the same seed always gives the same source text. Different seeds give unrelated
 * programs (the seed is mixed by `makePrng`, and the generator's decisions are all draws from
 * that stream).
 *
 * The program is wrapped in a comment that names the seed, so a divergence report is readable
 * and a program found in the wild can be traced back to its seed. */
export function generateProgram(seed: number): GeneratedProgram {
  const rng = makePrng(seed);
  const source = new ProgramGenerator(rng).program();
  return { seed: rng.seed, source };
}

/** Generate `count` programs from one run seed: program `index` uses `deriveSeed(seed, index)`,
 *  so a run is a pure function of `(seed, count)`. */
export function generatePrograms(seed: number, count: number): GeneratedProgram[] {
  const programs: GeneratedProgram[] = [];
  for (let index = 0; index < count; index++) {
    programs.push(generateProgram(deriveSeed(seed, index)));
  }
  return programs;
}
