/** Setu SIR - HIR to SIR lowering (PASS-017).
 *
 * This is the link the pipeline was missing: `src/hir/hir.ts` (typed HIR, WP-022) in,
 * `src/sir/text.ts` (the SIR module the verifier and the seven SIR passes work on) out. Nothing
 * here is library-only any more: `lowerHirToSir` produces a module that `verifyModule` accepts,
 * and `lowerAndOptimise` feeds that module through the existing passes.
 *
 * ## The lowering model
 *
 * One `HirFunction` becomes one `SirFunction`; the module's top-level statements become one
 * extra function, `__init` (named `__init_1`, ... when the source already declares that name),
 * emitted last. Within a function:
 *
 *   - **Values are SSA temporaries** `%0`, `%1`, ... allocated in emission order, so the same
 *     HIR gives the same names every time. A temporary is defined exactly once, which is what
 *     `SIR-E009` wants.
 *   - **Parameters keep their names** (`%a`), as do variables that are assigned to: a `let`
 *     whose name is the target of an `assign` anywhere in the function (or that is `mut`) is
 *     bound to a named register, written with `copy`. A named register is a binding of the
 *     source program, not an SSA value: it may be written again, which is how a mutable local
 *     and a loop-carried variable need no `phi`. A `let` that is never assigned is bound
 *     straight to the temporary of its initialiser - no instruction at all.
 *   - **A block is a basic block.** `if`, `while`, `for`, `match`, `&&`, `||` and the value
 *     form of `if` and `match` each open their own blocks and end them with a terminator.
 *     A join block is created only when some block jumps to it, so no block is unreachable
 *     (`SIR-E011`).
 *   - **A value that flows out of control flow is a `phi`** in the join block, listing the
 *     label of every block that jumped in and the register it carried. `phi` is the only
 *     instruction whose operands are not dominance-checked, and every entry names a real
 *     predecessor (`SIR-E013`).
 *   - **Terminated code is dropped.** Once a block has a terminator, the rest of that block
 *     scope is not lowered: there is no block to put it in, and an unreachable block would be
 *     an `SIR-E011`.
 *
 * ## What each construct becomes
 *
 * | HIR | SIR |
 * |---|---|
 * | `literal` | `const`, or `enum_new Option.None` for `none` |
 * | `let` (immutable) | the initialiser's temporary |
 * | `let` (mutable, or assigned) | `copy %name = %t` |
 * | `assign` `=`, `+=`, `-=` | `copy`, or `add`/`sub` then `copy`; `field_set`; `index_set` |
 * | `ident` | the binding, or a named register `%name` for an unresolved name |
 * | `binary` `+ - * / %` | `add`, `sub`, `mul`, `div`, `rem`; `fadd`/`fdiv` for floats; `str_concat` for strings |
 * | `binary` with an `int` beside a `float` | the `int` operand widens with `cast_int_float` |
 * | `binary` `== != < <= > >=` | `eq`, `eq`+`not`, `cmp` and the mirrored `cmp` |
 * | `binary` `&& \|\|` and `and` `or` | a branch and a `phi` (short circuit) |
 * | `binary` `??` | a branch on the `Option`/`Result` tag, `enum_payload`, and a `phi` |
 * | `unary` `!`, `-` | `not`; `sub %zero - %x` |
 * | `call` | `call` (a direct callee is a name, an indirect one a register) |
 * | `print(...)` | `call %d = print(...)` |
 * | `Some(x)`, `None`, `Ok(x)`, `Err(x)` | `enum_new Option.Some(%x)`, `enum_new Option.None`, `enum_new Result.Ok(%x)`, `enum_new Result.Err(%x)` |
 * | `Struct(...)` for a declared struct | `struct_new %d = Struct { f: %a, ... }` |
 * | `Enum.Variant(...)` for a declared enum | `enum_new %d = Enum.Variant(%a)` |
 * | `obj.method(...)` | `method_call %d = %obj.method(%a)` |
 * | `panic(x)`, `assert(c, m)` | `panic %x`, `assert %c, %m` |
 * | `if` / `if ... else if ... else` | `branch` + a `then`/`else` block per arm + a `join` block |
 * | `if` as a value | the same, plus a `phi` in the join block |
 * | `while` | `while.head` (condition + `branch`), `while.body`, `while.exit` |
 * | `for` | `list_iter` + `iter_next` in the head, `enum_tag`/`eq` on the `Option`, `enum_payload` in the body |
 * | `match` | `switch_val` / `switch_tag` when every arm is a discriminant, otherwise a test block per arm |
 * | `return` | `return %v`, or `return` |
 * | `throw` | `throw %e` |
 * | `try`/`catch` | `try_start`, `try_end`, and a `catch_tag` handler |
 * | `defer` | `defer_push` |
 * | `guard c else { b }` | `branch c ? join : guard.else`, and the body jumps back |
 * | `member` | `field_get` (the field index when the struct is declared) |
 * | `index` | `index_get` |
 * | `[a, b, c]` | `list_new %l = list[T]()`, then `list_push %l, %v` per element in source order |
 * | list pattern `[a, b]` in a `match` arm | `list_len` + `eq` on the length, then `index_get` per element in the block the length check guards |
 * | list pattern `[a, b]` in a `for` | the same, and a `panic` block for an element that does not match |
 * | `pipe` | a call, or a method call when the right side is `obj.m` |
 * | `lambda` | not lowered: `SIR-LOWER-UNSUPPORTED` |
 *
 * A construct that is not lowered leaves a `SIR-LOWER-UNSUPPORTED` diagnostic and nothing else:
 * the statement or expression is skipped, and a block that would otherwise end without a
 * terminator gets a `const false` condition or a `const 0` value to stand in for the missing
 * value, so the module still verifies while the diagnostic says what was dropped. The gaps as
 * of this pass: `lambda` (there is no closure body to splice), `*`, `%` and unary `-` on
 * `float` (the SIR has `fadd` and `fdiv` only), and a `|>` whose right side is not a call.
 *
 * ## Lists
 *
 * A list literal is built from the two list instructions the SIR has: `list_new` (IR-039)
 * makes the empty list and `list_push` (IR-040) appends each element, so `[1, 2, 3]` becomes
 * `list_new %0 = list[int]()`, `list_push %0, %1`, `list_push %0, %2`, `list_push %0, %3`
 * and the literal's value is `%0`. The elements are lowered before the `list_new`, in source
 * order, so a nested literal (`[[1], [2]]`) builds the inner lists first.
 *
 * The HIR list literal carries no type annotation, so the `T` of `list[T]()` is inferred from
 * the elements' SIR types: the shared type when every element has the same known one (`int`,
 * `float`, `string`, `bool`, a declared struct or enum, or another `list[...]`), and the
 * signature's own `T` when the list is empty or the elements disagree. The type is a label on
 * the allocation only - `list_new` has result type `unit` on its page and the verifier
 * compares no destination type against it, so the destination carries no `: type`.
 *
 * ## List patterns
 *
 * A list pattern `[a, b]` needs two things the flat pattern test cannot give it: the list's
 * length, and its elements. The SIR has both - `list_len` (IR-043) and `index_get` (IR-009,
 * "reads a list element with a bounds check") - but `index_get` traps out of bounds, so it
 * must only run once the length is known to match. The test is therefore a branch, not a bool
 * register:
 *
 * ```
 * list_len %0 = %xs : int
 * const %1 = 2 : int
 * eq %2 = %0 == %1 : bool
 * branch %2 ? match.list : match.test1
 * match.list:
 *     const %3 = 0 : int
 *     index_get %4 = %xs[%3]
 *     const %5 = 1 : int
 *     index_get %6 = %xs[%5]
 *     jump arm0
 * ```
 *
 * `list_get` (IR-042) is the other read the SIR has, and it is not used here: it returns `T?`,
 * so every element would need an `Option` tag check and an `enum_payload` read, and the payload
 * read is only meaningful when the option is `Some`. Under the length check `index_get` is the
 * element itself.
 *
 * The length is exact: `HirListPat` carries no rest element, so a list pattern matches a list of
 * exactly its own length - the same condition the JS backend emits (`length === n`). A nested
 * list pattern (`[[a, b], c]`) is tested the same way, one guarded block per level, and a list
 * pattern inside a tuple, struct, `|` or guard pattern goes through the same branching test.
 *
 * A `for` loop over a list pattern (`for [a, b] in xs`) has no arm to fall through to, so an
 * element whose length does not match ends the loop with `panic "no match"` - the block a
 * `match` reaches when no arm matched.
 *
 * ## Conventions this lowering fixes
 *
 * The SIR has no option or result opcodes, and no tag numbering of its own, so the lowering
 * fixes two conventions and documents them here:
 *
 *   - **An enum's tag is the index of its variant in the enum's declaration** - `enum_tag`
 *     yields it and `switch_tag` dispatches on it. A pattern that names an enum or a variant
 *     the module does not declare is reported (`SIR-LOWER-UNKNOWN-VARIANT`) and never matches.
 *   - **`Option` is `Option.Some` = 0, `Option.None` = 1; `Result` is `Result.Ok` = 0,
 *     `Result.Err` = 1.** The `for` loop reads the `Option` that `iter_next` returns with
 *     `enum_tag` and `enum_payload`.
 *
 * `char` and `byte` literals are `int` at this level, because the SIR has no character type;
 * the literal's spelling is kept as the `const` operand text.
 *
 * ## Verification
 *
 * `verifyModule` runs on the module this pass produced, before it is returned, and every
 * diagnostic the verifier reports becomes a `SIR-LOWER-VERIFY-FAILED` diagnostic of this pass
 * (with the verifier's code in `sirCode` and in the cause). A module that does not verify is
 * never handed back silently: `verified` is `false` and the diagnostics say why. The one way
 * to get an unverified module without a diagnostic is `options.verify === false`, which exists
 * only so a caller can lower a fragment and verify it itself.
 *
 * A verifier failure is a bug in the lowering or an ill-typed HIR - both are reported, never
 * swallowed.
 *
 * ## Diagnostics
 *
 * The codes are this layer's own (`SIR-LOWER-*`), like the `SIR-TEXT-*` of `src/sir/text.ts`
 * and the `SIR-DROP-*` of `src/passes/drop.ts`: the lowering works on an internal artefact,
 * not on Setu source, so its diagnostics are not E-codes of the plan's catalogue. Every one
 * carries a stable code, a title, a cause, a fix, the function and the source span.
 *
 * ## Determinism and purity
 *
 * The pass is a pure function of its input: no IO, no clock, no state between calls, and the
 * HIR is never mutated. Every name it invents (temporaries, labels, named registers) is chosen
 * by a counter or by the first free name in source order, so two runs give byte-identical
 * `printModule` output.
 *
 * Plan: PASS-017 (HIR to SIR), IR-001..IR-084, PASS-018 (SIR verifier).
 */

import type { LiteralKind } from "../frontend/ast.js";
import { lower as lowerCstToAst } from "../frontend/cst-to-ast.js";
import { lex } from "../frontend/lexer.js";
import { parse } from "../frontend/parser.js";
import type { Span } from "../frontend/token.js";
import {
  hirChildren,
  type HirAgent,
  type HirBlock,
  type HirCall,
  type HirCatchClause,
  type HirDeclaration,
  type HirEnum,
  type HirExpr,
  type HirFunction,
  type HirIfExpr,
  type HirIfStmt,
  type HirImpl,
  type HirMatchArm,
  type HirMatchExpr,
  type HirModule,
  type HirNode,
  type HirParam,
  type HirPattern,
  type HirStmt,
  type HirStruct,
  type HirType,
  type HirTask,
} from "../hir/hir.js";
import { lowerAst } from "../hir/lower.js";
import type { SirOpcode } from "./instructions.js";
import { printModule, type SirBlock, type SirFunction, type SirInstr, type SirModule, type SirParam } from "./text.js";
import { verifyModule, type SirVerifyCode, type SirVerifyDiagnostic } from "./verify.js";
import { constFoldModule } from "../passes/const-fold.js";
import { cseModule } from "../passes/cse.js";
import { dceModule } from "../passes/dce.js";
import { insertDrops } from "../passes/drop.js";
import { escapeModule } from "../passes/escape.js";
import { inlineModule } from "../passes/inline.js";
import { loopOptModule } from "../passes/loop-opt.js";

