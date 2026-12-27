/** Setu compiler — the typed high-level IR (HIR): node kinds, node types and helpers.
 *
 * The HIR sits between the AST (`src/frontend/ast.ts`) and the SIR (`hir-to-sir`, PASS-017). It is
 * the representation the type checker (PASS-010), the effect checker, the borrow checker, the
 * pattern-matrix builder and the exhaustiveness checker work on: see
 * `docs/setu-plan/00-overview/architecture.md`, which draws the pipeline as
 * `AST -> ... -> HIR (typed, effects, lifetimes) -> lowering -> SIR`.
 *
 * This module (WP-022) is the *node set*. `src/hir/lower.ts` builds it from an AST. It is types
 * only plus a few read-only helpers (`isHirNode`, `hirChildren`, `effectNames`, `isPureEffectSet`);
 * it holds no state, so it is pure by construction.
 *
 * What "typed" means here. WP-022 lowers an AST that carries the types the programmer wrote; the
 * type checker (PASS-010) has not run yet and no inference happens in the lowering. So the HIR is
 * typed in *shape*: every place the language allows a type or an effect annotation has a slot for
 * it, and that slot holds the annotation exactly as written. A slot the source left to inference
 * (a lambda parameter's type, a `let` without a type) is `null`, and the type checker fills it.
 * A pass that needs the inferred type therefore runs after PASS-010, never on the raw lowering.
 *
 * Two conventions run through the whole node set, inherited from the AST so the two compare
 * directly:
 *   - an absent optional part is `null`, never `undefined` (the compiler runs with
 *     `exactOptionalPropertyTypes`), so a node's shape is stable and `assert.deepEqual` compares
 *     it;
 *   - every node carries the span of the AST node it was lowered from, and `kind`.
 *
 * Spans are UTF-8 byte offsets into the source text, 0-based and half-open `[start, end)`.
 * The HIR has no `group` node and no `macroDecl`: the lowering drops grouping (the tree already
 * carries it) and reports macros as unsupported (`src/hir/lower.ts`). The `listLiteral` node keeps
 * the source text of an agent's `tools` item, and the same kind is the expression list literal
 * `[a, b]` (GAP-7). The `recordLiteral` node keeps the source text of an agent's `budget` item.
 */

import type { LiteralKind } from "../frontend/ast.js";
import type { Span } from "../frontend/token.js";

/** Every kind of node the HIR has, grouped as the AST's own list is grouped.
 *
 * The list is the single source of truth: `HirNodeKind` is derived from it, and the acceptance
 * test (WP-022) asserts that the fixtures between them cover every entry. */
export const HIR_NODE_KINDS = [
  // the module
  "module",
  "import",
  // declarations
  "function",
  "param",
  "genericParam",
  "effectSet",
  "effect",
  "struct",
  "field",
  "enum",
  "variant",
  "trait",
  "fnSig",
  "impl",
  "typeAlias",
  "const",
  "agent",
  "agentItem",
  "task",
  // types
  "typeRef",
  "typeUnion",
  "typeOptional",
  "fnType",
  // patterns
  "wildcardPat",
  "identPat",
  "literalPat",
  "enumPat",
  "structPat",
  "patField",
  "tuplePat",
  "listPat",
  "orPat",
  "atPat",
  "guardPat",
  // statements
  "block",
  "letStmt",
  "exprStmt",
  "ifStmt",
  "forStmt",
  "whileStmt",
  "returnStmt",
  "tryStmt",
  "catchClause",
  "throwStmt",
  "deferStmt",
  "guardStmt",
  "breakStmt",
  "continueStmt",
  // expressions
  "literal",
  "ident",
  "call",
  "arg",
  "binary",
  "unary",
  "ifExpr",
  "matchExpr",
  "matchArm",
  "lambda",
  "pipe",
  "assign",
  "member",
  "index",
  // the raw list and record of an agent item
  "listLiteral",
  "recordLiteral",
] as const;

/** The kind of an HIR node: one of the entries of `HIR_NODE_KINDS`. */
export type HirNodeKind = (typeof HIR_NODE_KINDS)[number];