/* ------------------------------------------------------------- diagnostics */

/** The stable codes of the lowering, in the order the module comment lists them. */
export type LowerDiagnosticCode =
  | "SIR-LOWER-UNSUPPORTED"
  | "SIR-LOWER-TRY-CLAUSES"
  | "SIR-LOWER-DEFER-SHAPE"
  | "SIR-LOWER-UNKNOWN-VARIANT"
  | "SIR-LOWER-VERIFY-FAILED"
  | "SIR-LOWER-FRONTEND";

/** The fixed part of one code: its title and the fix it always carries. */
export interface LowerDiagnosticRecord {
  readonly code: LowerDiagnosticCode;
  readonly title: string;
  readonly fix: string;
}

/** The code table: one record per code. */
export const LOWER_DIAGNOSTIC_RECORDS: Readonly<Record<LowerDiagnosticCode, LowerDiagnosticRecord>> = {
  "SIR-LOWER-UNSUPPORTED": {
    code: "SIR-LOWER-UNSUPPORTED",
    title: "construct not lowered",
    fix: "rewrite the construct into one the lowering covers, or extend src/sir/lower.ts and its acceptance test",
  },
  "SIR-LOWER-TRY-CLAUSES": {
    code: "SIR-LOWER-TRY-CLAUSES",
    title: "only the first catch clause is lowered",
    fix: "use one catch clause, or lower the clauses on a tagged error once the language gives a catch clause a tag",
  },
  "SIR-LOWER-DEFER-SHAPE": {
    code: "SIR-LOWER-DEFER-SHAPE",
    title: "the defer body is not a single call",
    fix: "write the defer as one call - `defer cleanup()` - and move the rest into that call",
  },
  "SIR-LOWER-UNKNOWN-VARIANT": {
    code: "SIR-LOWER-UNKNOWN-VARIANT",
    title: "pattern names an enum or a variant this module does not declare",
    fix: "name a variant of an enum declared in the module, or declare the enum",
  },
  "SIR-LOWER-VERIFY-FAILED": {
    code: "SIR-LOWER-VERIFY-FAILED",
    title: "the lowered SIR does not verify",
    fix: "treat this as a bug in the lowering (or an ill-typed HIR): the SIR code in the cause names the rule that failed",
  },
  "SIR-LOWER-FRONTEND": {
    code: "SIR-LOWER-FRONTEND",
    title: "the source did not parse",
    fix: "fix the frontend diagnostic and lower again",
  },
};

/** One diagnostic of the lowering. */
export interface LowerDiagnostic {
  /** The stable code: one of `SIR-LOWER-*`. */
  readonly code: LowerDiagnosticCode;
  /** The title of the code. */
  readonly title: string;
  /** What was found, in this module. */
  readonly cause: string;
  /** What to write instead. */
  readonly fix: string;
  /** The function the construct is in, or `null` when it is not about one. */
  readonly fn: string | null;
  /** The span of the HIR node, or `null` when the diagnostic has no single node. */
  readonly span: Span | null;
  /** The verifier's code when this diagnostic reports a verification failure, else `null`. */
  readonly sirCode: SirVerifyCode | null;
}

/* ---------------------------------------------------------------- options */

/** The options of one lowering run. Every field has a default. */
export interface LowerOptions {
  /** Run `verifyModule` on the module before returning it. Default: `true`.
   *
   * Turning it off is the only way to get a module whose verification failures are not
   * reported; it exists so a caller that lowers a fragment can verify it itself. */
  readonly verify?: boolean;
  /** Lower the module's top-level statements into the `__init` function. Default: `true`. */
  readonly init?: boolean;
}

/** The result of one lowering run. */
export interface LowerResult {
  /** The SIR module: one function per HIR function, then `__init` when there is one. */
  readonly sir: SirModule;
  /** The diagnostics, in the order they were found, then the verifier's. */
  readonly diagnostics: readonly LowerDiagnostic[];
  /** True when `verifyModule` reported nothing for `sir` (always true when `verify` is off). */
  readonly verified: boolean;
}

/* --------------------------------------------------------------- helpers */

/** A type the printer and the parser read back unchanged: one bare name, no punctuation. */
const SIMPLE_TYPE_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** The body of a named register: `%` and this. */
const REG_BODY_RE = /^[A-Za-z0-9_]+$/;

/** The shape of a block label. */
const LABEL_BODY_RE = /^[A-Za-z_][A-Za-z0-9_.]*$/;

/** The SIR type of an HIR type annotation, or `null` when the SIR has no name for it. */
function sirTypeOf(type: HirType | null): string | null {
  if (type === null) return null;
  if (type.kind !== "typeRef") return null;
  if (type.args.length > 0) return null;
  return SIMPLE_TYPE_RE.test(type.name) ? type.name : null;
}

/** True for a type name that can stand as the `T` of `list[T]()`: one bare name, or another
 *  `list[...]` - the two shapes the list pages write. */
function isListElementType(type: string): boolean {
  return SIMPLE_TYPE_RE.test(type) || /^list\[[^\[\]]+\]$/.test(type);
}

/** The type annotation to write on a destination, or `null` for none.
 *
 * `unit` is never written: the pages give `unit` to instructions that do carry a value, and
 * the verifier reads a `: unit` destination as a value of the type `unit`, which would then
 * be reported (`SIR-E004`) wherever the value is used as something else. */
function annotate(type: string | null): string | null {
  if (type === null || type === "unit") return null;
  return SIMPLE_TYPE_RE.test(type) ? type : null;
}

/** The SIR type of a literal, or `null` for `none` (which is an `Option`, not a scalar). */
function literalType(kind: LiteralKind): string | null {
  switch (kind) {
    case "int":
    case "char":
    case "byte":
      return "int";
    case "float":
      return "float";
    case "string":
    case "rawString":
    case "multilineString":
      return "string";
    case "bool":
      return "bool";
    case "none":
      return null;
  }
}

/** The literal's operand text: the source spelling, with the characters that would break the
 *  one-instruction-per-line textual form escaped. */
function literalText(text: string): string {
  return text.replace(/\r/g, "\\r").replace(/\n/g, "\\n").replace(/\t/g, "\\t");
}

/** A binding in scope: the register that holds the value and its SIR type when known. */
interface Binding {
  readonly reg: string;
  readonly type: string | null;
}

/** A block under construction. */
interface BlockOut {
  readonly label: string;
  readonly instructions: SirInstr[];
}

/** A function that can be lowered: an `HirFunction` or an `HirTask`. */
interface LowerableFunction {
  readonly name: string;
  readonly params: readonly HirParam[];
  readonly returnType: HirType;
  readonly body: HirBlock;
}

/** The declarations of a module the lowering reads: structs, enums and the function table. */
interface DeclIndex {
  readonly structs: ReadonlyMap<string, HirStruct>;
  readonly enums: ReadonlyMap<string, HirEnum>;
  /** A function's SIR return type, by name; `null` when the type has no SIR name. */
  readonly returns: ReadonlyMap<string, string | null>;
}

/** Index a module's declarations. Structs, enums and functions are collected from the
 *  top-level declarations, an `impl`'s methods and an agent's functions and tasks. */
function indexDeclarations(module: HirModule): DeclIndex {
  const structs = new Map<string, HirStruct>();
  const enums = new Map<string, HirEnum>();
  const returns = new Map<string, string | null>();

  const addFunction = (fn: LowerableFunction): void => {
    returns.set(fn.name, sirTypeOf(fn.returnType));
  };
  const addAgent = (agent: HirAgent): void => {
    for (const item of agent.items) {
      if (item.kind === "function" || item.kind === "task") addFunction(item);
    }
  };
  const addImpl = (impl: HirImpl): void => {
    for (const method of impl.methods) addFunction(method);
  };
  for (const decl of module.declarations) {
    switch (decl.kind) {
      case "struct":
        structs.set(decl.name, decl);
        break;
      case "enum":
        enums.set(decl.name, decl);
        break;
      case "function":
        addFunction(decl);
        break;
      case "impl":
        addImpl(decl);
        break;
      case "agent":
        addAgent(decl);
        break;
      default:
        break;
    }
  }
  return { structs, enums, returns };
}

/** The functions to lower, in source order: the top-level functions, an `impl`'s methods, an
 *  agent's functions and tasks. A declaration that is not a function contributes nothing. */
function collectFunctions(module: HirModule): LowerableFunction[] {
  const out: LowerableFunction[] = [];
  const add = (fn: HirFunction | HirTask): void => {
    out.push(fn);
  };
  for (const decl of module.declarations as readonly HirDeclaration[]) {
    if (decl.kind === "function") add(decl);
    else if (decl.kind === "impl") for (const method of decl.methods) add(method);
    else if (decl.kind === "agent") {
      for (const item of decl.items) {
        if (item.kind === "function" || item.kind === "task") add(item);
      }
    }
  }
  return out;
}

/** The names that are the target of an `assign` anywhere in a function body.
 *
 * A `let` bound to one of them is kept in a named register, so the assignment can write it
 * again without a second definition of an SSA temporary (`SIR-E009`). */
function assignedNames(body: HirBlock): Set<string> {
  const out = new Set<string>();
  const visit = (node: HirNode): void => {
    if (node.kind === "assign" && node.target.kind === "ident") out.add(node.target.name);
    for (const child of hirChildren(node)) visit(child);
  };
  visit(body);
  return out;
}

/** The one call of a `defer` body, or `null` when the body is not a single call statement. */
function singleCallOf(body: HirBlock): HirCall | null {
  if (body.value !== null || body.statements.length !== 1) return null;
  const only = body.statements[0];
  if (only === undefined || only.kind !== "exprStmt") return null;
  return only.expression.kind === "call" ? only.expression : null;
}

/** True for the patterns that match anything and bind nothing (or just the subject). */
function isDefaultPattern(pattern: HirPattern): boolean {
  return pattern.kind === "wildcardPat" || pattern.kind === "identPat";
}

/** True when `pattern` is a list pattern, or holds one anywhere inside it.
 *
 * A list pattern is the one pattern whose test cannot be a single bool register: its element
 * reads are only in bounds once the length has been checked, so the length check has to be a
 * branch that guards them. Every other pattern - and a list pattern with nothing else inside
 * it - takes the flat form of `emitTest`. */
function containsListPattern(pattern: HirPattern): boolean {
  switch (pattern.kind) {
    case "listPat":
      return true;
    case "tuplePat":
      return pattern.elements.some((element) => containsListPattern(element));
    case "structPat":
      return pattern.fields.some((field) => field.pattern !== null && containsListPattern(field.pattern));
    case "orPat":
      return containsListPattern(pattern.left) || containsListPattern(pattern.right);
    case "atPat":
      return containsListPattern(pattern.pattern);
    case "guardPat":
      return containsListPattern(pattern.pattern);
    default:
      return false;
  }
}

/* ------------------------------------------------------------- one function */

/** One lowering run over one function: the blocks, the registers, the scopes, the diagnostics. */
class FunctionLower {
  readonly blocks: BlockOut[] = [];
  readonly diagnostics: LowerDiagnostic[] = [];

  /** The block being filled, or `null` when the current path has terminated. */
  private cur: BlockOut | null = null;
  /** The next temporary number: `%0`, `%1`, ... */
  private nextTemp = 0;
  /** Every label reserved in this function. */
  private readonly labels = new Set<string>();
  /** The labels some terminator names; a block is created only for one of these. */
  private readonly targeted = new Set<string>();
  /** Every named register in use: the parameters, then the mutable locals. */
  private readonly named = new Set<string>();
  /** The named register of an unresolved name, so one name is one register. */
  private readonly implicit = new Map<string, string>();
  /** The SIR type of a register, when the lowering knows it. */
  private readonly types = new Map<string, string>();
  /** The lexical scopes: the last one wins. */
  private readonly scopes: Map<string, Binding>[] = [];
  /** The names the body assigns to. */
  private readonly assigned: Set<string>;

  constructor(
    private readonly fn: LowerableFunction,
    private readonly index: DeclIndex,
  ) {
    this.assigned = assignedNames(fn.body);
  }

  /* ----------------------------------------------------------- emission */

  private newTemp(): string {
    const temp = `%${this.nextTemp}`;
    this.nextTemp += 1;
    return temp;
  }

  private emit(opcode: SirOpcode, result: string | null, operands: readonly string[], type: string | null): void {
    this.cur?.instructions.push({ opcode, result, operands, type });
  }

  /** Emit an instruction that writes a fresh temporary, and return it. */
  private emitValue(opcode: SirOpcode, operands: readonly string[], type: string | null): string {
    const result = this.newTemp();
    this.emit(opcode, result, operands, annotate(type));
    if (type !== null) this.types.set(result, type);
    return result;
  }

  /** Emit a terminator and leave the current path dead. */
  private terminate(opcode: SirOpcode, operands: readonly string[], type: string | null = null): void {
    if (this.cur === null) return;
    this.emit(opcode, null, operands, type);
    this.cur = null;
  }

  private freshLabel(hint: string): string {
    const cleaned = hint.replace(/[^A-Za-z0-9_.]/g, "_");
    const base = LABEL_BODY_RE.test(cleaned) ? cleaned : `b_${cleaned}`;
    let label = base;
    let n = 1;
    while (this.labels.has(label)) {
      n += 1;
      label = `${base}.${n}`;
    }
    this.labels.add(label);
    return label;
  }

  /** Create the block a reserved label names and make it the current one. */
  private openLabeled(label: string): void {
    const block: BlockOut = { label, instructions: [] };
    this.blocks.push(block);
    this.cur = block;
  }

  /** Jump to `label` from the current block; returns the label of the block that jumped, or
   *  `null` when the current path was already dead. */
  private jumpTo(label: string): string | null {
    if (this.cur === null) return null;
    const from = this.cur.label;
    this.emit("jump", null, [label], null);
    this.targeted.add(label);
    this.cur = null;
    return from;
  }

  /** Branch on a bool register; both targets are named and so become live. */
  private branchTo(cond: string, thenLabel: string, elseLabel: string): void {
    if (this.cur === null) return;
    this.emit("branch", null, [cond, "?", thenLabel], elseLabel);
    this.targeted.add(thenLabel);
    this.targeted.add(elseLabel);
    this.cur = null;
  }

  /** Open a join block when something jumps to it; otherwise the path stays dead. */
  private openJoin(label: string): boolean {
    if (!this.targeted.has(label)) {
      this.cur = null;
      return false;
    }
    this.openLabeled(label);
    return true;
  }

  /* ------------------------------------------------------------ registers */

  private namedRegister(name: string): string {
    const body = REG_BODY_RE.test(name) ? name : name.replace(/[^A-Za-z0-9_]/g, "_");
    const stem = body.length === 0 || /^[0-9]+$/.test(body) ? `v_${body}` : body;
    let reg = `%${stem}`;
    let n = 1;
    while (this.named.has(reg)) {
      n += 1;
      reg = `%${stem}_${n}`;
    }
    this.named.add(reg);
    return reg;
  }

  /** The named register of a name that is not bound: a module-level const, a function used as
   *  a value, or a global the type checker would have resolved. */
  private implicitReg(name: string): string {
    const known = this.implicit.get(name);
    if (known !== undefined) return known;
    const reg = this.namedRegister(name);
    this.implicit.set(name, reg);
    return reg;
  }

  private typeOf(reg: string): string | null {
    return this.types.get(reg) ?? null;
  }

  /* -------------------------------------------------------------- scopes */

  private pushScope(): void {
    this.scopes.push(new Map());
  }

  private popScope(): void {
    this.scopes.pop();
  }

  private bind(name: string, reg: string, type: string | null): void {
    this.scopes[this.scopes.length - 1]?.set(name, { reg, type });
  }

  private lookup(name: string): Binding | null {
    for (let i = this.scopes.length - 1; i >= 0; i -= 1) {
      const found = this.scopes[i]?.get(name);
      if (found !== undefined) return found;
    }
    return null;
  }

  private report(code: LowerDiagnosticCode, cause: string, span: Span | null): void {
    const record = LOWER_DIAGNOSTIC_RECORDS[code];
    this.diagnostics.push({
      code: record.code,
      title: record.title,
      cause,
      fix: record.fix,
      fn: this.fn.name,
      span,
      sirCode: null,
    });
  }

  /* ------------------------------------------------------------ the pass */

  /** Lower the whole function: the parameters, the entry block, the body, the final return. */
  run(): SirFunction {
    const params: SirParam[] = [];
    this.pushScope();
    for (const param of this.fn.params) {
      const reg = this.namedRegister(param.name);
      const type = sirTypeOf(param.type);
      params.push({ name: reg, type: type ?? "T" });
      if (type !== null) this.types.set(reg, type);
      this.bind(param.name, reg, type);
    }

    this.labels.add("entry");
    this.openLabeled("entry");
    const value = this.lowerBlock(this.fn.body);
    /* The body may already have returned or thrown; the entry (or the join it fell into) may
     * still be open, and a function must not fall off its last block (SIR-E001). A block that
     * ends in an expression returns it. */
    if (this.cur !== null) this.terminate("return", value === null ? [] : [value]);

    return {
      name: this.fn.name,
      params,
      result: sirTypeOf(this.fn.returnType) ?? "unit",
      blocks: this.blocks.map((block): SirBlock => ({ label: block.label, instructions: block.instructions })),
    };
  }

  /* ---------------------------------------------------------- statements */

  /** Lower a block: its statements in order, then its value expression when it has one.
   *  Returns the register the value lives in, or `null` when the block has no value or the
   *  path through it has terminated. */
  private lowerBlock(block: HirBlock): string | null {
    this.pushScope();
    for (const stmt of block.statements) this.lowerStmt(stmt);
    let value: string | null = null;
    if (block.value !== null) value = this.lowerExpr(block.value);
    this.popScope();
    return value;
  }

  private lowerStmt(stmt: HirStmt): void {
    if (this.cur === null) return;
    switch (stmt.kind) {
      case "block":
        this.lowerBlock(stmt);
        return;
      case "letStmt":
        this.lowerLet(stmt);
        return;
      case "exprStmt":
        this.lowerExpr(stmt.expression);
        return;
      case "ifStmt":
        this.lowerIfStmt(stmt);
        return;
      case "whileStmt":
        this.lowerWhile(stmt);
        return;
      case "forStmt":
        this.lowerFor(stmt);
        return;
      case "returnStmt":
        this.lowerReturn(stmt.value);
        return;
      case "tryStmt":
        this.lowerTry(stmt.body, stmt.catches);
        return;
      case "throwStmt": {
        const value = this.lowerExpr(stmt.value);
        if (this.cur === null) return;
        /* The value was not lowered (and is already reported): throw a placeholder so the
         * block still ends in a terminator. */
        this.terminate("throw", [value ?? this.emitValue("const", ["0"], "int")]);
        return;
      }
      case "deferStmt":
        this.lowerDefer(stmt.body, stmt.span);
        return;
      case "guardStmt":
        this.lowerGuard(stmt);
        return;
    }
  }

  /** `let name = e`: an immutable binding is the value's own temporary; a mutable one (or one
   *  that is assigned to) is a named register written with `copy`. */
  private lowerLet(stmt: Extract<HirStmt, { kind: "letStmt" }>): void {
    const value = stmt.initializer === null ? null : this.lowerInitializer(stmt.initializer, stmt.type);
    if (this.cur === null) return;
    const declared = sirTypeOf(stmt.type);
    const valueType = value === null ? null : this.typeOf(value);
    const type = declared ?? valueType;

    if (stmt.mutable || this.assigned.has(stmt.name)) {
      const reg = this.namedRegister(stmt.name);
      if (type !== null) this.types.set(reg, type);
      if (value !== null) {
        this.emit("copy", reg, [value], annotate(type));
      }
      this.bind(stmt.name, reg, type);
      return;
    }
    if (value === null) {
      /* `let x: T` with no initialiser and no assignment: a named register with no definition.
       * A named register is a binding of the source, so the verifier does not require one. */
      const reg = this.namedRegister(stmt.name);
      if (type !== null) this.types.set(reg, type);
      this.bind(stmt.name, reg, type);
      return;
    }
    this.bind(stmt.name, value, type);
  }

  /** Lower a `let` initialiser, handing a `list[T]` annotation to a list literal so an empty
   *  `[]` takes its element type from the annotation the source wrote. */
  private lowerInitializer(expr: HirExpr, type: HirType | null): string | null {
    if (expr.kind === "listLiteral") {
      const hint = this.listElementHint(type);
      if (hint !== null) return this.lowerListLiteral(expr, hint);
    }
    return this.lowerExpr(expr);
  }

  /** The `T` of a `list[T]` annotation, or `null` when the annotation is not a list of one
   *  nameable element type. */
  private listElementHint(type: HirType | null): string | null {
    if (type === null || type.kind !== "typeRef" || type.name !== "list") return null;
    const arg = type.args[0];
    if (arg === undefined || type.args.length !== 1) return null;
    const element = sirTypeOf(arg);
    return element !== null && isListElementType(element) ? element : null;
  }

  private lowerReturn(valueExpr: HirExpr | null): void {
    const value = valueExpr === null ? null : this.lowerExpr(valueExpr);
    if (this.cur === null) return;
    if (valueExpr !== null && value === null) {
      /* The value expression was not lowered (it is already reported); a bare `return` keeps
       * the block terminated rather than leaving a hole. */
      this.terminate("return", []);
      return;
    }
    this.terminate("return", value === null ? [] : [value]);
  }

  /** `if` as a statement: a branch, a block per arm, and one join block when a path falls in. */
  private lowerIfStmt(stmt: HirIfStmt): void {
    const joinLabel = this.freshLabel("join");
    this.lowerIfArm(stmt, joinLabel);
    this.openJoin(joinLabel);
  }

  /** The branch and the arm blocks of one `if` (or of the `else if` of a chain), all jumping
   *  to `joinLabel`. */
  private lowerIfArm(stmt: HirIfStmt, joinLabel: string): void {
    const cond = this.lowerCondition(stmt.condition);
    if (cond === null || this.cur === null) return;
    const thenLabel = this.freshLabel("then");
    const elseLabel = this.freshLabel("else");
    this.branchTo(cond, thenLabel, elseLabel);

    this.openLabeled(thenLabel);
    this.lowerBlock(stmt.then);
    this.jumpTo(joinLabel);

    this.openLabeled(elseLabel);
    const otherwise = stmt.else;
    if (otherwise === null) {
      this.jumpTo(joinLabel);
    } else if (otherwise.kind === "ifStmt") {
      this.lowerIfArm(otherwise, joinLabel);
    } else {
      this.lowerBlock(otherwise);
      this.jumpTo(joinLabel);
    }
  }