/** What every HIR node carries: its kind and the span of the source it came from. */
export interface HirNodeBase {
  readonly kind: HirNodeKind;
  readonly span: Span;
}

// ---- the module -------------------------------------------------------------------------------

/** One HIR module per source file.
 *
 * The module holds its `imports`, its `declarations` (in source order) and its top-level
 * statements as an initialiser block, `init`. Statements at module level are allowed by the
 * grammar (GRAM-004), so they are not dropped: they become the body of the module initialiser,
 * which `hir-to-sir` lowers to the module's init function. Declarations and statements live in
 * two lists, so their interleaving in the source is not recorded here; name resolution sees the
 * module's whole declaration table, not a source-order prefix.
 *
 * `name` is the name of the `module` declaration, or `null` when the file has none. */
export interface HirModule extends HirNodeBase {
  readonly kind: "module";
  readonly name: string | null;
  readonly imports: readonly HirImport[];
  readonly declarations: readonly HirDeclaration[];
  readonly init: HirBlock;
}

/** `import "path" [as alias]`. */
export interface HirImport extends HirNodeBase {
  readonly kind: "import";
  readonly path: string;
  readonly alias: string | null;
}

// ---- declarations -----------------------------------------------------------------------------

/** A function: a top-level `fn`, an `impl` method, an agent's `fn`, or a lambda lifted by a
 *  later pass. `effects` is the effect annotation as written; an unannotated function has an
 *  empty effect set, which the effect checker (PASS-011) then infers into. */
export interface HirFunction extends HirNodeBase {
  readonly kind: "function";
  readonly name: string;
  readonly exported: boolean;
  readonly async: boolean;
  readonly generics: readonly HirGenericParam[];
  readonly params: readonly HirParam[];
  readonly returnType: HirType;
  readonly effects: HirEffectSet;
  readonly body: HirBlock;
}

/** A parameter. `type` is the annotation, or `null` when the source left it out (a lambda
 *  parameter; the type checker fills it). `mutable` is present (`true`) exactly when the source
 *  wrote `mut`; a parameter without it is immutable (E4026). */
export interface HirParam extends HirNodeBase {
  readonly kind: "param";
  readonly name: string;
  readonly type: HirType | null;
  readonly mutable?: boolean;
}

/** A generic parameter, with its bound name or `null`. */
export interface HirGenericParam extends HirNodeBase {
  readonly kind: "genericParam";
  readonly name: string;
  readonly bound: string | null;
}

/** One effect name of an effect annotation. The AST keeps effect names as bare strings, so
 *  every `HirEffect` of one annotation shares the span of the clause's owner. */
export interface HirEffect extends HirNodeBase {
  readonly kind: "effect";
  readonly name: string;
}

/** The effect annotation of a function or a signature: the names in `effect[a, b]`, in source
 *  order. An empty list means "not annotated" (a pure function, until the effect checker says
 *  otherwise); `isPureEffectSet` tests that. */
export interface HirEffectSet extends HirNodeBase {
  readonly kind: "effectSet";
  readonly effects: readonly HirEffect[];
}

/** A struct type and its fields. */
export interface HirStruct extends HirNodeBase {
  readonly kind: "struct";
  readonly name: string;
  readonly generics: readonly HirGenericParam[];
  readonly fields: readonly HirField[];
}

/** One struct field. */
export interface HirField extends HirNodeBase {
  readonly kind: "field";
  readonly name: string;
  readonly type: HirType;
}

/** An enum type and its variants. */
export interface HirEnum extends HirNodeBase {
  readonly kind: "enum";
  readonly name: string;
  readonly generics: readonly HirGenericParam[];
  readonly variants: readonly HirVariant[];
}

/** One enum variant: `payload` is empty for a unit variant. */
export interface HirVariant extends HirNodeBase {
  readonly kind: "variant";
  readonly name: string;
  readonly payload: readonly HirType[];
}

/** A trait: its generic parameters and the signatures it requires. */
export interface HirTrait extends HirNodeBase {
  readonly kind: "trait";
  readonly name: string;
  readonly generics: readonly HirGenericParam[];
  readonly signatures: readonly HirFnSig[];
}