  /** `while cond { body }`: `while.head` tests, `while.body` runs and jumps back. */
  private lowerWhile(stmt: Extract<HirStmt, { kind: "whileStmt" }>): void {
    const headLabel = this.freshLabel("while.head");
    const bodyLabel = this.freshLabel("while.body");
    const exitLabel = this.freshLabel("while.exit");
    this.jumpTo(headLabel);
    this.openLabeled(headLabel);
    const cond = this.lowerCondition(stmt.condition);
    if (cond === null || this.cur === null) {
      this.cur = null;
      return;
    }
    this.branchTo(cond, bodyLabel, exitLabel);
    this.openLabeled(bodyLabel);
    this.lowerBlock(stmt.body);
    this.jumpTo(headLabel);
    this.openJoin(exitLabel);
  }

  /** `for pattern in iterable { body }`: `list_iter` once, then `iter_next` in the head. The
   *  `Option` `iter_next` returns is read with `enum_tag` (Some = 0) and `enum_payload`. */
  private lowerFor(stmt: Extract<HirStmt, { kind: "forStmt" }>): void {
    const iterable = this.lowerExpr(stmt.iterable);
    if (iterable === null || this.cur === null) return;
    const iterator = this.namedRegister("it");
    this.emit("list_iter", iterator, [iterable], null);
    this.types.set(iterator, "iter");

    const headLabel = this.freshLabel("for.head");
    const bodyLabel = this.freshLabel("for.body");
    const exitLabel = this.freshLabel("for.exit");
    this.jumpTo(headLabel);

    this.openLabeled(headLabel);
    const next = this.emitValue("iter_next", [iterator], null);
    const tag = this.emitValue("enum_tag", [next], "int");
    const some = this.emitValue("const", ["0"], "int");
    const has = this.emitValue("eq", [tag, "==", some], "bool");
    this.branchTo(has, bodyLabel, exitLabel);

    this.openLabeled(bodyLabel);
    const element = this.emitValue("enum_payload", [`${next}.0`], null);
    this.pushScope();
    this.bindPattern(stmt.pattern, element);
    this.lowerBlock(stmt.body);
    this.popScope();
    this.jumpTo(headLabel);

    this.openJoin(exitLabel);
  }

  /** `try { body } catch name { ... }`: a protected region and one handler.
   *
   * `catch_tag` dispatches on a tag, and a Setu catch clause carries no tag - only a binding
   * name - so only the first clause is lowered; a second one is reported
   * (`SIR-LOWER-TRY-CLAUSES`) rather than silently dropped. */
  private lowerTry(body: HirBlock, catches: readonly HirCatchClause[]): void {
    const handlerLabel = this.freshLabel("catch.handler");
    const afterLabel = this.freshLabel("try.after");
    this.emit("try_start", null, [handlerLabel], null);
    this.targeted.add(handlerLabel);
    this.lowerBlock(body);
    if (this.cur !== null) {
      this.emit("try_end", null, [], null);
      this.jumpTo(afterLabel);
    }

    this.openLabeled(handlerLabel);
    const caught = this.namedRegister("exc");
    const clause = catches[0];
    if (clause === undefined) {
      this.jumpTo(afterLabel);
      this.openJoin(afterLabel);
      return;
    }
    if (catches.length > 1) {
      const first = catches[1];
      this.report(
        "SIR-LOWER-TRY-CLAUSES",
        `${catches.length} catch clauses, ${catches.length - 1} not lowered: the clause after \`${clause.name ?? "_"}\` names no tag to dispatch on`,
        first?.span ?? clause.span,
      );
    }
    const clauseLabel = this.freshLabel("catch.clause");
    this.emit("catch_tag", null, [caught, "{", "_", "=>", clauseLabel, "}"], null);
    this.targeted.add(clauseLabel);
    this.cur = null;

    this.openLabeled(clauseLabel);
    this.pushScope();
    if (clause.name !== null) this.bind(clause.name, caught, null);
    this.lowerBlock(clause.body);
    this.popScope();
    this.jumpTo(afterLabel);
    this.openJoin(afterLabel);
  }

  /** `defer body`: one call becomes `defer_push`; anything else is reported and run in place. */
  private lowerDefer(body: HirBlock, span: Span): void {
    const call = singleCallOf(body);
    if (call === null) {
      this.report("SIR-LOWER-DEFER-SHAPE", "the defer body is not one call statement", span);
      this.lowerBlock(body);
      return;
    }
    const callee = this.calleeText(call);
    if (callee === null) {
      this.report("SIR-LOWER-UNSUPPORTED", "the defer call's callee is not lowered", call.span);
      return;
    }
    const args: string[] = [];
    for (const arg of call.args) {
      const value = this.lowerExpr(arg.value);
      if (value === null || this.cur === null) return;
      args.push(value);
    }
    this.emit("defer_push", null, [`${callee}(${args.join(", ")})`], null);
  }

  /** `guard cond else { body }`: the body runs when the condition is false. */
  private lowerGuard(stmt: Extract<HirStmt, { kind: "guardStmt" }>): void {
    const cond = this.lowerCondition(stmt.condition);
    if (cond === null || this.cur === null) return;
    const joinLabel = this.freshLabel("guard.join");
    const elseLabel = this.freshLabel("guard.else");
    this.branchTo(cond, joinLabel, elseLabel);
    this.openLabeled(elseLabel);
    this.lowerBlock(stmt.body);
    this.jumpTo(joinLabel);
    this.openJoin(joinLabel);
  }

  /* ---------------------------------------------------------- expressions */

  private lowerExpr(expr: HirExpr): string | null {
    if (this.cur === null) return null;
    switch (expr.kind) {
      case "listLiteral":
        return this.lowerListLiteral(expr);
      case "literal":
        return this.lowerLiteral(expr.literalKind, expr.text);
      case "ident": {
        const binding = this.lookup(expr.name);
        if (binding !== null) return binding.reg;
        /* A bare `None` is the empty `Option`; the lowercase `none` is a literal, handled
         * above. A function the module declares with that name still wins. */
        if ((expr.name === "None" || expr.name === "none") && !this.index.returns.has(expr.name)) {
          return this.emitValue("enum_new", ["Option.None"], "Option.None");
        }
        return this.implicitReg(expr.name);
      }
      case "call":
        return this.lowerCall(expr);
      case "binary":
        return this.lowerBinary(expr);
      case "unary":
        return this.lowerUnary(expr);
      case "ifExpr":
        return this.lowerIfExpr(expr);
      case "matchExpr":
        return this.lowerMatch(expr);
      case "lambda": {
        this.report("SIR-LOWER-UNSUPPORTED", "a lambda expression is not lowered to SIR", expr.span);
        return null;
      }
      case "pipe":
        return this.lowerPipe(expr);
      case "assign":
        return this.lowerAssign(expr);
      case "member":
        return this.lowerMember(expr);
      case "index":
        return this.lowerIndex(expr);
    }
  }

  /** `[a, b, c]`: `list_new %l = list[T]()` and one `list_push %l, %v` per element.
   *
   * The elements are lowered first, in source order, so an element that is itself a list
   * literal is built before the list that holds it. `T` is the elements' shared SIR type when
   * they all have the same one, and the signature's `T` otherwise (an empty list, or elements
   * of different types), and the annotation of a `let` (`let xs: list[int] = []`) when the
   * elements give none. The list's type is kept in the type map so a `phi` or a `copy` that
   * carries the list knows what it carries; the instruction itself carries no `: type`,
   * because the page gives `list_new` the result type `unit`. */
  private lowerListLiteral(
    expr: Extract<HirExpr, { kind: "listLiteral" }>,
    hint: string | null = null,
  ): string | null {
    const elements: string[] = [];
    for (const element of expr.elements) {
      const value = this.lowerExpr(element);
      if (value === null || this.cur === null) return null;
      elements.push(value);
    }
    const elementType = this.elementTypeOf(elements) ?? hint ?? "T";
    const list = this.newTemp();
    this.emit("list_new", list, [`list[${elementType}]()`], null);
    this.types.set(list, `list[${elementType}]`);
    for (const value of elements) this.emit("list_push", null, [`${list},`, value], null);
    return list;
  }

  /** The `T` of `list[T]()` for a lowered list's element registers: their shared SIR type
   *  when they all have the same one that a list can name, else `null`. */
  private elementTypeOf(elements: readonly string[]): string | null {
    const first = elements[0];
    if (first === undefined) return null;
    const type = this.typeOf(first);
    if (type === null || !isListElementType(type)) return null;
    for (const element of elements) {
      if (this.typeOf(element) !== type) return null;
    }
    return type;
  }

  private lowerLiteral(kind: LiteralKind, text: string): string | null {
    if (kind === "none") return this.emitValue("enum_new", ["Option.None"], null);
    const type = literalType(kind);
    if (type === null) return null;
    return this.emitValue("const", [literalText(text)], type);
  }

  /** `+ - * / %` and the comparisons. Floats take `fadd`/`fdiv`, strings `str_concat`; an `int`
   *  beside a `float` widens with `cast_int_float`; the comparisons with no opcode of their
   *  own (`<=`, `>`, `>=`) are a mirrored `cmp` and `not`. */
  private lowerBinary(expr: Extract<HirExpr, { kind: "binary" }>): string | null {
    if (expr.op === "&&" || expr.op === "||" || expr.op === "and" || expr.op === "or") {
      return this.lowerShortCircuit(expr);
    }
    if (expr.op === "??") return this.lowerCoalesce(expr);
    const left = this.lowerExpr(expr.left);
    if (left === null || this.cur === null) return null;
    const right = this.lowerExpr(expr.right);
    if (right === null || this.cur === null) return null;

    /* `1 + 2.5` and `1 == 1.0`: the int operand widens to float (IR-033 `cast_int_float`). */
    let a = left;
    let b = right;
    const leftType = this.typeOf(a);
    const rightType = this.typeOf(b);
    if (leftType === "float" && rightType === "int") b = this.emitValue("cast_int_float", [b], "float");
    else if (rightType === "float" && leftType === "int") a = this.emitValue("cast_int_float", [a], "float");

    const isFloat = this.typeOf(a) === "float" || this.typeOf(b) === "float";
    const isString = this.typeOf(a) === "string" || this.typeOf(b) === "string";

    switch (expr.op) {
      case "+":
        if (isString) return this.emitValue("str_concat", [a, "+", b], "string");
        if (isFloat) return this.emitValue("fadd", [a, "+", b], "float");
        return this.emitValue("add", [a, "+", b], "int");
      case "-":
        if (isFloat) return this.reportUnsupported(expr, "`-` on float: the SIR has no float subtract");
        return this.emitValue("sub", [a, "-", b], "int");
      case "*":
        if (isFloat) return this.reportUnsupported(expr, "`*` on float: the SIR has no float multiply");
        return this.emitValue("mul", [a, "*", b], "int");
      case "/":
        if (isFloat) return this.emitValue("fdiv", [a, "/", b], "float");
        return this.emitValue("div", [a, "/", b], "int");
      case "%":
        if (isFloat) return this.reportUnsupported(expr, "`%` on float: the SIR has no float remainder");
        return this.emitValue("rem", [a, "%", b], "int");
      case "==":
        return this.emitValue("eq", [a, "==", b], "bool");
      case "!=": {
        const eq = this.emitValue("eq", [a, "==", b], "bool");
        return this.emitValue("not", [`!${eq}`], "bool");
      }
      case "<":
        return this.emitValue("cmp", [a, "<", b], "bool");
      case ">":
        return this.emitValue("cmp", [b, "<", a], "bool");
      case "<=": {
        const cmp = this.emitValue("cmp", [b, "<", a], "bool");
        return this.emitValue("not", [`!${cmp}`], "bool");
      }
      case ">=": {
        const cmp = this.emitValue("cmp", [a, "<", b], "bool");
        return this.emitValue("not", [`!${cmp}`], "bool");
      }
      default:
        return this.reportUnsupported(expr, `the operator \`${expr.op}\` has no SIR instruction`);
    }
  }

  /** `a ?? b`: the default operator. The tag of the `Option`/`Result` decides - `None` and `Err`
   *  are the tag 1 - and the payload of a present value is read with `enum_payload`. */
  private lowerCoalesce(expr: Extract<HirExpr, { kind: "binary" }>): string | null {
    const left = this.lowerExpr(expr.left);
    if (left === null || this.cur === null) return null;
    const joinLabel = this.freshLabel("coalesce.join");
    const someLabel = this.freshLabel("coalesce.some");
    const noneLabel = this.freshLabel("coalesce.none");
    const tag = this.emitValue("enum_tag", [left], "int");
    const absent = this.emitValue("const", ["1"], "int");
    const isAbsent = this.emitValue("eq", [tag, "==", absent], "bool");
    this.branchTo(isAbsent, noneLabel, someLabel);

    this.openLabeled(someLabel);
    const payload = this.emitValue("enum_payload", [`${left}.0`], null);
    const somePred = this.jumpTo(joinLabel);

    this.openLabeled(noneLabel);
    const fallback = this.lowerExpr(expr.right);
    const nonePred = this.jumpTo(joinLabel);

    if (!this.openJoin(joinLabel)) return null;
    const entries: string[] = [];
    if (somePred !== null) entries.push(`${somePred}: ${payload}`);
    if (nonePred !== null && fallback !== null) entries.push(`${nonePred}: ${fallback}`);
    if (entries.length === 0) return null;
    return this.emitValue("phi", [`[${entries.join(", ")}]`], this.typeOf(payload));
  }

  /** Lower a condition. When the expression is not lowered the construct is already reported,
   *  so a `const false` stands in and the block still ends in a branch (SIR-E001). */
  private lowerCondition(expr: HirExpr): string | null {
    const cond = this.lowerExpr(expr);
    if (cond !== null) return cond;
    if (this.cur === null) return null;
    return this.constBool(false);
  }

  /** `a && b` / `a and b` and `a || b` / `a or b`: a branch, a block for the right operand,
   *  and a `phi`. */
  private lowerShortCircuit(expr: Extract<HirExpr, { kind: "binary" }>): string | null {
    const left = this.lowerExpr(expr.left);
    if (left === null || this.cur === null) return null;
    const joinLabel = this.freshLabel("sc.join");
    const rhsLabel = this.freshLabel("sc.rhs");
    const fromLeft = this.cur.label;
    if (expr.op === "&&" || expr.op === "and") this.branchTo(left, rhsLabel, joinLabel);
    else this.branchTo(left, joinLabel, rhsLabel);

    this.openLabeled(rhsLabel);
    const right = this.lowerExpr(expr.right);
    const fromRhs = this.jumpTo(joinLabel);
    if (!this.openJoin(joinLabel)) return null;
    if (right === null || fromRhs === null) return null;
    const entries = [`${fromLeft}: ${left}`, `${fromRhs}: ${right}`];
    return this.emitValue("phi", [`[${entries.join(", ")}]`], "bool");
  }

  private lowerUnary(expr: Extract<HirExpr, { kind: "unary" }>): string | null {
    const operand = this.lowerExpr(expr.operand);
    if (operand === null || this.cur === null) return null;
    switch (expr.op) {
      case "!":
        return this.emitValue("not", [`!${operand}`], "bool");
      case "-": {
        if (this.typeOf(operand) === "float") {
          return this.reportUnsupported(expr, "unary `-` on float: the SIR has no float negate");
        }
        const zero = this.emitValue("const", ["0"], "int");
        return this.emitValue("sub", [zero, "-", operand], "int");
      }
      default:
        return this.reportUnsupported(expr, `the unary operator \`${expr.op}\` has no SIR instruction`);
    }
  }

  private reportUnsupported(node: { readonly span: Span }, cause: string): null {
    this.report("SIR-LOWER-UNSUPPORTED", cause, node.span);
    return null;
  }

  /** The callee of a call as the operand text of a direct call: a declared function or a
   *  builtin keeps its name, a bound local becomes its register, a member becomes `obj.m`. */
  private calleeText(call: HirCall): string | null {
    const callee = call.callee;
    if (callee.kind === "ident") {
      const binding = this.lookup(callee.name);
      return binding !== null ? binding.reg : callee.name;
    }
    if (callee.kind === "member") return this.memberText(callee);
    return null;
  }

  /** `obj.m` as call text: the object's register when it is bound, else the name as written. */
  private memberText(member: Extract<HirExpr, { kind: "member" }>): string | null {
    if (member.object.kind === "ident") {
      const binding = this.lookup(member.object.name);
      if (binding === null) return `${member.object.name}.${member.name}`;
    }
    const object = this.lowerExpr(member.object);
    if (object === null) return null;
    return `${object}.${member.name}`;
  }

  /** Lower the arguments of a call to their registers, or `null` when one is not lowered. */
  private lowerArgs(call: HirCall): string[] | null {
    const args: string[] = [];
    for (const arg of call.args) {
      const value = this.lowerExpr(arg.value);
      if (value === null || this.cur === null) return null;
      args.push(value);
    }
    return args;
  }

  private lowerCall(expr: HirCall): string | null {
    const callee = expr.callee;

    if (callee.kind === "ident") {
      const name = callee.name;
      /* A function the module declares is always a call, even when it is named like a
       * builtin: the source's own declaration wins. */
      if (!this.index.returns.has(name)) {
        if (name === "Some" || name === "Ok" || name === "Err") {
          const args = this.lowerArgs(expr);
          if (args === null) return null;
          const variant = name === "Some" ? "Option.Some" : name === "Ok" ? "Result.Ok" : "Result.Err";
          const text = args.length === 0 ? variant : `${variant}(${args.join(", ")})`;
          return this.emitValue("enum_new", [text], variant);
        }
        if (name === "None") return this.emitValue("enum_new", ["Option.None"], "Option.None");
        if (name === "panic") {
          const args = this.lowerArgs(expr);
          if (args === null) return null;
          const message = args[0];
          if (message === undefined) return this.reportUnsupported(expr, "`panic` needs one argument");
          this.terminate("panic", [message]);
          return null;
        }
        if (name === "assert") {
          const args = this.lowerArgs(expr);
          if (args === null) return null;
          const cond = args[0];
          const message = args[1];
          if (cond === undefined || message === undefined) {
            return this.reportUnsupported(expr, "`assert` needs a condition and a message");
          }
          this.emit("assert", null, [`${cond},`, message], null);
          return null;
        }
        const struct = this.index.structs.get(name);
        if (struct !== undefined) return this.lowerStructNew(expr, struct);
      }
    }

    if (callee.kind === "member") {
      const enumDecl = callee.object.kind === "ident" ? this.index.enums.get(callee.object.name) : undefined;
      if (enumDecl !== undefined) {
        const args = this.lowerArgs(expr);
        if (args === null) return null;
        const name = `${enumDecl.name}.${callee.name}`;
        const text = args.length === 0 ? name : `${name}(${args.join(", ")})`;
        return this.emitValue("enum_new", [text], enumDecl.name);
      }
    }

    /* A method call on a value: `obj.method(args)`. */
    if (callee.kind === "member" && callee.object.kind === "ident" && this.lookup(callee.object.name) !== null) {
      const receiver = this.lookup(callee.object.name);
      if (receiver === null) return null;
      const args = this.lowerArgs(expr);
      if (args === null) return null;
      const text = args.length === 0
        ? `${receiver.reg}.${callee.name}()`
        : `${receiver.reg}.${callee.name}(${args.join(", ")})`;
      return this.emitValue("method_call", [text], null);
    }
    if (callee.kind === "member" && callee.object.kind !== "ident") {
      const receiver = this.lowerExpr(callee.object);
      if (receiver === null || this.cur === null) return null;
      const args = this.lowerArgs(expr);
      if (args === null) return null;
      const text = args.length === 0
        ? `${receiver}.${callee.name}()`
        : `${receiver}.${callee.name}(${args.join(", ")})`;
      return this.emitValue("method_call", [text], null);
    }

    const target = this.calleeText(expr);
    if (target === null) return this.reportUnsupported(expr, "the call's callee is not lowered");
    const args = this.lowerArgs(expr);
    if (args === null) return null;
    const direct = callee.kind === "ident" && this.lookup(callee.name) === null;
    const resultType = direct ? (this.index.returns.get(callee.name) ?? null) : null;
    return this.emitValue("call", [`${target}(${args.join(", ")})`], resultType);
  }

  /** `Point(x, y)`: `struct_new %d = Point { x: %a, y: %b }`, in the struct's field order. */
  private lowerStructNew(expr: HirCall, struct: HirStruct): string | null {
    const args = this.lowerArgs(expr);
    if (args === null) return null;
    if (args.length !== struct.fields.length) {
      return this.reportUnsupported(
        expr,
        `\`${struct.name}\` has ${struct.fields.length} field(s), but the construction passes ${args.length} argument(s)`,
      );
    }
    /* A named argument says which field it is; a positional one takes the field in order. */
    const byName = new Map<string, string>();
    const positional: string[] = [];
    for (let i = 0; i < expr.args.length; i += 1) {
      const arg = expr.args[i];
      const value = args[i];
      if (arg === undefined || value === undefined) continue;
      if (arg.name !== null) byName.set(arg.name, value);
      else positional.push(value);
    }
    const operands: string[] = [struct.name, "{"];
    let next = 0;
    for (let i = 0; i < struct.fields.length; i += 1) {
      const field = struct.fields[i];
      if (field === undefined) continue;
      const named = byName.get(field.name);
      const value = named ?? positional[next];
      if (named === undefined) next += 1;
      if (value === undefined) {
        return this.reportUnsupported(expr, `\`${struct.name}\` has no value for the field \`${field.name}\``);
      }
      const last = i === struct.fields.length - 1;
      operands.push(`${field.name}:`, last ? value : `${value},`);
    }
    operands.push("}");
    return this.emitValue("struct_new", operands, struct.name);
  }

  /** `a |> f` is `f(a)`; `a |> obj.m` is `obj.m(a)`. */
  private lowerPipe(expr: Extract<HirExpr, { kind: "pipe" }>): string | null {
    const left = this.lowerExpr(expr.left);
    if (left === null || this.cur === null) return null;
    const right = expr.right;
    if (right.kind === "call") {
      const target = this.calleeText(right);
      if (target === null) return this.reportUnsupported(expr, "the right side of `|>` is not lowered");
      const rest = this.lowerArgs(right);
      if (rest === null) return null;
      const args = [left, ...rest];
      const direct = right.callee.kind === "ident" && this.lookup(right.callee.name) === null;
      const resultType = direct && right.callee.kind === "ident"
        ? (this.index.returns.get(right.callee.name) ?? null)
        : null;
      return this.emitValue("call", [`${target}(${args.join(", ")})`], resultType);
    }
    if (right.kind === "ident") {
      return this.emitValue("call", [`${right.name}(${left})`], this.index.returns.get(right.name) ?? null);
    }
    if (right.kind === "member") {
      const receiver = this.memberText(right);
      if (receiver === null) return this.reportUnsupported(expr, "the right side of `|>` is not lowered");
      return this.emitValue("method_call", [`${receiver}(${left})`], null);
    }
    return this.reportUnsupported(expr, "the right side of `|>` is not a call");
  }