/** A method signature inside a trait: no body, an effect annotation. */
export interface HirFnSig extends HirNodeBase {
  readonly kind: "fnSig";
  readonly name: string;
  readonly params: readonly HirParam[];
  readonly returnType: HirType;
  readonly effects: HirEffectSet;
}

/** An `impl` block: the trait it implements (`name`) for a type (`forType`, or `null` for an
 *  inherent impl), with its methods. */
export interface HirImpl extends HirNodeBase {
  readonly kind: "impl";
  readonly name: string;
  readonly forType: HirType | null;
  readonly methods: readonly HirFunction[];
}

/** `type Name = T`. */
export interface HirTypeAlias extends HirNodeBase {
  readonly kind: "typeAlias";
  readonly name: string;
  readonly type: HirType;
}

/** A module-level `const`. */
export interface HirConst extends HirNodeBase {
  readonly kind: "const";
  readonly name: string;
  readonly value: HirExpr;
}

/** An agent block: its `tools`/`budget` items, its functions and its tasks, in source order. */
export interface HirAgent extends HirNodeBase {
  readonly kind: "agent";
  readonly name: string;
  readonly items: readonly HirAgentMember[];
}

/** What may appear in an agent body. */
export type HirAgentMember = HirAgentItem | HirFunction | HirTask;

/** One `tools: [...]` or `budget: {...}` item of an agent. `value` is the raw list or record. */
export interface HirAgentItem extends HirNodeBase {
  readonly kind: "agentItem";
  readonly name: string;
  readonly value: HirRawLiteral;
}

/** The raw list or record of an agent item. The AST keeps these whole, so the HIR keeps the
 *  source text too and a later pass parses the elements. */
export type HirRawLiteral = HirListLiteral | HirRecordLiteral;

/** `list = '[' [ expr { ',' expr } ] ']'` (GRAM-011) — a list literal. `elements` are the element
 *  expressions in source order and `raw` is the literal's source text without trivia.
 *
 *  Two places share the kind. As an expression it is the list literal (`[1, 2, 3]`, `[]`). As an
 *  agent's `tools: [...]` item it is the raw list the agent checker reads: `raw` is the delimited
 *  text and `elements` is empty, because element-level parsing of an agent item is not this
 *  pass's job. */
export interface HirListLiteral extends HirNodeBase {
  readonly kind: "listLiteral";
  readonly raw: string;
  readonly elements: readonly HirExpr[];
}

/** The `{...}` of an agent's `budget` item: `raw` is its source text without trivia. */
export interface HirRecordLiteral extends HirNodeBase {
  readonly kind: "recordLiteral";
  readonly raw: string;
}

/** A task of an agent: like a function, without `exported`, `async` or generics. Its effect set
 *  is always empty (the grammar has no effect clause on a task). */
export interface HirTask extends HirNodeBase {
  readonly kind: "task";
  readonly name: string;
  readonly params: readonly HirParam[];
  readonly returnType: HirType;
  readonly effects: HirEffectSet;
  readonly body: HirBlock;
}

/** Every declaration a module can hold, in source order. */
export type HirDeclaration =
  | HirFunction
  | HirStruct
  | HirEnum
  | HirTrait
  | HirImpl
  | HirTypeAlias
  | HirConst
  | HirAgent;

// ---- types ------------------------------------------------------------------------------------

/** `name[args]` — a named type with its generic arguments (empty when unparameterised). */
export interface HirTypeRef extends HirNodeBase {
  readonly kind: "typeRef";
  readonly name: string;
  readonly args: readonly HirType[];
}

/** `left | right`. */
export interface HirTypeUnion extends HirNodeBase {
  readonly kind: "typeUnion";
  readonly left: HirType;
  readonly right: HirType;
}

/** `inner?`. */
export interface HirTypeOptional extends HirNodeBase {
  readonly kind: "typeOptional";
  readonly inner: HirType;
}

/** `fn(params) -> result`. */
export interface HirFnType extends HirNodeBase {
  readonly kind: "fnType";
  readonly params: readonly HirType[];
  readonly result: HirType;
}

/** A type as written in the source. */
export type HirType = HirTypeRef | HirTypeUnion | HirTypeOptional | HirFnType;