  /** `target = value`, `target += value`, `target -= value`. */
  private lowerAssign(expr: Extract<HirExpr, { kind: "assign" }>): string | null {
    const target = expr.target;

    if (target.kind === "ident") {
      const binding = this.lookup(target.name);
      const reg = binding !== null ? binding.reg : this.implicitReg(target.name);
      const type = binding !== null ? binding.type : null;
      const value = this.lowerExpr(expr.value);
      if (value === null || this.cur === null) return null;
      if (expr.op === "=") {
        this.emit("copy", reg, [value], annotate(type));
        if (type !== null) this.types.set(reg, type);
        return reg;
      }
      if (expr.op === "+=" || expr.op === "-=") {
        const sum = this.emitValue(expr.op === "+=" ? "add" : "sub", [reg, expr.op === "+=" ? "+" : "-", value], "int");
        this.emit("copy", reg, [sum], annotate(type ?? "int"));
        return reg;
      }
      return this.reportUnsupported(expr, `the assignment operator \`${expr.op}\` has no SIR instruction`);
    }

    if (target.kind === "member") {
      const object = this.lowerExpr(target.object);
      if (object === null || this.cur === null) return null;
      const value = this.lowerExpr(expr.value);
      if (value === null || this.cur === null) return null;
      const field = this.fieldAccess(object, target.name);
      this.emit("field_set", null, [field.text, "=", value], null);
      return value;
    }

    if (target.kind === "index") {
      const object = this.lowerExpr(target.object);
      if (object === null || this.cur === null) return null;
      const index = this.lowerExpr(target.index);
      if (index === null || this.cur === null) return null;
      const value = this.lowerExpr(expr.value);
      if (value === null || this.cur === null) return null;
      this.emit("index_set", null, [`${object}[${index}]`, "=", value], null);
      return value;
    }

    return this.reportUnsupported(expr, "the assignment target is not lowered");
  }

  /** The operand text of a field access and the field's type: the index when the struct is
   *  declared, the name otherwise. */
  private fieldAccess(reg: string, name: string): { text: string; type: string | null } {
    const owner = this.typeOf(reg);
    const decl = owner === null ? undefined : this.index.structs.get(owner);
    if (decl !== undefined) {
      const at = decl.fields.findIndex((field) => field.name === name);
      const field = at === -1 ? undefined : decl.fields[at];
      if (field !== undefined) return { text: `${reg}.${at}`, type: sirTypeOf(field.type) };
    }
    return { text: `${reg}.${name}`, type: null };
  }

  private lowerMember(expr: Extract<HirExpr, { kind: "member" }>): string | null {
    /* `Shape.Circle`: a unit variant of an enum the module declares is a value, not a field. */
    if (expr.object.kind === "ident") {
      const decl = this.index.enums.get(expr.object.name);
      if (decl !== undefined && decl.variants.some((variant) => variant.name === expr.name)) {
        return this.emitValue("enum_new", [`${decl.name}.${expr.name}`], decl.name);
      }
    }
    const object = this.lowerExpr(expr.object);
    if (object === null || this.cur === null) return null;
    const field = this.fieldAccess(object, expr.name);
    return this.emitValue("field_get", [field.text], field.type);
  }

  private lowerIndex(expr: Extract<HirExpr, { kind: "index" }>): string | null {
    const object = this.lowerExpr(expr.object);
    if (object === null || this.cur === null) return null;
    const index = this.lowerExpr(expr.index);
    if (index === null || this.cur === null) return null;
    return this.emitValue("index_get", [`${object}[${index}]`], null);
  }

  /* ------------------------------------------------------ control as value */

  /** `if c { a } else { b }` as a value: a `phi` in the join block. */
  private lowerIfExpr(expr: HirIfExpr): string | null {
    const cond = this.lowerCondition(expr.condition);
    if (cond === null || this.cur === null) return null;
    const joinLabel = this.freshLabel("if.join");
    const thenLabel = this.freshLabel("if.then");
    const elseLabel = this.freshLabel("if.else");
    this.branchTo(cond, thenLabel, elseLabel);

    this.openLabeled(thenLabel);
    const thenValue = this.lowerBlock(expr.then);
    const thenPred = this.jumpTo(joinLabel);

    this.openLabeled(elseLabel);
    const elseValue = expr.else.kind === "ifExpr" ? this.lowerIfExpr(expr.else) : this.lowerBlock(expr.else);
    const elsePred = this.jumpTo(joinLabel);

    const entries: string[] = [];
    if (thenPred !== null && thenValue !== null) entries.push(`${thenPred}: ${thenValue}`);
    if (elsePred !== null && elseValue !== null) entries.push(`${elsePred}: ${elseValue}`);
    if (!this.openJoin(joinLabel)) return null;
    /* Every arm fell through without a value: a phi with no entry is not a value. */
    if (entries.length === 0) return null;
    const type = thenValue !== null ? this.typeOf(thenValue) : elseValue !== null ? this.typeOf(elseValue) : null;
    return this.emitValue("phi", [`[${entries.join(", ")}]`], type);
  }

  /** `match subject { arms }`: a `switch` when every arm is a discriminant, a test block per
   *  arm otherwise; the arm bodies meet in a `phi`. */
  private lowerMatch(expr: HirMatchExpr): string | null {
    const subject = this.lowerExpr(expr.subject);
    if (subject === null || this.cur === null) return null;
    const arms = expr.arms;
    const joinLabel = this.freshLabel("match.join");
    const armLabels = arms.map((_, i) => this.freshLabel(`arm${i}`));

    const plan = this.switchPlan(arms, subject, armLabels);
    if (plan === null) {
      const linear = this.lowerMatchLinear(arms, armLabels, subject);
      if (linear === null) return null;
      return this.finishMatch(arms, armLabels, joinLabel, linear, null);
    }
    this.emitSwitch(plan, subject);
    return this.finishMatch(arms, armLabels, joinLabel, plan.bindings, plan.noMatch);
  }

  /** Emit the dispatch of the `switch` form: one instruction naming every arm's block. */
  private emitSwitch(plan: SwitchPlan, subject: string): void {
    const arms = plan.arms.map((arm) => `${arm.pattern} => ${arm.label}`);
    const text = `{ ${[...arms, `_ => ${plan.defaultLabel}`].join(", ")} }`;
    const operands = [...text.split(" ")];
    if (plan.opcode === "switch_val") {
      this.emit("switch_val", null, [subject, ...operands], null);
    } else {
      const tag = this.emitValue("enum_tag", [subject], "int");
      this.emit("switch_tag", null, [tag, ...operands], null);
    }
    this.cur = null;
    this.targeted.add(plan.defaultLabel);
    for (const arm of plan.arms) this.targeted.add(arm.label);
  }

  /** The arm bodies of a `match`, then the join block and its `phi`.
   *
   * `bindings` holds, per arm, the names the arm's pattern binds; `noMatch` is the label of the
   * block that panics when no arm matched (the linear form emits that block itself). */
  private finishMatch(
    arms: readonly HirMatchArm[],
    armLabels: readonly string[],
    joinLabel: string,
    bindings: readonly (readonly PatternBinding[])[],
    noMatch: string | null,
  ): string | null {
    const entries: string[] = [];
    const values: (string | null)[] = [];
    for (let i = 0; i < arms.length; i += 1) {
      const arm = arms[i];
      const label = armLabels[i];
      if (arm === undefined || label === undefined || !this.targeted.has(label)) continue;
      this.openLabeled(label);
      this.pushScope();
      for (const binding of bindings[i] ?? []) {
        this.scopes[this.scopes.length - 1]?.set(binding.name, binding.value);
      }
      const value = this.lowerExpr(arm.body);
      this.popScope();
      const pred = this.jumpTo(joinLabel);
      values[i] = value;
      if (pred !== null && value !== null) entries.push(`${pred}: ${value}`);
    }

    if (noMatch !== null && this.targeted.has(noMatch)) {
      this.openLabeled(noMatch);
      this.emitNoMatch();
    }
    if (!this.openJoin(joinLabel)) return null;
    if (entries.length === 0) return null;
    const first = values.find((value) => value !== null && value !== undefined) ?? null;
    const type = first === null ? null : this.typeOf(first);
    return this.emitValue("phi", [`[${entries.join(", ")}]`], type);
  }

  /** The linear form: one test block per arm, in arm order. Returns the bindings of each arm. */
  private lowerMatchLinear(
    arms: readonly HirMatchArm[],
    armLabels: readonly string[],
    subject: string,
  ): readonly (readonly PatternBinding[])[] | null {
    const perArm: PatternBinding[][] = arms.map(() => []);
    let index = 0;
    while (index < arms.length) {
      const arm = arms[index];
      if (arm === undefined) break;
      const bindings: PatternBinding[] = [];
      perArm[index] = bindings;
      const label = armLabels[index];
      if (label === undefined) return null;
      const nextLabel = this.freshLabel(index + 1 < arms.length ? `match.test${index + 1}` : "match.none");
      if (containsListPattern(arm.pattern)) {
        /* A list pattern branches on its length before it reads an element, so this arm's test
         * is a chain of blocks rather than one bool register. */
        this.emitBranchTest(arm.pattern, subject, bindings, label, nextLabel);
        this.openLabeled(nextLabel);
        index += 1;
        if (index >= arms.length) this.emitNoMatch();
        continue;
      }
      const cond = this.emitTest(arm.pattern, subject, bindings);
      if (this.cur === null) return null;
      if (cond === null) {
        /* The pattern matches anything: this arm is the default and the rest is dead. */
        this.jumpTo(label);
        break;
      }
      this.branchTo(cond, label, nextLabel);
      this.openLabeled(nextLabel);
      index += 1;
      if (index >= arms.length) this.emitNoMatch();
    }
    return perArm;
  }

  /** The block a `match` reaches when no arm matched: a `panic`, so the block is terminated. */
  private emitNoMatch(): void {
    if (this.cur === null) return;
    const message = this.emitValue("const", ['"no match"'], "string");
    this.terminate("panic", [message]);
  }

  /** Test one pattern against a register, emitting the instructions into the current block.
   *  Returns a bool register, or `null` when the pattern matches anything. The names the
   *  pattern binds are pushed to `bindings`. */
  private emitTest(pattern: HirPattern, subject: string, bindings: PatternBinding[]): string | null {
    switch (pattern.kind) {
      case "wildcardPat":
        return null;
      case "identPat":
        bindings.push({ name: pattern.name, value: { reg: subject, type: this.typeOf(subject) } });
        return null;
      case "literalPat": {
        const type = literalType(pattern.literalKind);
        if (type === null) {
          this.report("SIR-LOWER-UNSUPPORTED", "a `none` pattern is not lowered", pattern.span);
          return this.constBool(false);
        }
        const constant = this.emitValue("const", [literalText(pattern.text)], type);
        return this.emitValue("eq", [subject, "==", constant], "bool");
      }
      case "enumPat": {
        const tag = this.enumTag(pattern.enumName, pattern.variant, pattern.span);
        if (tag === null) return this.constBool(false);
        const tagReg = this.emitValue("enum_tag", [subject], "int");
        const tagValue = this.emitValue("const", [String(tag)], "int");
        return this.emitValue("eq", [tagReg, "==", tagValue], "bool");
      }
      case "atPat": {
        bindings.push({ name: pattern.name, value: { reg: subject, type: this.typeOf(subject) } });
        return this.emitTest(pattern.pattern, subject, bindings);
      }
      case "orPat": {
        const left = this.emitTest(pattern.left, subject, bindings);
        const right = this.emitTest(pattern.right, subject, bindings);
        if (left === null || right === null) return null;
        return this.emitValue("or", [left, "||", right], "bool");
      }
      case "guardPat": {
        const inner = this.emitTest(pattern.pattern, subject, bindings);
        const guard = this.lowerExpr(pattern.guard);
        if (guard === null) return inner;
        if (inner === null) return guard;
        return this.emitValue("and", [inner, "&&", guard], "bool");
      }
      case "structPat": {
        let cond: string | null = null;
        for (const field of pattern.fields) {
          const access = this.fieldAccess(subject, field.name);
          const value = this.emitValue("field_get", [access.text], access.type);
          let sub: string | null;
          if (field.pattern === null) {
            bindings.push({ name: field.name, value: { reg: value, type: access.type } });
            sub = null;
          } else {
            sub = this.emitTest(field.pattern, value, bindings);
          }
          cond = this.combineAnd(cond, sub);
        }
        return cond;
      }
      case "tuplePat": {
        let cond: string | null = null;
        for (let i = 0; i < pattern.elements.length; i += 1) {
          const element = pattern.elements[i];
          if (element === undefined) continue;
          const value = this.emitValue("tuple_get", [`${subject}.${i}`], null);
          cond = this.combineAnd(cond, this.emitTest(element, value, bindings));
        }
        return cond;
      }
      case "listPat":
        /* The flat test cannot guard the element reads, so every caller reaches a list pattern
         * through `emitBranchTest`; this is the safety net for one that does not. */
        this.report("SIR-LOWER-UNSUPPORTED", "a list pattern is not lowered by the flat pattern test", pattern.span);
        return this.constBool(false);
    }
  }