// ---- patterns ---------------------------------------------------------------------------------

/** `_`. */
export interface HirWildcardPat extends HirNodeBase {
  readonly kind: "wildcardPat";
}

/** A name that binds the matched value. */
export interface HirIdentPat extends HirNodeBase {
  readonly kind: "identPat";
  readonly name: string;
}

/** A literal pattern; `text` is the literal's source spelling, quotes included. */
export interface HirLiteralPat extends HirNodeBase {
  readonly kind: "literalPat";
  readonly literalKind: LiteralKind;
  readonly text: string;
}

/** `Enum.Variant`. */
export interface HirEnumPat extends HirNodeBase {
  readonly kind: "enumPat";
  readonly enumName: string;
  readonly variant: string;
}

/** `Name { field: pat }`. */
export interface HirStructPat extends HirNodeBase {
  readonly kind: "structPat";
  readonly structName: string;
  readonly fields: readonly HirPatField[];
}

/** One field of a struct pattern; `pattern` is `null` for the shorthand `Name { x }`. */
export interface HirPatField extends HirNodeBase {
  readonly kind: "patField";
  readonly name: string;
  readonly pattern: HirPattern | null;
}

/** `(a, b)`. */
export interface HirTuplePat extends HirNodeBase {
  readonly kind: "tuplePat";
  readonly elements: readonly HirPattern[];
}

/** `[a, b]`. */
export interface HirListPat extends HirNodeBase {
  readonly kind: "listPat";
  readonly elements: readonly HirPattern[];
}

/** `left | right`. */
export interface HirOrPat extends HirNodeBase {
  readonly kind: "orPat";
  readonly left: HirPattern;
  readonly right: HirPattern;
}

/** `name @ inner`. */
export interface HirAtPat extends HirNodeBase {
  readonly kind: "atPat";
  readonly name: string;
  readonly pattern: HirPattern;
}

/** `inner if guard`: the pattern and its guard expression. */
export interface HirGuardPat extends HirNodeBase {
  readonly kind: "guardPat";
  readonly pattern: HirPattern;
  readonly guard: HirExpr;
}

/** A pattern. */
export type HirPattern =
  | HirWildcardPat
  | HirIdentPat
  | HirLiteralPat
  | HirEnumPat
  | HirStructPat
  | HirTuplePat
  | HirListPat
  | HirOrPat
  | HirAtPat
  | HirGuardPat;

// ---- statements -------------------------------------------------------------------------------

/** A block: its statements and its value expression, which is `null` when the block produces
 *  none (it ended with a statement, or it is a control-flow body). */
export interface HirBlock extends HirNodeBase {
  readonly kind: "block";
  readonly statements: readonly HirStmt[];
  readonly value: HirExpr | null;
}

/** `let [mut] name [: type] [= initializer]`. */
export interface HirLetStmt extends HirNodeBase {
  readonly kind: "letStmt";
  readonly mutable: boolean;
  readonly name: string;
  readonly type: HirType | null;
  readonly initializer: HirExpr | null;
}

/** An expression evaluated for its effects. */
export interface HirExprStmt extends HirNodeBase {
  readonly kind: "exprStmt";
  readonly expression: HirExpr;
}

/** `if cond { then } else ...`: a statement, so its branches are blocks and it has no value. */
export interface HirIfStmt extends HirNodeBase {
  readonly kind: "ifStmt";
  readonly condition: HirExpr;
  readonly then: HirBlock;
  readonly else: HirBlock | HirIfStmt | null;
}

/** `['label' ':'] 'for' pattern in iterable { body }`. `label` is the loop's label or `null`
 *  (LANG-049). */
export interface HirForStmt extends HirNodeBase {
  readonly kind: "forStmt";
  readonly label: string | null;
  readonly pattern: HirPattern;
  readonly iterable: HirExpr;
  readonly body: HirBlock;
}

/** `['label' ':'] 'while' cond { body }`. `label` is the loop's label or `null`. */
export interface HirWhileStmt extends HirNodeBase {
  readonly kind: "whileStmt";
  readonly label: string | null;
  readonly condition: HirExpr;
  readonly body: HirBlock;
}

/** `return [value]`. */
export interface HirReturnStmt extends HirNodeBase {
  readonly kind: "returnStmt";
  readonly value: HirExpr | null;
}

/** `try { body } catch ...`. */
export interface HirTryStmt extends HirNodeBase {
  readonly kind: "tryStmt";
  readonly body: HirBlock;
  readonly catches: readonly HirCatchClause[];
}

/** One `catch [name] { body }` clause. */
export interface HirCatchClause extends HirNodeBase {
  readonly kind: "catchClause";
  readonly name: string | null;
  readonly body: HirBlock;
}

/** `throw value`. */
export interface HirThrowStmt extends HirNodeBase {
  readonly kind: "throwStmt";
  readonly value: HirExpr;
}

/** `defer body`. The body is always a block: a bare statement (`defer cleanup()`) is wrapped in
 *  a one-statement block whose span is that statement's span. */
export interface HirDeferStmt extends HirNodeBase {
  readonly kind: "deferStmt";
  readonly body: HirBlock;
}

/** `guard cond else { body }`. */
export interface HirGuardStmt extends HirNodeBase {
  readonly kind: "guardStmt";
  readonly condition: HirExpr;
  readonly body: HirBlock;
}

/** `break [label]`: leave the innermost loop (LANG-048), or the loop the label names (LANG-049).
 *  `label` is `null` for the unlabelled form. */
export interface HirBreakStmt extends HirNodeBase {
  readonly kind: "breakStmt";
  readonly label: string | null;
}

/** `continue [label]`: skip to the next iteration of the innermost loop (LANG-048), or of the loop
 *  the label names (LANG-049). */
export interface HirContinueStmt extends HirNodeBase {
  readonly kind: "continueStmt";
  readonly label: string | null;
}

/** A statement. A block is a statement too. */
export type HirStmt =
  | HirLetStmt
  | HirExprStmt
  | HirIfStmt
  | HirForStmt
  | HirWhileStmt
  | HirReturnStmt
  | HirTryStmt
  | HirThrowStmt
  | HirDeferStmt
  | HirGuardStmt
  | HirBreakStmt
  | HirContinueStmt
  | HirBlock;

// ---- expressions ------------------------------------------------------------------------------

/** A literal; `text` is the source spelling, quotes included. */
export interface HirLiteral extends HirNodeBase {
  readonly kind: "literal";
  readonly literalKind: LiteralKind;
  readonly text: string;
}

/** A name used as an expression. */
export interface HirIdent extends HirNodeBase {
  readonly kind: "ident";
  readonly name: string;
}

/** `callee(args)`. */
export interface HirCall extends HirNodeBase {
  readonly kind: "call";
  readonly callee: HirExpr;
  readonly args: readonly HirArg[];
  /** True when the callee names a prelude item (`print`, `abs`, `round`, …) — the symbol the
   *  call resolves to has the name resolution's kind `preludeItem` — rather than a user
   *  declaration that shadows the name. A backend that lowers a prelude call to a target builtin
   *  (`Math.round`, …) must require this flag: a local `fn round` is an ordinary call to the
   *  user's function (audit finding B-01). Absent on every other call, including a prelude call
   *  the emitter has no target builtin for. */
  readonly preludeCall?: true;
}

/** One argument; `name` is the name of a named argument, else `null`. */
export interface HirArg extends HirNodeBase {
  readonly kind: "arg";
  readonly name: string | null;
  readonly value: HirExpr;
}

/** `left op right`; `op` is the operator's source spelling. */
export interface HirBinary extends HirNodeBase {
  readonly kind: "binary";
  readonly op: string;
  readonly left: HirExpr;
  readonly right: HirExpr;
  /** True when `/` divides two `int` operands: the type checker types `int / int` as `int` and
   *  the SIR has a separate integer `div`, so a backend emits integer division (truncating
   *  toward zero), not a float division (audit finding A-12). Absent on every other binary. */
  readonly intDivision?: true;
}

/** `op operand`; `op` is the operator's source spelling. */
export interface HirUnary extends HirNodeBase {
  readonly kind: "unary";
  readonly op: string;
  readonly operand: HirExpr;
}