  /** Test one pattern against a register and branch: to `okLabel` when it matches, to
   *  `failLabel` when it does not. The current block is ended, and the names the pattern binds
   *  are pushed to `bindings`.
   *
   *  A pattern that holds no list pattern takes the flat form of `emitTest` - one bool register
   *  and one `branch`. A list pattern cannot: its element reads (`index_get`, IR-009, which
   *  traps out of bounds) are only safe once the length is known, so the test branches on
   *  `list_len` (IR-043) first and reads the elements in the block that branch guards. */
  private emitBranchTest(
    pattern: HirPattern,
    subject: string,
    bindings: PatternBinding[],
    okLabel: string,
    failLabel: string,
  ): void {
    if (this.cur === null) return;
    if (!containsListPattern(pattern)) {
      this.emitFlatBranchTest(pattern, subject, bindings, okLabel, failLabel);
      return;
    }
    switch (pattern.kind) {
      case "listPat": {
        const length = this.emitValue("list_len", [subject], "int");
        const count = this.emitValue("const", [String(pattern.elements.length)], "int");
        const exact = this.emitValue("eq", [length, "==", count], "bool");
        const readLabel = this.freshLabel("match.list");
        this.branchTo(exact, readLabel, failLabel);
        this.openLabeled(readLabel);
        const obligations: PatternObligation[] = [];
        for (let i = 0; i < pattern.elements.length; i += 1) {
          const element = pattern.elements[i];
          if (element === undefined) continue;
          const index = this.emitValue("const", [String(i)], "int");
          obligations.push({ pattern: element, subject: this.emitValue("index_get", [`${subject}[${index}]`], null) });
        }
        this.emitTestChain(obligations, bindings, okLabel, failLabel);
        return;
      }
      case "tuplePat": {
        const obligations: PatternObligation[] = [];
        for (let i = 0; i < pattern.elements.length; i += 1) {
          const element = pattern.elements[i];
          if (element === undefined) continue;
          obligations.push({ pattern: element, subject: this.emitValue("tuple_get", [`${subject}.${i}`], null) });
        }
        this.emitTestChain(obligations, bindings, okLabel, failLabel);
        return;
      }
      case "structPat": {
        const obligations: PatternObligation[] = [];
        for (const field of pattern.fields) {
          const access = this.fieldAccess(subject, field.name);
          const value = this.emitValue("field_get", [access.text], access.type);
          if (field.pattern === null) {
            bindings.push({ name: field.name, value: { reg: value, type: access.type } });
            continue;
          }
          obligations.push({ pattern: field.pattern, subject: value });
        }
        this.emitTestChain(obligations, bindings, okLabel, failLabel);
        return;
      }
      case "atPat": {
        bindings.push({ name: pattern.name, value: { reg: subject, type: this.typeOf(subject) } });
        this.emitBranchTest(pattern.pattern, subject, bindings, okLabel, failLabel);
        return;
      }
      case "orPat": {
        const rightLabel = this.freshLabel("match.or");
        this.emitBranchTest(pattern.left, subject, bindings, okLabel, rightLabel);
        if (!this.openJoin(rightLabel)) return;
        this.emitBranchTest(pattern.right, subject, bindings, okLabel, failLabel);
        return;
      }
      case "guardPat": {
        const guardLabel = this.freshLabel("match.guard");
        this.emitBranchTest(pattern.pattern, subject, bindings, guardLabel, failLabel);
        if (!this.openJoin(guardLabel)) return;
        const guard = this.lowerExpr(pattern.guard);
        if (this.cur === null) return;
        if (guard === null) this.jumpTo(okLabel);
        else this.branchTo(guard, okLabel, failLabel);
        return;
      }
      default:
        /* `containsListPattern` is false for a leaf pattern, so this is only reached when the
         * switch above matched none of them. */
        this.emitFlatBranchTest(pattern, subject, bindings, okLabel, failLabel);
        return;
    }
  }

  /** The flat form of `emitBranchTest`: one bool register from `emitTest`, then one `branch`. */
  private emitFlatBranchTest(
    pattern: HirPattern,
    subject: string,
    bindings: PatternBinding[],
    okLabel: string,
    failLabel: string,
  ): void {
    if (this.cur === null) return;
    const cond = this.emitTest(pattern, subject, bindings);
    if (this.cur === null) return;
    if (cond === null) this.jumpTo(okLabel);
    else this.branchTo(cond, okLabel, failLabel);
  }

  /** Test each obligation in turn: one that does not match branches to `failLabel`, and the
   *  last one branches to `okLabel` when it does. The current block must be open; it is ended.
   *  A pattern that needs a guard block (a list pattern) gets one per obligation.
   *
   *  Trailing patterns that match anything are bound first and in the same block: `[a, b]`
   *  needs the one block the length check guards and no other. */
  private emitTestChain(
    obligations: readonly PatternObligation[],
    bindings: PatternBinding[],
    okLabel: string,
    failLabel: string,
  ): void {
    let end = obligations.length;
    while (end > 0) {
      const tail = obligations[end - 1];
      if (tail === undefined) {
        end -= 1;
        continue;
      }
      if (tail.pattern.kind === "identPat") {
        bindings.push({ name: tail.pattern.name, value: { reg: tail.subject, type: this.typeOf(tail.subject) } });
        end -= 1;
        continue;
      }
      if (tail.pattern.kind === "wildcardPat") {
        end -= 1;
        continue;
      }
      break;
    }
    if (end === 0) {
      this.jumpTo(okLabel);
      return;
    }
    for (let i = 0; i < end; i += 1) {
      const obligation = obligations[i];
      if (obligation === undefined) continue;
      const last = i === end - 1;
      /* A pattern that matches anything in the middle of the chain binds and moves on in the
       * same block, with no guard of its own. */
      if (obligation.pattern.kind === "identPat") {
        bindings.push({
          name: obligation.pattern.name,
          value: { reg: obligation.subject, type: this.typeOf(obligation.subject) },
        });
        continue;
      }
      if (obligation.pattern.kind === "wildcardPat") continue;
      const next = last ? okLabel : this.freshLabel("match.next");
      this.emitBranchTest(obligation.pattern, obligation.subject, bindings, next, failLabel);
      if (last) return;
      if (!this.openJoin(next)) return;
    }
  }

  /** The tag of `Enum.Variant`, or `null` (with a diagnostic) when the module does not declare
   *  the enum or the variant. The tag is the variant's index in the enum's declaration. */
  private enumTag(enumName: string, variant: string, span: Span): number | null {
    const decl = this.index.enums.get(enumName);
    const at = decl === undefined ? -1 : decl.variants.findIndex((item) => item.name === variant);
    if (decl === undefined || at === -1) {
      this.report(
        "SIR-LOWER-UNKNOWN-VARIANT",
        `the pattern names \`${enumName}.${variant}\`, which no enum declaration of this module has`,
        span,
      );
      return null;
    }
    return at;
  }

  private constBool(value: boolean): string {
    return this.emitValue("const", [value ? "true" : "false"], "bool");
  }

  /** `a && b` when both are conditions, or whichever one there is. */
  private combineAnd(left: string | null, right: string | null): string | null {
    if (left === null) return right;
    if (right === null) return left;
    return this.emitValue("and", [left, "&&", right], "bool");
  }

  /** Bind a pattern's names to a register: for a `for` loop's element. */
  private bindPattern(pattern: HirPattern, reg: string): void {
    switch (pattern.kind) {
      case "wildcardPat":
        return;
      case "identPat":
        this.bind(pattern.name, reg, this.typeOf(reg));
        return;
      case "atPat":
        this.bind(pattern.name, reg, this.typeOf(reg));
        this.bindPattern(pattern.pattern, reg);
        return;
      case "tuplePat": {
        for (let i = 0; i < pattern.elements.length; i += 1) {
          const element = pattern.elements[i];
          if (element === undefined) continue;
          this.bindPattern(element, this.emitValue("tuple_get", [`${reg}.${i}`], null));
        }
        return;
      }
      case "listPat": {
        /* `for [a, b] in xs`: the length is checked before an element is read, and an element
         * that does not match ends the loop with the same `panic` a `match` reaches when no
         * arm matched - a `for` has no arm to fall through to. */
        if (this.cur === null) return;
        const length = this.emitValue("list_len", [reg], "int");
        const count = this.emitValue("const", [String(pattern.elements.length)], "int");
        const exact = this.emitValue("eq", [length, "==", count], "bool");
        const bindLabel = this.freshLabel("for.bind");
        const noMatchLabel = this.freshLabel("for.nomatch");
        this.branchTo(exact, bindLabel, noMatchLabel);
        this.openLabeled(noMatchLabel);
        this.emitNoMatch();
        this.openLabeled(bindLabel);
        for (let i = 0; i < pattern.elements.length; i += 1) {
          const element = pattern.elements[i];
          if (element === undefined) continue;
          const index = this.emitValue("const", [String(i)], "int");
          this.bindPattern(element, this.emitValue("index_get", [`${reg}[${index}]`], null));
        }
        return;
      }
      default:
        this.report(
          "SIR-LOWER-UNSUPPORTED",
          `the \`for\` loop binds a \`${pattern.kind}\` pattern, which is not lowered`,
          pattern.span,
        );
    }
  }

  /* -------------------------------------------------------------- switch */