/** `if cond { then } else ...` used as a value. The else branch is always present: the grammar
 *  requires it on an if-expression (E2005 in the parser). */
export interface HirIfExpr extends HirNodeBase {
  readonly kind: "ifExpr";
  readonly condition: HirExpr;
  readonly then: HirBlock;
  readonly else: HirBlock | HirIfExpr;
}

/** `match subject { arms }`. */
export interface HirMatchExpr extends HirNodeBase {
  readonly kind: "matchExpr";
  readonly subject: HirExpr;
  readonly arms: readonly HirMatchArm[];
}

/** `pattern => body`. */
export interface HirMatchArm extends HirNodeBase {
  readonly kind: "matchArm";
  readonly pattern: HirPattern;
  readonly body: HirExpr;
}

/** `fn(params) body`. The body is a block or a single expression, as written. */
export interface HirLambda extends HirNodeBase {
  readonly kind: "lambda";
  readonly params: readonly HirParam[];
  readonly body: HirBlock | HirExpr;
}

/** `left |> right`. Kept as written: the desugaring to a call belongs to `hir-to-sir`. */
export interface HirPipe extends HirNodeBase {
  readonly kind: "pipe";
  readonly left: HirExpr;
  readonly right: HirExpr;
}

/** `target op value` for `=`, `+=`, `-=`; `op` is the source spelling. */
export interface HirAssign extends HirNodeBase {
  readonly kind: "assign";
  readonly target: HirExpr;
  readonly op: string;
  readonly value: HirExpr;
}

/** `object.name`. */
export interface HirMember extends HirNodeBase {
  readonly kind: "member";
  readonly object: HirExpr;
  readonly name: string;
}

/** `object[index]`. */
export interface HirIndex extends HirNodeBase {
  readonly kind: "index";
  readonly object: HirExpr;
  readonly index: HirExpr;
}

/** An expression. There is no `group` node: grouping is carried by the tree alone, so the
 *  lowering drops the AST's `group` wrapper. */
export type HirExpr =
  | HirLiteral
  | HirIdent
  | HirCall
  | HirBinary
  | HirUnary
  | HirIfExpr
  | HirMatchExpr
  | HirLambda
  | HirPipe
  | HirAssign
  | HirMember
  | HirIndex
  | HirListLiteral;

/** Every HIR node. */
export type HirNode =
  | HirModule
  | HirImport
  | HirDeclaration
  | HirAgentMember
  | HirParam
  | HirGenericParam
  | HirEffect
  | HirEffectSet
  | HirField
  | HirVariant
  | HirFnSig
  | HirRawLiteral
  | HirType
  | HirPattern
  | HirPatField
  | HirStmt
  | HirCatchClause
  | HirExpr
  | HirArg
  | HirMatchArm;

// ---- helpers ----------------------------------------------------------------------------------

const NODE_KIND_SET: ReadonlySet<string> = new Set<string>(HIR_NODE_KINDS);

/** True when `value` is an HIR node: an object with a known `kind` and a `span`. */
export function isHirNode(value: unknown): value is HirNode {
  if (typeof value !== "object" || value === null) return false;
  if (!("kind" in value) || !("span" in value)) return false;
  const kind = (value as { readonly kind: unknown }).kind;
  return typeof kind === "string" && NODE_KIND_SET.has(kind);
}

/** The child nodes of `node`, in the order the node holds them (scalars such as names, operators
 *  and flags are not nodes, so they are skipped). Read-only and side-effect free. */
export function hirChildren(node: HirNode): HirNode[] {
  const out: HirNode[] = [];
  const record = node as unknown as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    const value = record[key];
    if (isHirNode(value)) out.push(value);
    else if (Array.isArray(value)) {
      for (const item of value) if (isHirNode(item)) out.push(item);
    }
  }
  return out;
}

/** The effect names of an effect set, in source order. */
export function effectNames(effects: HirEffectSet): string[] {
  return effects.effects.map((effect) => effect.name);
}

/** True when the effect set carries no effect name: the function was not annotated. */
export function isPureEffectSet(effects: HirEffectSet): boolean {
  return effects.effects.length === 0;
}