  /** The `switch_val` / `switch_tag` form of a `match`, or `null` when the arms need the
   *  linear form. The form applies when every arm is a literal or enum discriminant, or a
   *  default, and the default (if any) is the last arm. */
  private switchPlan(arms: readonly HirMatchArm[], subject: string, armLabels: readonly string[]): SwitchPlan | null {
    if (arms.length === 0) return null;
    const discriminants: HirMatchArm[] = [];
    let defaultArm: HirMatchArm | null = null;
    for (let i = 0; i < arms.length; i += 1) {
      const arm = arms[i];
      if (arm === undefined) continue;
      if (isDefaultPattern(arm.pattern)) {
        if (i !== arms.length - 1) return null;
        defaultArm = arm;
        continue;
      }
      if (arm.pattern.kind !== "literalPat" && arm.pattern.kind !== "enumPat") return null;
      discriminants.push(arm);
    }
    if (discriminants.length === 0) return null;

    const allLiteral = discriminants.every((arm) => arm.pattern.kind === "literalPat");
    const allEnum = discriminants.every((arm) => arm.pattern.kind === "enumPat");
    if (!allLiteral && !allEnum) return null;

    const noMatch = this.freshLabel("match.none");
    const planArms: SwitchArm[] = [];
    const bindings: PatternBinding[][] = [];
    for (let i = 0; i < arms.length; i += 1) {
      const arm = arms[i];
      const label = armLabels[i] ?? noMatch;
      if (arm === undefined) continue;
      const bound: PatternBinding[] = [];
      if (arm.pattern.kind === "identPat") {
        bound.push({ name: arm.pattern.name, value: { reg: subject, type: this.typeOf(subject) } });
      }
      bindings.push(bound);
      if (isDefaultPattern(arm.pattern)) continue;
      if (arm.pattern.kind === "literalPat") {
        planArms.push({ pattern: literalText(arm.pattern.text), label });
        continue;
      }
      if (arm.pattern.kind === "enumPat") {
        const tag = this.enumTag(arm.pattern.enumName, arm.pattern.variant, arm.pattern.span);
        if (tag === null) continue;
        planArms.push({ pattern: String(tag), label });
      }
    }
    const lastLabel = armLabels[arms.length - 1] ?? noMatch;
    const defaultLabel = defaultArm === null ? noMatch : lastLabel;
    return {
      opcode: allLiteral ? "switch_val" : "switch_tag",
      arms: planArms,
      defaultLabel,
      bindings,
      noMatch: defaultArm === null ? noMatch : null,
    };
  }
}

/** One arm of a `switch_val` / `switch_tag` dispatch. */
interface SwitchArm {
  /** The pattern text: a literal's spelling, or an enum variant's tag. */
  readonly pattern: string;
  readonly label: string;
}

/** The `switch` form of a `match`. */
interface SwitchPlan {
  readonly opcode: "switch_val" | "switch_tag";
  readonly arms: readonly SwitchArm[];
  readonly defaultLabel: string;
  /** The bindings of each arm, in arm order. */
  readonly bindings: readonly (readonly PatternBinding[])[];
  /** The label of the block that panics when no arm matched, or `null` when a default arm is
   *  the fallthrough. */
  readonly noMatch: string | null;
}

/** A binding collected while testing a pattern: the name and the value it takes. */
interface PatternBinding {
  readonly name: string;
  readonly value: Binding;
}

/** One pattern still to be tested against the register its value lives in. */
interface PatternObligation {
  readonly pattern: HirPattern;
  readonly subject: string;
}

/* ---------------------------------------------------------- the module pass */

/** Lower a HIR module to SIR: one `SirFunction` per HIR function, then `__init` for the
 *  module's top-level statements. The result is verified before it is returned.
 *
 * Pure and deterministic: the same HIR gives the same module, byte for byte, every time. */
export function lowerHirToSir(module: HirModule, options: LowerOptions = {}): LowerResult {
  const index = indexDeclarations(module);
  const functions: SirFunction[] = [];
  const diagnostics: LowerDiagnostic[] = [];
  const usedNames = new Set<string>();

  for (const fn of collectFunctions(module)) {
    usedNames.add(fn.name);
    const lower = new FunctionLower(fn, index);
    functions.push(lower.run());
    diagnostics.push(...lower.diagnostics);
  }

  const lowerInit = options.init !== false;
  if (lowerInit && (module.init.statements.length > 0 || module.init.value !== null)) {
    let name = "__init";
    let n = 1;
    while (usedNames.has(name)) {
      n += 1;
      name = `__init_${n}`;
    }
    usedNames.add(name);
    const init: LowerableFunction = {
      name,
      params: [],
      returnType: { kind: "typeRef", name: "unit", args: [], span: module.init.span },
      body: module.init,
    };
    const lower = new FunctionLower(init, index);
    functions.push(lower.run());
    diagnostics.push(...lower.diagnostics);
  }

  const sir: SirModule = { functions };
  let verified = true;
  if (options.verify !== false) {
    const failures: SirVerifyDiagnostic[] = verifyModule(sir);
    verified = failures.length === 0;
    for (const failure of failures) diagnostics.push(verifyDiagnostic(failure));
  }
  return { sir, diagnostics, verified };
}

/** One verifier diagnostic as a diagnostic of this pass. */
function verifyDiagnostic(failure: SirVerifyDiagnostic): LowerDiagnostic {
  const record = LOWER_DIAGNOSTIC_RECORDS["SIR-LOWER-VERIFY-FAILED"];
  const where = `${failure.fn ?? "<anonymous>"}/${failure.block}#${failure.index}`;
  return {
    code: record.code,
    title: record.title,
    cause: `${failure.code} (${failure.title}) in ${where}: ${failure.cause}`,
    fix: failure.fix,
    fn: failure.fn,
    span: null,
    sirCode: failure.code,
  };
}

/* ------------------------------------------------------------ the pipeline */

/** The SIR passes the pipeline can run, in the order the pipeline runs them by default. */
export const PASS_NAMES = [
  "const-fold",
  "cse",
  "dce",
  "drop",
  "match-lower",
  "escape",
  "loop-opt",
  "inline",
] as const;

/** One of the SIR passes. */
export type PassName = (typeof PASS_NAMES)[number];

/** One pass run: what it was given, what it reported, whether its output verified. */
export interface PassRun {
  readonly pass: PassName;
  /** True when the pass changed the printed module. */
  readonly changed: boolean;
  /** True when `verifyModule` reported nothing for the module the pass returned. */
  readonly verified: boolean;
  /** One line: the counts the pass reported. */
  readonly detail: string;
  readonly diagnostics: readonly LowerDiagnostic[];
}

/** The options of `lowerAndOptimise`. */
export interface OptimiseOptions {
  /** The passes to run, in order. Default: `PASS_NAMES`. */
  readonly passes?: readonly PassName[];
  /** The options of the lowering itself. */
  readonly lower?: LowerOptions;
}

/** The result of lowering and then running the passes. */
export interface OptimiseResult {
  /** The module after the last pass that ran and verified. */
  readonly sir: SirModule;
  /** The lowering's diagnostics, then the diagnostics of each pass run. */
  readonly diagnostics: readonly LowerDiagnostic[];
  /** One entry per pass that ran, in order. */
  readonly passes: readonly PassRun[];
  /** True when the returned module verifies. */
  readonly verified: boolean;
}

/** One pass over the module: the module it returns and the line it reports. */
interface PassOutcome {
  readonly module: SirModule;
  readonly detail: string;
  readonly diagnostics: readonly LowerDiagnostic[];
}

/** Run one named pass over a module. */
function runPass(pass: PassName, module: SirModule): PassOutcome {
  switch (pass) {
    case "const-fold": {
      const result = constFoldModule(module);
      return {
        module: result.module,
        detail: `folded ${result.counts.folded}, propagated ${result.counts.propagated}`,
        diagnostics: [],
      };
    }
    case "cse": {
      const result = cseModule(module);
      return {
        module: result.module,
        detail: `merged ${result.merged}, operands rewritten ${result.operandsRewritten}`,
        diagnostics: [],
      };
    }
    case "dce": {
      const result = dceModule(module);
      return {
        module: result.module,
        detail: `removed ${result.removedInstructions} instruction(s) and ${result.removedBlocks} block(s)`,
        diagnostics: [],
      };
    }
    case "drop": {
      const result = insertDrops(module);
      return {
        module: result.module,
        detail:
          `drops ${result.dropsInserted}, defers lowered ${result.defersLowered}, ` +
          `trampolines ${result.trampolinesAdded}, diagnostics ${result.diagnostics.length}`,
        diagnostics: [],
      };
    }
    case "match-lower":
      /* The pattern-matrix lowerer (src/passes/match-lower.ts) is a per-match helper
       * (`lowerMatch`), not a module pass: it turns a pattern matrix into a decision tree, and
       * it has no `SirModule -> SirModule` entry point to call. Match lowering therefore runs
       * inside `lowerHirToSir`, which emits the `switch_*` and test blocks itself. */
      return {
        module,
        detail: "not applicable: the pattern-matrix lowerer is a per-match helper; match lowering runs inside lowerHirToSir",
        diagnostics: [],
      };
    case "escape": {
      const result = escapeModule(module);
      return {
        module: result.module,
        detail: `allocations ${result.decisions.length}, stack ${result.stack}, escaped ${result.escaped}`,
        diagnostics: [],
      };
    }
    case "loop-opt": {
      const result = loopOptModule(module);
      return {
        module: result.module,
        detail: `hoisted ${result.hoisted.length}, tail calls ${result.tailCalls.length}, refusals ${result.refusals.length}`,
        diagnostics: [],
      };
    }
    case "inline": {
      const result = inlineModule(module);
      return {
        module: result.module,
        detail: `inlined ${result.inlined}, refused ${result.refused}, instructions added ${result.instructionsAdded}`,
        diagnostics: [],
      };
    }
  }
}

/** Lower a module and then run the SIR passes over it, re-verifying after each.
 *
 * The input is a HIR module or a Setu source text (which is lexed, parsed, lowered to an AST
 * and to HIR first; a source that does not parse gives `SIR-LOWER-FRONTEND` diagnostics and an
 * empty module). Each pass is applied to the module the previous one returned, and
 * `verifyModule` runs on its output: a pass whose output does not verify stops the pipeline,
 * and the module returned is the last one that did verify. */
export function lowerAndOptimise(input: string | HirModule, options: OptimiseOptions = {}): OptimiseResult {
  let hir: HirModule;
  const diagnostics: LowerDiagnostic[] = [];

  if (typeof input === "string") {
    const tokens = lex(input);
    const parsed = parse(tokens.tokens);
    const ast = lowerCstToAst(parsed.tree);
    const frontend = [...tokens.diagnostics, ...parsed.diagnostics, ...ast.diagnostics];
    if (frontend.length > 0) {
      for (const item of frontend) {
        diagnostics.push({
          code: "SIR-LOWER-FRONTEND",
          title: LOWER_DIAGNOSTIC_RECORDS["SIR-LOWER-FRONTEND"].title,
          cause: `${item.code}: ${item.cause}`,
          fix: item.fix,
          fn: null,
          span: item.span,
          sirCode: null,
        });
      }
      return { sir: { functions: [] }, diagnostics, passes: [], verified: true };
    }
    const lowered = lowerAst(ast.ast);
    for (const item of lowered.diagnostics) {
      diagnostics.push({
        code: "SIR-LOWER-FRONTEND",
        title: LOWER_DIAGNOSTIC_RECORDS["SIR-LOWER-FRONTEND"].title,
        cause: `${item.code}: ${item.cause}`,
        fix: item.fix,
        fn: null,
        span: item.span,
        sirCode: null,
      });
    }
    hir = lowered.hir;
  } else {
    hir = input;
  }

  const lowered = lowerHirToSir(hir, options.lower ?? {});
  diagnostics.push(...lowered.diagnostics);
  let current = lowered.sir;
  const runs: PassRun[] = [];
  /* A module that did not verify is not optimised: the passes would only repeat the same
   * failure on the same instructions. */
  if (!lowered.verified) return { sir: current, diagnostics, passes: runs, verified: false };

  for (const pass of options.passes ?? PASS_NAMES) {
    const before = printModule(current);
    const outcome = runPass(pass, current);
    const after = printModule(outcome.module);
    const failures = verifyModule(outcome.module).map(verifyDiagnostic);
    runs.push({
      pass,
      changed: before !== after,
      verified: failures.length === 0,
      detail: outcome.detail,
      diagnostics: failures,
    });
    diagnostics.push(...outcome.diagnostics, ...failures);
    if (failures.length > 0) {
      /* The pass broke the module: keep the last module that verified and stop. */
      break;
    }
    current = outcome.module;
  }

  const verified = verifyModule(current).length === 0;
  return { sir: current, diagnostics, passes: runs, verified };
}
