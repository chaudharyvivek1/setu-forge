/** Setu parser — tokens to a lossless concrete syntax tree.
 *
 * Pure function `parse(tokens)`: the same tokens always give the same tree and the same
 * diagnostics, with no module-level state. Every token is kept as a leaf of the tree, with the
 * trivia it carries, so the formatter can round-trip the source (PASS-003).
 * Plan: PASS-003 (parser), GRAM-002 (types), GRAM-003 (expressions), GRAM-004 (statements),
 * GRAM-005 (declarations), GRAM-006 (patterns), GRAM-018 (ambiguities), and the parser
 * diagnostics E2001–E2012, E2021 and E2022.
 *
 * `break` and `continue` (LANG-048, GAP-17) are statements here: the lexer already has both as
 * keywords, and the parser gives each a node of its own. Whether the statement is inside a loop is
 * not the parser's question — that is E2013/E2014 from the type checker (see summary.md).
 *
 * A loop may carry a label (LANG-049, `reference/labelled-break.md`): `outer: for …` and
 * `outer: while …` keep the label's `ident` and `:` leaves as the first children of the loop's
 * own node, and `break outer` / `continue outer` keep the label's `ident` leaf as the second
 * child of the statement. No new node kind is introduced, so the tree stays lossless and the
 * formatter still round-trips. Whether the label names an enclosing labelled loop is the type
 * checker's question (E3020).
 *
 * Precedence, lowest first (GRAM-003: "The pipe operator is left-associative with the lowest
 * precedence above assignment"):
 *
 *   assignment  = += -=      right-associative
 *   pipe        |>           left-associative
 *   ??  or  and  ==  !=  <  <=  >  >=  +  -  *  /  %    all left-associative, one level each
 *   unary       - ! +
 *   postfix     call  member .  index []  try `?`
 *   primary     literal  ident  ( expr )  [ expr, … ]  if  if-let  match  fn
 */

import {
  cstLeaf,
  cstNode,
  type CstChild,
  type CstLeaf,
  type CstNode,
  type CstNodeKind,
} from "./cst.js";
import type { Diagnostic, Span, Token, TokenKind } from "./token.js";

/** The result of parsing one token stream. */
export interface ParseResult {
  readonly tree: CstNode;
  readonly diagnostics: Diagnostic[];
}

/** The parser diagnostics this pass can report.
 *
 * E2001–E2004 are the general syntax checks (WP-003); E2005–E2012, E2021 and E2022 are the
 * declaration, type and pattern checks (WP-004).
 */
export type ParserDiagnosticCode =
  | "E2001"
  | "E2002"
  | "E2003"
  | "E2004"
  | "E2005"
  | "E2006"
  | "E2007"
  | "E2008"
  | "E2009"
  | "E2010"
  | "E2011"
  | "E2012"
  | "E2021"
  | "E2022";

/** A stable diagnostic record: the fields every E20xx code carries. */
export interface DiagnosticRecord {
  readonly code: ParserDiagnosticCode;
  readonly severity: "error";
  readonly title: string;
  readonly cause: string;
  readonly fix: string;
}

/** Every E20xx diagnostic record of this pass, verbatim from the plan's "Compiler record" blocks.
 *  The expected token, when there is one, is appended to the cause at the point of reporting. */
export const DIAGNOSTIC_RECORDS: Readonly<Record<ParserDiagnosticCode, DiagnosticRecord>> = {
  E2001: {
    code: "E2001",
    severity: "error",
    title: "Unexpected token",
    cause: "The parser found a token that cannot appear at this point.",
    fix: "Remove the token or check the previous line for a missing operator.",
  },
  E2002: {
    code: "E2002",
    severity: "error",
    title: "Expected token",
    cause: "A specific token (a brace, a colon, a comma) is missing.",
    fix: "Insert the token shown in the message.",
  },
  E2003: {
    code: "E2003",
    severity: "error",
    title: "Unclosed delimiter",
    cause: "An opening bracket has no matching closing bracket.",
    fix: "Add the closing bracket, or delete the opener.",
  },
  E2004: {
    code: "E2004",
    severity: "error",
    title: "Missing closing brace",
    cause: "A block was opened with { and the file ended first.",
    fix: "Close the block; the message names the line where it opened.",
  },
  E2005: {
    code: "E2005",
    severity: "error",
    title: "Missing else in an if-expression",
    cause: "An if used as a value has no else branch.",
    fix: "Add an else branch, or make both branches return unit.",
  },
  E2006: {
    code: "E2006",
    severity: "error",
    title: "Missing return type on a function",
    cause: "A function declaration has no -> type.",
    fix: "Add -> unit for a function that returns nothing, or the real return type.",
  },
  E2007: {
    code: "E2007",
    severity: "error",
    title: "Missing parameter type",
    cause: "A function parameter has no type annotation.",
    fix: "Add : type after the parameter name.",
  },
  E2008: {
    code: "E2008",
    severity: "error",
    title: "Duplicate parameter name",
    cause: "Two parameters of one function share a name.",
    fix: "Rename one parameter.",
  },
  E2009: {
    code: "E2009",
    severity: "error",
    title: "Expected pattern in match arm",
    cause: "A match arm does not start with a pattern.",
    fix: "Write a pattern, or _ for a catch-all.",
  },
  E2010: {
    code: "E2010",
    severity: "error",
    title: "Match arm is missing =>",
    cause: "A match arm has a pattern but no => before the body.",
    fix: "Insert => between the pattern and the body.",
  },
  E2011: {
    code: "E2011",
    severity: "error",
    title: "Empty match is not allowed",
    cause: "A match has no arms.",
    fix: "Add at least one arm; use _ => panic(...) for an impossible match.",
  },
  E2012: {
    code: "E2012",
    severity: "error",
    title: "Expected block",
    cause: "A construct that needs { } was followed by an expression instead.",
    fix: "Wrap the body in braces.",
  },
  E2021: {
    code: "E2021",
    severity: "error",
    title: "Invalid generic parameter list",
    cause: "The [ ] after a name does not contain a valid parameter list.",
    fix: "Write [T], [T: Bound] or [K, V].",
  },
  E2022: {
    code: "E2022",
    severity: "error",
    title: "Expected type after a colon",
    cause: "A : is followed by something that is not a type.",
    fix: "Write the type name, or remove the annotation.",
  },
};

/** Where a pattern is being parsed: a match arm reports E2009 for a missing pattern, the rest
 *  of the grammar (a `for` loop) reports the general E2002. */
type PatternContext = "matchArm" | "other";

/** Binary operator levels, loosest first. Every level is left-associative.
 *  Keywords (`or`, `and`) are matched by their text, operators by their kind. */
const BINARY_LEVELS: readonly (readonly string[])[] = [
  ["??"],
  ["or"],
  ["and"],
  ["|"],
  ["^"],
  ["&"],
  ["==", "!="],
  ["<", "<=", ">", ">="],
  ["<<", ">>", ">>>"],
  ["+", "-"],
  ["*", "/", "%"],
];

/** The operator key of a token: the keyword text for keywords, the kind otherwise. */
const opKey = (token: Token): string => (token.kind === "keyword" ? token.text : token.kind);

/** A node under construction: its kind and the children pushed so far. */
interface Builder {
  readonly kind: CstNodeKind;
  readonly children: CstChild[];
}

/** The parser state for one `parse` call. Nothing lives outside the instance. */
class CstParser {
  private readonly tokens: readonly Token[];
  private pos = 0;
  private readonly diagnostics: Diagnostic[] = [];
  private readonly stack: Builder[] = [];
  /** Bracket depth: inside `(` or `[`, a newline does not end the expression (E1022). */
  private depth = 0;

  constructor(tokens: readonly Token[]) {
    this.tokens = tokens;
  }

  // ---- token access ----

  private peek(offset = 0): Token | undefined {
    return this.tokens[this.pos + offset];
  }

  private at(kind: TokenKind): boolean {
    const tok = this.peek();
    return tok !== undefined && tok.kind === kind;
  }

  private atKeyword(word: string): boolean {
    const tok = this.peek();
    return tok !== undefined && tok.kind === "keyword" && tok.text === word;
  }

  private atIdent(word: string): boolean {
    const tok = this.peek();
    return tok !== undefined && tok.kind === "ident" && tok.text === word;
  }

  /** True when the next two tokens are `mut` and a parameter name: the mut parameter modifier
   *  (`mut x: int`, `mut self: P`). `mut` is a keyword, and a keyword is accepted in the name
   *  position of a parameter, so `mut` followed by `:`, `,` or `)` is the parameter *named* `mut`
   *  and is not a modifier. */
  private atMutModifier(): boolean {
    if (!this.atKeyword("mut")) return false;
    const next = this.peek(1);
    return next !== undefined && (next.kind === "ident" || next.kind === "keyword");
  }

  private isAtEnd(): boolean {
    return this.pos >= this.tokens.length;
  }

  /** The byte offset just past the last token consumed: where a zero-width span sits. */
  private endOfInput(): number {
    const prev = this.tokens[this.pos - 1];
    return prev !== undefined ? prev.span.end : 0;
  }

  /** The span of the current token, or a zero-width span at the end of the input. */
  private spanHere(): Span {
    const tok = this.peek();
    if (tok !== undefined) return tok.span;
    const end = this.endOfInput();
    return { start: end, end };
  }

  /** `=>` is lexed as `=` and `>` with no space between them. */
  private atArrowStart(): boolean {
    const eq = this.peek();
    const gt = this.peek(1);
    if (eq === undefined || gt === undefined) return false;
    return eq.kind === "=" && gt.kind === ">" && eq.span.end === gt.span.start;
  }

  // ---- tree building ----

  private get top(): Builder {
    const builder = this.stack[this.stack.length - 1];
    if (builder === undefined) throw new Error("parser: node stack is empty");
    return builder;
  }

  private start(kind: CstNodeKind): void {
    this.stack.push({ kind, children: [] });
  }

  private push(child: CstChild): void {
    this.top.children.push(child);
  }

  private pushAll(children: readonly CstChild[]): void {
    for (const child of children) this.top.children.push(child);
  }

  /** Close the innermost node and hand it back; the caller decides where it goes. */
  private finish(emptyAt: number): CstNode {
    const builder = this.stack.pop();
    if (builder === undefined) throw new Error("parser: node stack is empty");
    return cstNode(builder.kind, builder.children, emptyAt);
  }

  /** Consume the current token and keep it as a leaf of the innermost node. */
  private bump(): Token {
    const tok = this.tokens[this.pos];
    if (tok === undefined) throw new Error("parser: bump past the end of the input");
    this.pos += 1;
    this.push(cstLeaf(tok));
    return tok;
  }

  /** Consume newline tokens without placing them; the caller decides where they belong. */
  private takeNewlinesRaw(): CstLeaf[] {
    const leaves: CstLeaf[] = [];
    while (this.at("newline")) {
      const tok = this.tokens[this.pos];
      if (tok === undefined) break;
      this.pos += 1;
      leaves.push(cstLeaf(tok));
    }
    return leaves;
  }

  /** Inside brackets a newline continues the expression: keep it, in the innermost node. */
  private skipNewlinesInside(): void {
    while (this.depth > 0 && this.at("newline")) this.bump();
  }

  /** Newlines that may be skipped in any context, kept where the caller asks. */
  private takeLookaheadNewlines(): CstLeaf[] {
    return this.depth > 0 ? this.takeNewlinesRaw() : [];
  }

  // ---- diagnostics ----

  private report(code: ParserDiagnosticCode, span: Span, detail?: string): void {
    const record = DIAGNOSTIC_RECORDS[code];
    const cause = detail === undefined ? record.cause : `${record.cause} ${detail}`;
    this.diagnostics.push({
      code: record.code,
      severity: record.severity,
      title: record.title,
      cause,
      fix: record.fix,
      span,
    });
  }

  /** An opener with no matching closer: E2004 for a block's `{`, E2003 for any other bracket. */
  private reportUnclosed(open: Token, isBlockBrace: boolean): void {
    if (isBlockBrace) this.report("E2004", open.span, "The block opened here is never closed.");
    else this.report("E2003", open.span, `The '${open.text}' here is never closed.`);
  }

  /** Consume the closer that matches `open`, or report why it is missing. `missing` is the code
   *  a wrong token before the closer reports: E2002 by default, E2021 in a generic list. */
  private closeDelimiter(
    open: Token,
    close: TokenKind,
    isBlockBrace: boolean,
    missing: ParserDiagnosticCode = "E2002",
  ): void {
    if (this.at(close)) {
      this.bump();
      return;
    }
    if (this.isAtEnd()) {
      this.reportUnclosed(open, isBlockBrace);
      return;
    }
    const tok = this.peek();
    if (tok !== undefined && (tok.kind === ")" || tok.kind === "]" || tok.kind === "}")) {
      // A closer for a different opener: this opener is the unclosed one.
      this.reportUnclosed(open, isBlockBrace);
      return;
    }
    this.report(missing, this.spanHere(), `Expected '${close}'.`);
    // Panic: keep the tokens up to the closer (or the end of the line) in an error node.
    this.start("error");
    while (
      !this.isAtEnd() &&
      !this.at("newline") &&
      !this.at(";") &&
      !this.at("}") &&
      !this.at(close)
    ) {
      this.bump();
    }
    if (this.at(close)) this.bump();
    this.push(this.finish(this.here()));
  }

  private here(): number {
    return this.endOfInput();
  }

  // ---- source file and statements ----

  parseSourceFile(): ParseResult {
    this.start("sourceFile");
    this.parseStatements(false);
    const tree = this.finish(0);
    return { tree, diagnostics: this.diagnostics };
  }

  /** `{ stmt }` until `}` (in a block) or until the end of the input (at the top level). */
  private parseStatements(inBlock: boolean): void {
    for (;;) {
      // Separators between statements: newlines, and stray semicolons.
      while (this.at("newline") || this.at(";")) this.bump();
      if (this.isAtEnd()) return;
      if (this.at("}")) {
        if (inBlock) return;
        const tok = this.peek();
        if (tok === undefined) return;
        this.report("E2001", tok.span, `Found '${tok.text}' with no matching '{'.`);
        this.start("error");
        this.bump();
        this.push(this.finish(this.here()));
        continue;
      }
      const before = this.pos;
      this.parseStatement(inBlock);
      if (this.pos === before && !this.isAtEnd()) {
        // No progress: keep one token so the loop terminates.
        const tok = this.peek();
        if (tok === undefined) return;
        this.report("E2001", tok.span, `Found '${tok.text}'.`);
        this.start("error");
        this.bump();
        this.push(this.finish(this.here()));
      }
      this.finishStatement();
    }
  }

  /** A statement ends at a newline, a `;`, a `}` or the end of the file. */
  private finishStatement(): void {
    const tok = this.peek();
    if (tok === undefined) return;
    if (tok.kind === "newline" || tok.kind === ";" || tok.kind === "}") return;
    // `f(x) { y }` is a call then a block, not two statements (GRAM-018).
    if (tok.kind === "{") return;
    this.report("E2001", tok.span, `Found '${tok.text}' after a statement.`);
    this.start("error");
    while (!this.isAtEnd() && !this.at("newline") && !this.at(";") && !this.at("}")) this.bump();
    this.push(this.finish(this.here()));
  }

  private parseStatement(inBlock: boolean): void {
    const tok = this.peek();
    if (tok === undefined) return;
    // Declarations are allowed only at module level (GRAM-005).
    if (!inBlock && this.atDeclarationStart()) {
      this.push(this.parseDecl());
      return;
    }
    // `outer: for …` / `outer: while …` (LANG-049): a labelled loop. The lookahead is the label
    // name, a `:` and the loop keyword, so an ordinary `ident :` cannot reach this branch.
    if (this.atLoopLabel()) {
      const loop = this.peek(2);
      this.push(loop !== undefined && loop.text === "while" ? this.parseWhileStmt() : this.parseForStmt());
      return;
    }
    if (tok.kind === "keyword") {
      switch (tok.text) {
        case "let":
          this.push(this.parseLetStmt());
          return;
        case "if":
          // `if let` is an expression (LANG-020, LANG-068), not the `if` statement: it falls
          // through to the expression-statement path so the CST keeps it as `exprStmt` or
          // `blockValue`, exactly like a `match` used as a statement.
          if (this.atIfLet()) break;
          this.push(this.parseIf(false));
          return;
        case "for":
          this.push(this.parseForStmt());
          return;
        case "while":
          this.push(this.parseWhileStmt());
          return;
        case "return":
          this.push(this.parseReturnStmt());
          return;
        case "try":
          this.push(this.parseTryStmt());
          return;
        case "throw":
          this.push(this.parseThrowStmt());
          return;
        case "defer":
          this.push(this.parseDeferStmt());
          return;
        case "break":
          this.push(this.parseBreakStmt());
          return;
        case "continue":
          this.push(this.parseContinueStmt());
          return;
        default:
          break;
      }
    }
    if (tok.kind === "{") {
      this.push(this.parseBlock());
      return;
    }
    if (this.atGuardStmt()) {
      this.push(this.parseGuardStmt());
      return;
    }
    this.parseExprStmt(inBlock);
  }

  /** `guard` is not a lexer keyword (WP-002's list has none), so it is contextual: a statement
   *  starts with `guard` when an expression follows it on the same line. */
  private atGuardStmt(): boolean {
    const tok = this.peek();
    if (tok === undefined || tok.kind !== "ident" || tok.text !== "guard") return false;
    const next = this.peek(1);
    return next !== undefined && startsExpression(next);
  }

  /** True when the next two tokens are `if` `let`: the `if let` expression, not an `if`.
   *  `let` is a keyword of the lexer, so the lookahead is one token. */
  private atIfLet(): boolean {
    const tok = this.peek();
    if (tok === undefined || tok.kind !== "keyword" || tok.text !== "if") return false;
    const next = this.peek(1);
    return next !== undefined && next.kind === "keyword" && next.text === "let";
  }

  /** `block = '{' { stmt } [expr] '}'` (GRAM-004). */
  private parseBlock(): CstNode {
    this.start("block");
    const open = this.bump(); // '{'
    this.parseStatements(true);
    if (this.at("}")) this.bump();
    else this.reportUnclosed(open, true);
    return this.finish(open.span.end);
  }

  /** A block where the grammar requires one: `if`, `else`, `for`, `while`, `try`, `guard`,
   *  `defer`. A construct that needs `{ }` and gets an expression instead is E2012. */
  private parseRequiredBlock(): CstNode {
    if (this.at("{")) return this.parseBlock();
    this.report("E2012", this.spanHere(), "Expected '{' here.");
    this.start("error");
    while (!this.isAtEnd() && !this.at("newline") && !this.at(";") && !this.at("}")) this.bump();
    return this.finish(this.here());
  }

  /** `letStmt = 'let' ['mut'] ident [':' type] ['=' expr]` — the production the plan implies
   *  from declarations.md; the brief's `letStmt` name has no grammar page of its own. */
  private parseLetStmt(): CstNode {
    this.start("letStmt");
    this.bump(); // 'let'
    if (this.atKeyword("mut")) this.bump();
    if (this.at("ident")) this.bump();
    else this.report("E2002", this.spanHere(), "Expected a name after 'let'.");
    if (this.at(":")) this.parseColonType();
    if (this.at("=")) {
      this.bump();
      this.push(this.parseExpr());
    }
    return this.finish(this.here());
  }

  /** `ifStmt = 'if' expr block ['else' (ifStmt | block)]`, and the same shape as `ifExpr`.
   *  An `if let` is the other `if` expression and has its own production (see `parseIfLet`). */
  private parseIf(asExpr: boolean): CstNode {
    if (this.atIfLet()) return this.parseIfLet();
    this.start(asExpr ? "ifExpr" : "ifStmt");
    this.bump(); // 'if'
    this.push(this.parseExpr());
    this.push(this.parseRequiredBlock());
    const save = this.pos;
    const newlines = this.takeNewlinesRaw(); // `}` newline `else` is one if
    if (this.atKeyword("else")) {
      this.start("elseClause");
      this.pushAll(newlines);
      this.bump(); // 'else'
      if (this.atKeyword("if")) this.push(this.parseIf(asExpr));
      else this.push(this.parseRequiredBlock());
      this.push(this.finish(this.here()));
    } else {
      this.pos = save;
      // An if used as a value has no else branch: E2005.
      if (asExpr) {
        this.report("E2005", this.spanHere(), "The if-expression has no 'else' branch.");
      }
    }
    return this.finish(this.here());
  }

  /** `ifLetExpr = 'if' 'let' pat '=' expr block ['else' (block | ifExpr)]`.
   *
   * The pattern is the GRAM-006 pattern grammar, so `_`, a name, a literal, an enum pattern, a
   * struct pattern, a tuple, a list, an or-pattern and a guarded pattern all work; there is no
   * payload pattern in GRAM-006, so `Some(n)` is not a pattern (see the gap noted in the summary).
   * The `else` branch is optional, and unlike an `if` expression a missing `else` is not E2005:
   * an `if let` without `else` is a statement that runs its block when the pattern matches.
   * The `else` branch of an `if let` is parsed in expression position, so an `else if` is an
   * `ifExpr` and an `else if let` is another `ifLetExpr`. */
  private parseIfLet(): CstNode {
    this.start("ifLetExpr");
    this.bump(); // 'if'
    this.bump(); // 'let'
    this.push(this.parsePattern("other"));
    if (this.at("=")) this.bump();
    else this.report("E2002", this.spanHere(), "Expected '=' after the pattern of an 'if let'.");
    this.skipNewlinesInside();
    this.push(this.parseExpr());
    this.push(this.parseRequiredBlock());
    const save = this.pos;
    const newlines = this.takeNewlinesRaw(); // `}` newline `else` is one if
    if (this.atKeyword("else")) {
      this.start("elseClause");
      this.pushAll(newlines);
      this.bump(); // 'else'
      if (this.atKeyword("if")) this.push(this.parseIf(true));
      else this.push(this.parseRequiredBlock());
      this.push(this.finish(this.here()));
    } else {
      this.pos = save;
    }
    return this.finish(this.here());
  }

  /** True when the tokens here are `ident ':' ('for' | 'while')`: the label of a labelled loop
   *  (LANG-049). The statement grammar (GRAM-004) has no labelled-loop production, so this is the
   *  smallest form that carries LANG-049's syntax: a label on a `for` or a `while` loop, and on
   *  nothing else. */
  private atLoopLabel(): boolean {
    const name = this.peek();
    if (name === undefined || name.kind !== "ident") return false;
    const colon = this.peek(1);
    if (colon === undefined || colon.kind !== ":") return false;
    const loop = this.peek(2);
    return loop !== undefined && loop.kind === "keyword" && (loop.text === "for" || loop.text === "while");
  }

  /** Consume the `ident ':'` of a labelled loop, keeping both tokens as leaves of the loop's own
   *  node (so the tree stays lossless and no new CST kind is needed). */
  private parseLoopLabel(): void {
    if (!this.atLoopLabel()) return;
    this.bump(); // the label name
    this.bump(); // ':'
  }

  /** `forStmt = ['label' ':'] 'for' pat 'in' expr block` — `in` is contextual, the lexer has no
   *  such keyword. The label is LANG-049's, see `atLoopLabel`. */
  private parseForStmt(): CstNode {
    this.start("forStmt");
    this.parseLoopLabel();
    this.bump(); // 'for'
    this.push(this.parsePattern("other"));
    if (this.atIdent("in")) this.bump();
    else this.report("E2002", this.spanHere(), "Expected 'in'.");
    this.push(this.parseExpr());
    this.push(this.parseRequiredBlock());
    return this.finish(this.here());
  }

  private parseWhileStmt(): CstNode {
    this.start("whileStmt");
    this.parseLoopLabel();
    this.bump(); // 'while'
    this.push(this.parseExpr());
    this.push(this.parseRequiredBlock());
    return this.finish(this.here());
  }

  /** `breakStmt = 'break' [ident]` — leaves the innermost loop (LANG-048, `loop-control.md`), or
   *  the loop the label names (LANG-049, `reference/labelled-break.md`: `break outer`).
   *
   * The statement grammar (GRAM-004, `grammar/statements.md`) names neither `break` nor a label
   * production; the labelled form is LANG-049's syntax, kept as an `ident` leaf beside the
   * keyword so the tree stays lossless. Whether the label names an enclosing labelled loop is the
   * type checker's question (E3020). */
  private parseBreakStmt(): CstNode {
    this.start("breakStmt");
    this.bump(); // 'break'
    this.parseLabelAfter();
    return this.finish(this.here());
  }

  /** `continueStmt = 'continue' [ident]` — the next iteration of the innermost loop (LANG-048), or
   *  of the loop the label names (LANG-049). */
  private parseContinueStmt(): CstNode {
    this.start("continueStmt");
    this.bump(); // 'continue'
    this.parseLabelAfter();
    return this.finish(this.here());
  }

  /** An `ident` on the same line after `break`/`continue`: the label of LANG-049's labelled
   *  form. Kept as a leaf of the statement's node. A second word after it is not part of the
   *  form, and `finishStatement` reports it. */
  private parseLabelAfter(): void {
    if (this.at("ident")) this.bump();
  }

  private parseReturnStmt(): CstNode {
    this.start("returnStmt");
    this.bump(); // 'return'
    const tok = this.peek();
    if (tok !== undefined && startsExpression(tok)) this.push(this.parseExpr());
    return this.finish(this.here());
  }

  /** `tryStmt = 'try' block { 'catch' [ident] block }`. */
  private parseTryStmt(): CstNode {
    this.start("tryStmt");
    this.bump(); // 'try'
    this.push(this.parseRequiredBlock());
    for (;;) {
      const save = this.pos;
      const newlines = this.takeNewlinesRaw();
      if (!this.atKeyword("catch")) {
        this.pos = save;
        break;
      }
      this.start("catchClause");
      this.pushAll(newlines);
      this.bump(); // 'catch'
      if (this.at("(")) {
        this.bump();
        if (this.at("ident")) this.bump();
        else this.report("E2002", this.spanHere(), "Expected a name for the caught value.");
        if (this.at(")")) this.bump();
        else this.report("E2002", this.spanHere(), "Expected ')'.");
      } else if (this.at("ident")) {
        this.bump();
      }
      this.push(this.parseRequiredBlock());
      this.push(this.finish(this.here()));
    }
    return this.finish(this.here());
  }

  private parseThrowStmt(): CstNode {
    this.start("throwStmt");
    this.bump(); // 'throw'
    this.push(this.parseExpr());
    return this.finish(this.here());
  }

  /** `deferStmt = 'defer' (block | stmt)`. */
  private parseDeferStmt(): CstNode {
    this.start("deferStmt");
    this.bump(); // 'defer'
    if (this.at("{")) this.push(this.parseBlock());
    else this.parseStatement(false);
    return this.finish(this.here());
  }

  /** `guardStmt = 'guard' expr 'else' block`. */
  private parseGuardStmt(): CstNode {
    this.start("guardStmt");
    this.bump(); // 'guard'
    this.push(this.parseExpr());
    if (this.atKeyword("else")) this.bump();
    else this.report("E2002", this.spanHere(), "Expected 'else' after the guard condition.");
    this.push(this.parseRequiredBlock());
    return this.finish(this.here());
  }

  /** `exprStmt = expr [';']`, or the block's value when it is the last thing in a block.
   *
   * A block's value is its last expression; a trailing semicolon discards the value (GRAM-004).
   * The tree shows the difference: `blockValue` keeps the value, `exprStmt` discards it.
   */
  private parseExprStmt(inBlock: boolean): void {
    const expr = this.parseExpr();
    if (this.at(";")) {
      this.start("exprStmt");
      this.push(expr);
      this.bump(); // ';' discards the value
      this.push(this.finish(this.here()));
      return;
    }
    if (inBlock && this.nextIsBlockClose()) {
      this.start("blockValue");
      this.push(expr);
      this.push(this.finish(this.here()));
      return;
    }
    this.start("exprStmt");
    this.push(expr);
    this.push(this.finish(this.here()));
  }

  /** True when only newlines stand between here and the `}` that closes the block. */
  private nextIsBlockClose(): boolean {
    let i = this.pos;
    for (;;) {
      const tok = this.tokens[i];
      if (tok === undefined) return false;
      if (tok.kind === "newline") {
        i += 1;
        continue;
      }
      return tok.kind === "}";
    }
  }

  // ---- expressions ----

  private parseExpr(): CstNode {
    return this.parseAssignment();
  }

  /** Assignment is the lowest precedence and right-associative. */
  private parseAssignment(): CstNode {
    const left = this.parsePipe();
    const save = this.pos;
    const newlines = this.takeLookaheadNewlines();
    const tok = this.peek();
    const isAssign =
      tok !== undefined && (tok.kind === "=" || tok.kind === "+=" || tok.kind === "-=");
    if (!isAssign || this.atArrowStart()) {
      this.pos = save;
      return left;
    }
    this.start("assign");
    this.push(left);
    this.pushAll(newlines);
    this.bump(); // '=' | '+=' | '-='
    this.skipNewlinesInside();
    this.push(this.parseAssignment()); // right-associative
    return this.finish(this.here());
  }

  /** Pipe binds lower than every binary operator and higher than assignment, left-associative. */
  private parsePipe(): CstNode {
    let node = this.parseBinary(0);
    for (;;) {
      const save = this.pos;
      const newlines = this.takeLookaheadNewlines();
      if (!this.at("|>")) {
        this.pos = save;
        return node;
      }
      this.start("pipe");
      this.push(node);
      this.pushAll(newlines);
      this.bump(); // '|>'
      this.skipNewlinesInside();
      this.push(this.parseBinary(0));
      node = this.finish(this.here());
    }
  }

  /** One precedence level of binary operators, left-associative. */
  private parseBinary(level: number): CstNode {
    const ops = BINARY_LEVELS[level];
    if (ops === undefined) return this.parseUnary();
    let node = this.parseBinary(level + 1);
    for (;;) {
      const save = this.pos;
      const newlines = this.takeLookaheadNewlines();
      const tok = this.peek();
      if (tok === undefined || !ops.includes(opKey(tok))) {
        this.pos = save;
        return node;
      }
      this.start("binary");
      this.push(node);
      this.pushAll(newlines);
      this.bump(); // the operator
      this.skipNewlinesInside();
      this.push(this.parseBinary(level + 1));
      node = this.finish(this.here());
    }
  }

  private parseUnary(): CstNode {
    const tok = this.peek();
    if (tok !== undefined && (tok.kind === "-" || tok.kind === "!" || tok.kind === "+")) {
      this.start("unary");
      this.bump();
      this.skipNewlinesInside();
      this.push(this.parseUnary());
      return this.finish(this.here());
    }
    return this.parsePostfix();
  }

  /** Postfix forms: call `(args)`, member `.name`, index `[expr]`, try `?`.
   *
   * `?` (LANG-068) is the propagation operator: it applies to the expression in front of it,
   * binds tighter than every binary operator and sits in the same left-to-right chain as a call
   * or a member access, so `read(p)?.len` is `(read(p)?).len`. A `?` after a *type* is
   * `typeOptional` and is parsed by `parseTypePostfix`, never here. */
  private parsePostfix(): CstNode {
    let node = this.parsePrimary();
    for (;;) {
      const save = this.pos;
      const newlines = this.takeLookaheadNewlines();
      const tok = this.peek();
      if (tok === undefined) {
        this.pos = save;
        return node;
      }
      if (tok.kind === "(") {
        node = this.parseCall(node, newlines);
        continue;
      }
      if (tok.kind === ".") {
        this.start("member");
        this.push(node);
        this.pushAll(newlines);
        this.bump(); // '.'
        if (this.at("ident") || this.at("keyword")) this.bump();
        else this.report("E2002", this.spanHere(), "Expected a member name.");
        node = this.finish(this.here());
        continue;
      }
      if (tok.kind === "?") {
        this.start("tryExpr");
        this.push(node);
        this.pushAll(newlines);
        this.bump(); // '?'
        node = this.finish(this.here());
        continue;
      }
      if (tok.kind === "[") {
        this.start("index");
        this.push(node);
        this.pushAll(newlines);
        const open = this.bump(); // '['
        this.depth += 1;
        this.skipNewlinesInside();
        this.push(this.parseExpr());
        this.skipNewlinesInside();
        this.closeDelimiter(open, "]", false);
        this.depth -= 1;
        node = this.finish(this.here());
        continue;
      }
      this.pos = save;
      return node;
    }
  }

  /** `call = expr '(' [arg {',' arg}] ')'`, `arg = [ident ':'] expr` (GRAM-003). */
  private parseCall(callee: CstNode, newlines: readonly CstChild[]): CstNode {
    this.start("call");
    this.push(callee);
    this.pushAll(newlines);
    const open = this.bump(); // '('
    this.depth += 1;
    this.skipNewlinesInside();
    if (!this.at(")")) {
      for (;;) {
        this.push(this.parseArg());
        this.skipNewlinesInside();
        if (!this.at(",")) break;
        this.bump(); // ','
        this.skipNewlinesInside();
        if (this.at(")")) break; // a trailing comma
      }
    }
    this.closeDelimiter(open, ")", false);
    this.depth -= 1;
    return this.finish(this.here());
  }

  private parseArg(): CstNode {
    this.start("arg");
    const tok = this.peek();
    const next = this.peek(1);
    if (tok !== undefined && tok.kind === "ident" && next !== undefined && next.kind === ":") {
      this.bump(); // the argument name
      this.bump(); // ':'
      this.skipNewlinesInside();
    }
    this.push(this.parseExpr());
    return this.finish(this.here());
  }

  private parsePrimary(): CstNode {
    const tok = this.peek();
    if (tok === undefined) {
      this.report("E2001", this.spanHere(), "Found the end of the file where an expression was expected.");
      this.start("error");
      return this.finish(this.here());
    }
    switch (tok.kind) {
      case "int":
      case "float":
      case "string":
      case "rawString":
      case "multilineString":
      case "char":
      case "byte":
        this.start("literal");
        this.bump();
        return this.finish(this.here());
      case "ident":
        this.start("ident");
        this.bump();
        return this.finish(this.here());
      case "keyword":
        if (tok.text === "true" || tok.text === "false" || tok.text === "none") {
          this.start("literal");
          this.bump();
          return this.finish(this.here());
        }
        if (tok.text === "if") return this.parseIf(true);
        if (tok.text === "match") return this.parseMatch();
        if (tok.text === "fn") return this.parseLambda();
        break;
      case "(":
        return this.parseGroup();
      case "[":
        return this.parseListLiteral();
      default:
        break;
    }
    this.report("E2001", tok.span, `Found '${tok.text}' where an expression was expected.`);
    this.start("error");
    this.bump();
    return this.finish(this.here());
  }

  /** `group = '(' expr ')'` — a parenthesised expression. */
  private parseGroup(): CstNode {
    this.start("group");
    const open = this.bump(); // '('
    this.depth += 1;
    this.skipNewlinesInside();
    if (!this.at(")")) this.push(this.parseExpr());
    this.skipNewlinesInside();
    this.closeDelimiter(open, ")", false);
    this.depth -= 1;
    return this.finish(this.here());
  }

  /** `list = '[' [ expr { ',' expr } ] ']'` (GRAM-011) — a list literal. The grammar writes the
   *  elements as literals; every expression is accepted here, so the literal forms are a subset
   *  of what the parser takes. The empty list `[]` is the rule's empty branch, and a trailing
   *  comma is allowed the way it is in an argument list. */
  private parseListLiteral(): CstNode {
    this.start("listLiteral");
    const open = this.bump(); // '['
    this.depth += 1;
    this.skipNewlinesInside();
    if (!this.at("]")) {
      for (;;) {
        this.push(this.parseExpr());
        this.skipNewlinesInside();
        if (!this.at(",")) break;
        this.bump(); // ','
        this.skipNewlinesInside();
        if (this.at("]")) break; // a trailing comma
      }
    }
    this.closeDelimiter(open, "]", false);
    this.depth -= 1;
    return this.finish(this.here());
  }

  /** `matchExpr = 'match' expr '{' { matchArm } '}'`, `matchArm = pat '=>' expr`.
   *  GRAM-006 writes the arms with no separator (a newline or `;` between them); a `,` after an
   *  arm is accepted as a separator too, so `match c { C.Red => 1, C.Blue => 2 }` parses. */
  private parseMatch(): CstNode {
    this.start("matchExpr");
    this.bump(); // 'match'
    this.push(this.parseExpr());
    if (!this.at("{")) {
      this.report("E2012", this.spanHere(), "Expected '{' to open the match arms.");
      this.start("error");
      while (!this.isAtEnd() && !this.at("newline") && !this.at(";") && !this.at("}")) this.bump();
      this.push(this.finish(this.here()));
      return this.finish(this.here());
    }
    const open = this.bump(); // '{'
    this.depth += 1;
    let arms = 0;
    for (;;) {
      while (this.at("newline") || this.at(";")) this.bump();
      if (this.isAtEnd() || this.at("}")) break;
      this.push(this.parseMatchArm());
      arms += 1;
      // A `,` after an arm separates it from the next one, so `match c { C.Red => 1, C.Blue => 2 }`
      // parses; GRAM-006 writes the arms with no separator, and the newline form stays canonical.
      if (this.at(",")) {
        this.bump();
        continue;
      }
      const tok = this.peek();
      if (tok !== undefined && tok.kind !== "newline" && tok.kind !== ";" && tok.kind !== "}") {
        this.report("E2001", tok.span, `Found '${tok.text}' after a match arm.`);
        this.start("error");
        while (!this.isAtEnd() && !this.at("newline") && !this.at(";") && !this.at("}")) this.bump();
        this.push(this.finish(this.here()));
      }
    }
    if (arms === 0) this.report("E2011", open.span, "The match has no arms.");
    this.closeDelimiter(open, "}", true);
    this.depth -= 1;
    return this.finish(this.here());
  }

  /** `pat '=>' expr`. A missing `=>` is E2010 when the arm body follows the pattern directly,
   *  and the general E2002 when the token after the pattern is not a body at all. */
  private parseMatchArm(): CstNode {
    this.start("matchArm");
    const pattern = this.parsePattern("matchArm");
    this.push(pattern);
    if (pattern.kind === "error") {
      // E2009 was reported; keep the rest of the arm so the tree stays lossless and no
      // second error cascades from the missing pattern.
      const tok = this.peek();
      if (tok !== undefined && tok.kind !== "newline" && tok.kind !== ";" && tok.kind !== "}") {
        this.start("error");
        while (!this.isAtEnd() && !this.at("newline") && !this.at(";") && !this.at("}")) this.bump();
        this.push(this.finish(this.here()));
      }
      return this.finish(this.here());
    }
    if (this.atArrowStart()) {
      this.bump(); // '='
      this.bump(); // '>'
    } else {
      const tok = this.peek();
      if (tok !== undefined && startsExpression(tok)) {
        this.report("E2010", this.spanHere(), `Found '${tok.text}' where '=>' was expected.`);
      } else {
        this.report("E2002", this.spanHere(), `Expected '=>' after the pattern, found '${this.tokenTextHere()}'.`);
      }
      if (tok !== undefined && tok.kind !== "newline" && tok.kind !== ";" && tok.kind !== "}") {
        this.start("error");
        while (!this.isAtEnd() && !this.at("newline") && !this.at(";") && !this.at("}")) this.bump();
        this.push(this.finish(this.here()));
      }
      return this.finish(this.here());
    }
    this.skipNewlinesInside();
    this.push(this.parseExpr());
    return this.finish(this.here());
  }

  /** `lambda = 'fn' '(' [param {',' param}] ')' (block | expr)`. A lambda's parameters need no
   *  type (E2007 is for a declared function). */
  private parseLambda(): CstNode {
    this.start("lambda");
    this.bump(); // 'fn'
    this.parseParamList(false);
    if (this.at("{")) {
      this.push(this.parseBlock());
    } else {
      const save = this.pos;
      const newlines = this.takeNewlinesRaw();
      if (this.at("{")) {
        this.pushAll(newlines);
        this.push(this.parseBlock());
      } else {
        this.pos = save;
        this.push(this.parseExpr());
      }
    }
    return this.finish(this.here());
  }

  /** `params = [ param { ',' param } ]`, in parentheses. `requireTypes` is true for a declared
   *  function, a trait signature and a task, where a parameter without a type is E2007. */
  private parseParamList(requireTypes: boolean): void {
    if (!this.at("(")) {
      this.report("E2002", this.spanHere(), "Expected '(' to open the parameter list.");
      return;
    }
    const open = this.bump(); // '('
    this.depth += 1;
    this.skipNewlinesInside();
    const seen = new Set<string>();
    if (!this.at(")")) {
      for (;;) {
        this.push(this.parseParam(requireTypes, seen));
        this.skipNewlinesInside();
        if (!this.at(",")) break;
        this.bump(); // ','
        this.skipNewlinesInside();
        if (this.at(")")) break; // a trailing comma
      }
    }
    this.closeDelimiter(open, ")", false);
    this.depth -= 1;
  }

  /** `param = ['mut'] ident [ ':' type ]`. A declared function's parameter without a type is
   *  E2007, and a name used twice in one list is E2008.
   *
   *  `mut` before the name is the mut parameter (`fn bump(mut self: P)`, `fn add(mut x: int)`).
   *  GRAM-005's `param` production spells no `mut` — declarations.md writes `params` without
   *  defining it, and `grammar/setu.ebnf` has `param = ident [ ':' type ]` — so this is the
   *  smallest extension that gives LANG-032's `mut` a meaning on a parameter; see summary.md.
   *  It is taken as the modifier only when a name follows, so a parameter that is itself named
   *  `mut` (a keyword the name position accepts) keeps parsing as before. */
  private parseParam(requireTypes = false, seen?: Set<string>): CstNode {
    this.start("param");
    if (this.atMutModifier()) this.bump(); // 'mut'
    if (this.at("ident") || this.at("keyword")) {
      const name = this.bump();
      if (seen !== undefined) {
        if (seen.has(name.text)) {
          this.report("E2008", name.span, `Parameter '${name.text}' appears more than once.`);
        } else {
          seen.add(name.text);
        }
      }
    } else {
      this.report("E2002", this.spanHere(), "Expected a parameter name.");
    }
    if (this.at(":")) this.parseColonType();
    else if (requireTypes) {
      this.report("E2007", this.spanHere(), "The parameter has no ': type'.");
    }
    return this.finish(this.here());
  }

  // ---- declarations (GRAM-005) ----

  /** True when the current token starts a declaration. Declarations live only at module level
   *  (GRAM-005); `fn` starts one only when a name follows, so `fn(x) x` stays a lambda. */
  private atDeclarationStart(): boolean {
    const tok = this.peek();
    if (tok === undefined || tok.kind !== "keyword") return false;
    switch (tok.text) {
      case "module":
      case "import":
      case "struct":
      case "enum":
      case "trait":
      case "impl":
      case "type":
      case "const":
      case "agent":
      case "macro":
        return true;
      case "fn": {
        const next = this.peek(1);
        return next !== undefined && next.kind === "ident";
      }
      case "pub":
      case "async": {
        const next = this.peek(1);
        return (
          next !== undefined && next.kind === "keyword" && (next.text === "fn" || next.text === "async")
        );
      }
      default:
        return false;
    }
  }

  /** `decl = moduleDecl | importDecl | fnDecl | structDecl | enumDecl | traitDecl | implDecl
   *        | typeAlias | constDecl | agentDecl | macroDecl` (GRAM-005). */
  private parseDecl(): CstNode {
    const tok = this.peek();
    const word = tok !== undefined && tok.kind === "keyword" ? tok.text : "";
    switch (word) {
      case "module":
        return this.parseModuleDecl();
      case "import":
        return this.parseImportDecl();
      case "struct":
        return this.parseStructDecl();
      case "enum":
        return this.parseEnumDecl();
      case "trait":
        return this.parseTraitDecl();
      case "impl":
        return this.parseImplDecl();
      case "type":
        return this.parseTypeAlias();
      case "const":
        return this.parseConstDecl();
      case "agent":
        return this.parseAgentDecl();
      case "macro":
        return this.parseMacroDecl();
      default:
        return this.parseFnDecl(); // 'fn', 'pub', 'async'
    }
  }

  /** The name of a declaration: an identifier, or E2002. */
  private parseDeclName(what: string): void {
    if (this.at("ident")) this.bump();
    else this.report("E2002", this.spanHere(), `Expected a name after '${what}'.`);
  }

  /** `moduleDecl = 'module' ident`. */
  private parseModuleDecl(): CstNode {
    this.start("moduleDecl");
    this.bump(); // 'module'
    this.parseDeclName("module");
    return this.finish(this.here());
  }

  /** `importDecl = 'import' string [ 'as' ident ]`. `as` is contextual: the lexer has no keyword. */
  private parseImportDecl(): CstNode {
    this.start("importDecl");
    this.bump(); // 'import'
    if (this.at("string") || this.at("rawString") || this.at("multilineString")) this.bump();
    else this.report("E2002", this.spanHere(), `Expected a string after 'import', found '${this.tokenTextHere()}'.`);
    if (this.atIdent("as")) {
      this.bump(); // 'as'
      if (this.at("ident")) this.bump();
      else this.report("E2002", this.spanHere(), "Expected a name after 'as'.");
    }
    return this.finish(this.here());
  }

  /** `fnDecl = ['pub'] ['async'] 'fn' ident [generic] '(' params ')' ['->' type] [effects] block`. */
  private parseFnDecl(): CstNode {
    this.start("fnDecl");
    if (this.atKeyword("pub")) this.bump();
    if (this.atKeyword("async")) this.bump();
    if (!this.atKeyword("fn")) {
      this.report("E2002", this.spanHere(), `Expected 'fn' to start the function, found '${this.tokenTextHere()}'.`);
      return this.finish(this.here());
    }
    this.bump(); // 'fn'
    this.parseDeclName("fn");
    if (this.at("[")) this.push(this.parseGeneric());
    this.parseParamList(true);
    if (this.at("->")) {
      this.bump(); // '->'
      this.push(this.parseType());
    } else {
      this.report("E2006", this.spanHere(), "The function has no '-> type'.");
    }
    this.parseEffectsOpt();
    this.parseFnBody("function body");
    return this.finish(this.here());
  }

  /** The block of a function, a task or a macro. A body that is not a block is E2012. */
  private parseFnBody(what: string): void {
    if (this.at("{")) {
      this.push(this.parseBlock());
      return;
    }
    this.report("E2012", this.spanHere(), `Expected '{' to open the ${what}.`);
    this.start("error");
    while (!this.isAtEnd() && !this.at("newline") && !this.at(";") && !this.at("}")) this.bump();
    this.push(this.finish(this.here()));
  }

  /** `effects = 'effect' '[' effectName { ',' effectName } ']'` (GRAM-008). `effect` is
   *  contextual: the lexer has no such keyword. */
  private parseEffectsOpt(): void {
    if (!this.atIdent("effect")) return;
    const bracket = this.peek(1);
    if (bracket === undefined || bracket.kind !== "[") return;
    this.start("effects");
    this.bump(); // 'effect'
    const open = this.bump(); // '['
    this.depth += 1;
    this.skipNewlinesInside();
    if (!this.at("]")) {
      for (;;) {
        if (this.at("ident") || this.at("keyword")) this.bump();
        else this.report("E2002", this.spanHere(), `Expected an effect name, found '${this.tokenTextHere()}'.`);
        this.skipNewlinesInside();
        if (!this.at(",")) break;
        this.bump(); // ','
        this.skipNewlinesInside();
        if (this.at("]")) break; // a trailing comma
      }
    }
    this.closeDelimiter(open, "]", false);
    this.depth -= 1;
    this.push(this.finish(this.here()));
  }

  /** `generic = '[' ident { ':' bound } { ',' ident { ':' bound } } ']'` (GRAM-007).
   *  An empty list, a missing name or a missing bound is E2021. */
  private parseGeneric(): CstNode {
    this.start("generic");
    const open = this.bump(); // '['
    this.depth += 1;
    this.skipNewlinesInside();
    if (this.at("]")) {
      this.report("E2021", open.span, "The parameter list is empty.");
    } else {
      for (;;) {
        this.push(this.parseGenericParam());
        this.skipNewlinesInside();
        if (!this.at(",")) break;
        this.bump(); // ','
        this.skipNewlinesInside();
        if (this.at("]")) break; // a trailing comma
      }
    }
    this.closeDelimiter(open, "]", false, "E2021");
    this.depth -= 1;
    return this.finish(this.here());
  }

  /** `ident [ ':' bound ]` inside a generic parameter list. */
  private parseGenericParam(): CstNode {
    this.start("genericParam");
    if (this.at("ident")) this.bump();
    else this.report("E2021", this.spanHere(), `Found '${this.tokenTextHere()}' where a type parameter was expected.`);
    if (this.at(":")) {
      this.bump(); // ':'
      if (this.at("ident")) this.bump();
      else this.report("E2021", this.spanHere(), `Expected a bound after ':', found '${this.tokenTextHere()}'.`);
    }
    return this.finish(this.here());
  }

  /** A braced body: `{` items `}`. Items are separated by newlines, commas or semicolons.
   *  A missing `{` is E2012; an item that consumes nothing is E2001 so the loop ends. */
  private parseBodyItems(what: string, item: () => void): void {
    if (!this.at("{")) {
      this.report("E2012", this.spanHere(), `Expected '{' to open the ${what} body.`);
      this.start("error");
      while (!this.isAtEnd() && !this.at("newline") && !this.at(";") && !this.at("}")) this.bump();
      this.push(this.finish(this.here()));
      return;
    }
    const open = this.bump(); // '{'
    for (;;) {
      while (this.at("newline") || this.at(",") || this.at(";")) this.bump();
      if (this.isAtEnd() || this.at("}")) break;
      const before = this.pos;
      item();
      if (this.pos === before) {
        const tok = this.peek();
        if (tok === undefined) break;
        this.report("E2001", tok.span, `Found '${tok.text}' where the ${what} body expected an item.`);
        this.start("error");
        this.bump();
        this.push(this.finish(this.here()));
        continue;
      }
      // An item that stopped in the middle of a line: keep the rest of it, so one broken item
      // does not cascade into the next.
      const after = this.peek();
      if (
        after !== undefined &&
        after.kind !== "newline" &&
        after.kind !== "," &&
        after.kind !== ";" &&
        after.kind !== "}"
      ) {
        this.report("E2001", after.span, `Found '${after.text}' after a ${what} item.`);
        this.start("error");
        while (!this.isAtEnd() && !this.at("newline") && !this.at(",") && !this.at(";") && !this.at("}")) {
          this.bump();
        }
        this.push(this.finish(this.here()));
      }
    }
    this.closeDelimiter(open, "}", true);
  }

  /** `structDecl = 'struct' ident [generic] '{' { fieldDecl } '}'`. */
  private parseStructDecl(): CstNode {
    this.start("structDecl");
    this.bump(); // 'struct'
    this.parseDeclName("struct");
    if (this.at("[")) this.push(this.parseGeneric());
    this.parseBodyItems("struct", () => {
      this.push(this.parseFieldDecl());
    });
    return this.finish(this.here());
  }

  /** `fieldDecl = ident ':' type`. A field whose `:` has no type is E2022, and the rest of its
   *  line is kept in an error node so the next field is not read out of the broken one. */
  private parseFieldDecl(): CstNode {
    this.start("fieldDecl");
    if (this.at("ident")) this.bump();
    else this.report("E2002", this.spanHere(), "Expected a field name.");
    if (!this.at(":")) {
      this.report("E2002", this.spanHere(), "Expected ':' and a type after the field name.");
      return this.finish(this.here());
    }
    this.bump(); // ':'
    if (this.atTypeStart()) {
      this.push(this.parseType());
    } else {
      this.report("E2022", this.spanHere(), `Found '${this.tokenTextHere()}'.`);
      this.start("error");
      while (!this.isAtEnd() && !this.at("newline") && !this.at(",") && !this.at(";") && !this.at("}")) {
        this.bump();
      }
      this.push(this.finish(this.here()));
    }
    return this.finish(this.here());
  }

  /** `enumDecl = 'enum' ident [generic] '{' { variantDecl } '}'`. */
  private parseEnumDecl(): CstNode {
    this.start("enumDecl");
    this.bump(); // 'enum'
    this.parseDeclName("enum");
    if (this.at("[")) this.push(this.parseGeneric());
    this.parseBodyItems("enum", () => {
      this.push(this.parseVariantDecl());
    });
    return this.finish(this.here());
  }

  /** `variantDecl = ident [ '(' [ type { ',' type } ] ')' ]`. */
  private parseVariantDecl(): CstNode {
    this.start("variantDecl");
    if (this.at("ident")) this.bump();
    else this.report("E2002", this.spanHere(), "Expected a variant name.");
    if (this.at("(")) {
      const open = this.bump(); // '('
      this.depth += 1;
      this.skipNewlinesInside();
      if (!this.at(")")) {
        for (;;) {
          this.push(this.parseType());
          this.skipNewlinesInside();
          if (!this.at(",")) break;
          this.bump(); // ','
          this.skipNewlinesInside();
          if (this.at(")")) break; // a trailing comma
        }
      }
      this.closeDelimiter(open, ")", false);
      this.depth -= 1;
    }
    return this.finish(this.here());
  }

  /** `traitDecl = 'trait' ident [generic] '{' { fnSig } '}'`. */
  private parseTraitDecl(): CstNode {
    this.start("traitDecl");
    this.bump(); // 'trait'
    this.parseDeclName("trait");
    if (this.at("[")) this.push(this.parseGeneric());
    this.parseBodyItems("trait", () => {
      this.push(this.parseFnSig());
    });
    return this.finish(this.here());
  }

  /** `fnSig = 'fn' ident '(' params ')' [ '->' type ] [effects]`. */
  private parseFnSig(): CstNode {
    this.start("fnSig");
    if (!this.atKeyword("fn")) {
      this.report("E2002", this.spanHere(), `Expected 'fn' to start the signature, found '${this.tokenTextHere()}'.`);
      return this.finish(this.here());
    }
    this.bump(); // 'fn'
    this.parseDeclName("fn");
    this.parseParamList(true);
    if (this.at("->")) {
      this.bump(); // '->'
      this.push(this.parseType());
    } else {
      this.report("E2006", this.spanHere(), "The signature has no '-> type'.");
    }
    this.parseEffectsOpt();
    return this.finish(this.here());
  }

  /** `implDecl = 'impl' ident [ 'for' type ] '{' { fnDecl } '}'`. */
  private parseImplDecl(): CstNode {
    this.start("implDecl");
    this.bump(); // 'impl'
    this.parseDeclName("impl");
    if (this.atKeyword("for")) {
      this.bump(); // 'for'
      this.push(this.parseType());
    }
    this.parseBodyItems("impl", () => {
      this.push(this.parseFnDecl());
    });
    return this.finish(this.here());
  }

  /** `typeAlias = 'type' ident '=' type`. */
  private parseTypeAlias(): CstNode {
    this.start("typeAlias");
    this.bump(); // 'type'
    this.parseDeclName("type");
    if (this.at("=")) {
      this.bump(); // '='
      this.push(this.parseType());
    } else {
      this.report("E2002", this.spanHere(), `Expected '=' and a type, found '${this.tokenTextHere()}'.`);
    }
    return this.finish(this.here());
  }

  /** `constDecl = 'const' ident '=' expr`. */
  private parseConstDecl(): CstNode {
    this.start("constDecl");
    this.bump(); // 'const'
    this.parseDeclName("const");
    if (this.at("=")) {
      this.bump(); // '='
      this.push(this.parseExpr());
    } else {
      this.report("E2002", this.spanHere(), `Expected '=' and a value, found '${this.tokenTextHere()}'.`);
    }
    return this.finish(this.here());
  }

  /** `agentDecl = 'agent' ident '{' { agentItem } '}'` (GRAM-009). */
  private parseAgentDecl(): CstNode {
    this.start("agentDecl");
    this.bump(); // 'agent'
    this.parseDeclName("agent");
    this.parseBodyItems("agent", () => {
      this.push(this.parseAgentItem());
    });
    return this.finish(this.here());
  }

  /** `agentItem = 'tools' ':' list | 'budget' ':' record | fnDecl | taskDecl`.
   *  `tools`, `budget` and `task` are contextual: the lexer has no such keywords. */
  private parseAgentItem(): CstNode {
    if (this.atIdent("task")) return this.parseTaskDecl();
    if (this.atKeyword("pub") || this.atKeyword("async") || this.atKeyword("fn")) return this.parseFnDecl();
    return this.parseAgentValue();
  }

  /** `'tools' ':' list` or `'budget' ':' record`. */
  private parseAgentValue(): CstNode {
    this.start("agentItem");
    if (this.atIdent("tools") || this.atIdent("budget")) {
      this.bump(); // 'tools' | 'budget'
      if (this.at(":")) {
        this.bump(); // ':'
        this.push(this.parseDelimitedLiteral());
      } else {
        this.report("E2002", this.spanHere(), `Expected ':' after the agent item, found '${this.tokenTextHere()}'.`);
      }
    } else {
      this.report("E2001", this.spanHere(), `Found '${this.tokenTextHere()}' where an agent item was expected.`);
      this.bump();
    }
    return this.finish(this.here());
  }

  /** A `[...]` list or a `{...}` record (GRAM-011), scanned by balance and kept whole. */
  private parseDelimitedLiteral(): CstNode {
    const tok = this.peek();
    if (tok === undefined || (tok.kind !== "[" && tok.kind !== "{")) {
      this.report("E2002", this.spanHere(), `Expected '[' or '{', found '${this.tokenTextHere()}'.`);
      return cstNode("error", [], this.here());
    }
    const isList = tok.kind === "[";
    this.start(isList ? "listLiteral" : "recordLiteral");
    const open = this.bump();
    let level = 1;
    this.depth += 1;
    while (!this.isAtEnd() && level > 0) {
      const here = this.peek();
      if (here === undefined) break;
      if (isList && here.kind === "[") level += 1;
      else if (!isList && here.kind === "{") level += 1;
      else if (isList && here.kind === "]") level -= 1;
      else if (!isList && here.kind === "}") level -= 1;
      this.bump();
    }
    this.depth -= 1;
    if (level > 0) this.reportUnclosed(open, !isList);
    return this.finish(this.here());
  }

  /** `taskDecl = 'task' ident '(' params ')' '->' type block` (GRAM-009). */
  private parseTaskDecl(): CstNode {
    this.start("taskDecl");
    this.bump(); // 'task'
    this.parseDeclName("task");
    this.parseParamList(true);
    if (this.at("->")) {
      this.bump(); // '->'
      this.push(this.parseType());
    } else {
      this.report("E2006", this.spanHere(), "The task has no '-> type'.");
    }
    this.parseFnBody("task body");
    return this.finish(this.here());
  }

  /** `macroDecl = 'macro' ident '(' macroParams ')' block` (GRAM-010). */
  private parseMacroDecl(): CstNode {
    this.start("macroDecl");
    this.bump(); // 'macro'
    this.parseDeclName("macro");
    if (this.at("(")) {
      const open = this.bump(); // '('
      this.depth += 1;
      this.skipNewlinesInside();
      if (!this.at(")")) {
        for (;;) {
          if (this.at("ident")) this.bump();
          else this.report("E2002", this.spanHere(), `Expected a macro parameter name, found '${this.tokenTextHere()}'.`);
          this.skipNewlinesInside();
          if (!this.at(",")) break;
          this.bump(); // ','
          this.skipNewlinesInside();
          if (this.at(")")) break; // a trailing comma
        }
      }
      this.closeDelimiter(open, ")", false);
      this.depth -= 1;
    } else {
      this.report("E2002", this.spanHere(), `Expected '(' after the macro name, found '${this.tokenTextHere()}'.`);
    }
    this.parseFnBody("macro body");
    return this.finish(this.here());
  }

  // ---- types (GRAM-002) ----

  /** True when the current token can start a type: a name, or `fn` for a function type. */
  private atTypeStart(): boolean {
    const tok = this.peek();
    if (tok === undefined) return false;
    if (tok.kind === "ident") return true;
    return tok.kind === "keyword" && tok.text === "fn";
  }

  /** The text of the token here, for a diagnostic message. */
  private tokenTextHere(): string {
    const tok = this.peek();
    return tok === undefined ? "the end of the file" : tok.text;
  }

  /** `type = name [ '[' type { ',' type } ']' ] | type '?' | type '|' type` (GRAM-002).
   *  Postfix `?` binds tighter than `|`, so `A? | B` is `(A?) | B`. */
  private parseType(): CstNode {
    return this.parseTypeUnion();
  }

  /** `union = type { '|' type }`, left-associative. */
  private parseTypeUnion(): CstNode {
    let node = this.parseTypePostfix();
    while (this.at("|")) {
      this.start("typeUnion");
      this.push(node);
      this.bump(); // '|'
      this.skipNewlinesInside();
      this.push(this.parseTypePostfix());
      node = this.finish(this.here());
    }
    return node;
  }

  /** `type '?'`: binds tighter than `|`. */
  private parseTypePostfix(): CstNode {
    let node = this.parseTypePrimary();
    while (this.at("?")) {
      this.start("typeOptional");
      this.push(node);
      this.bump(); // '?'
      node = this.finish(this.here());
    }
    return node;
  }

  /** `name [ '[' type { ',' type } ']' ]`, or a `fnType`. */
  private parseTypePrimary(): CstNode {
    const tok = this.peek();
    if (tok !== undefined && tok.kind === "keyword" && tok.text === "fn") return this.parseFnType();
    this.start("typeRef");
    if (tok !== undefined && tok.kind === "ident") {
      this.bump(); // the type name
    } else {
      this.report("E2002", this.spanHere(), `Expected a type name, found '${this.tokenTextHere()}'.`);
      return this.finish(this.here());
    }
    // A qualified type name (`Map.Entry`) was accepted by WP-003's type reference; keep it.
    while (this.at(".")) {
      this.bump(); // '.'
      if (this.at("ident")) this.bump();
      else {
        this.report("E2002", this.spanHere(), "Expected a type name after '.'.");
        break;
      }
    }
    if (this.at("[")) this.parseTypeArgs();
    return this.finish(this.here());
  }

  /** `[ type { ',' type } ]` after a type name: `Map[Text, int]`. */
  private parseTypeArgs(): void {
    const open = this.bump(); // '['
    this.depth += 1;
    this.skipNewlinesInside();
    if (!this.at("]")) {
      for (;;) {
        this.push(this.parseType());
        this.skipNewlinesInside();
        if (!this.at(",")) break;
        this.bump(); // ','
        this.skipNewlinesInside();
        if (this.at("]")) break; // a trailing comma
      }
    }
    this.closeDelimiter(open, "]", false);
    this.depth -= 1;
  }

  /** `fnType = 'fn' '(' [type { ',' type }] ')' '->' type` (GRAM-002). */
  private parseFnType(): CstNode {
    this.start("fnType");
    this.bump(); // 'fn'
    if (this.at("(")) {
      const open = this.bump(); // '('
      this.depth += 1;
      this.skipNewlinesInside();
      if (!this.at(")")) {
        for (;;) {
          this.push(this.parseType());
          this.skipNewlinesInside();
          if (!this.at(",")) break;
          this.bump(); // ','
          this.skipNewlinesInside();
          if (this.at(")")) break; // a trailing comma
        }
      }
      this.closeDelimiter(open, ")", false);
      this.depth -= 1;
    } else {
      this.report("E2002", this.spanHere(), "Expected '(' after 'fn' in a function type.");
    }
    if (this.at("->")) {
      this.bump(); // '->'
      this.push(this.parseType());
    } else {
      this.report("E2002", this.spanHere(), `Expected '->' in a function type, found '${this.tokenTextHere()}'.`);
    }
    return this.finish(this.here());
  }

  /** A `:` and the type after it, both kept in the current node. A `:` that is not followed by
   *  a type is E2022. */
  private parseColonType(): void {
    this.bump(); // ':'
    if (!this.atTypeStart()) {
      this.report("E2022", this.spanHere(), `Found '${this.tokenTextHere()}'.`);
      return;
    }
    this.push(this.parseType());
  }

  // ---- patterns (GRAM-006) ----

  /** `pat = '_' | ident | literal | enumPat | structPat | tuplePat | listPat
   *        | pat '|' pat | ident '@' pat | pat 'if' expr` (GRAM-006).
   *  `@` binds tightest, then `|`, then the `if` guard. `context` picks the code reported
   *  when the token cannot start a pattern: E2009 in a match arm, E2002 elsewhere. */
  private parsePattern(context: PatternContext): CstNode {
    let node = this.parseOrPattern(context);
    if (this.atKeyword("if")) {
      this.start("guardPat");
      this.push(node);
      this.bump(); // 'if'
      this.skipNewlinesInside();
      this.push(this.parseExpr());
      node = this.finish(this.here());
    }
    return node;
  }

  private parseOrPattern(context: PatternContext): CstNode {
    let node = this.parseBindPattern(context);
    while (this.at("|")) {
      this.start("orPat");
      this.push(node);
      this.bump(); // '|'
      this.skipNewlinesInside();
      this.push(this.parseBindPattern(context));
      node = this.finish(this.here());
    }
    return node;
  }

  /** `ident '@' pat`. The lexer (WP-002) emits no `@` token yet, so the binding form is matched
   *  on the token's text: a stream that carries one parses, and the tree keeps it as a leaf. */
  private parseBindPattern(context: PatternContext): CstNode {
    const tok = this.peek();
    const next = this.peek(1);
    if (
      tok !== undefined &&
      tok.kind === "ident" &&
      tok.text !== "_" &&
      next !== undefined &&
      next.text === "@"
    ) {
      this.start("atPat");
      this.bump(); // the name
      this.bump(); // '@'
      this.skipNewlinesInside();
      this.push(this.parseBindPattern(context));
      return this.finish(this.here());
    }
    return this.parsePrimaryPattern(context);
  }

  /** The atomic patterns: wildcard, ident, literal, enum, struct, tuple, list. */
  private parsePrimaryPattern(context: PatternContext): CstNode {
    const tok = this.peek();
    if (tok === undefined) {
      this.reportPatternStart(context, this.spanHere(), "the end of the file");
      this.start("error");
      return this.finish(this.here());
    }
    switch (tok.kind) {
      case "int":
      case "float":
      case "string":
      case "rawString":
      case "multilineString":
      case "char":
      case "byte":
        this.start("literalPat");
        this.bump();
        return this.finish(this.here());
      case "keyword":
        if (tok.text === "true" || tok.text === "false" || tok.text === "none") {
          this.start("literalPat");
          this.bump();
          return this.finish(this.here());
        }
        break;
      case "ident": {
        if (tok.text === "_") {
          this.start("wildcardPat");
          this.bump();
          return this.finish(this.here());
        }
        const next = this.peek(1);
        if (next !== undefined && next.kind === ".") return this.parseEnumPattern();
        if (next !== undefined && next.kind === "{") return this.parseStructPattern(context);
        this.start("identPat");
        this.bump();
        return this.finish(this.here());
      }
      case "(":
        return this.parseTuplePattern(context);
      case "[":
        return this.parseListPattern(context);
      default:
        break;
    }
    this.reportPatternStart(context, tok.span, `'${tok.text}'`);
    this.start("error");
    this.bump();
    return this.finish(this.here());
  }

  private reportPatternStart(context: PatternContext, span: Span, found: string): void {
    if (context === "matchArm") {
      this.report("E2009", span, `Found ${found} where a pattern was expected.`);
    } else {
      this.report("E2002", span, `Expected a pattern, found ${found}.`);
    }
  }

  /** `enumPat = ident '.' ident`. */
  private parseEnumPattern(): CstNode {
    this.start("enumPat");
    this.bump(); // the enum name
    this.bump(); // '.'
    if (this.at("ident")) this.bump();
    else this.report("E2002", this.spanHere(), "Expected a variant name after '.'.");
    return this.finish(this.here());
  }

  /** `structPat = ident '{' [ patField { ',' patField } ] '}'`. */
  private parseStructPattern(context: PatternContext): CstNode {
    this.start("structPat");
    this.bump(); // the struct name
    const open = this.bump(); // '{'
    this.depth += 1;
    this.skipNewlinesInside();
    if (!this.at("}")) {
      for (;;) {
        this.push(this.parsePatField(context));
        this.skipNewlinesInside();
        if (!this.at(",")) break;
        this.bump(); // ','
        this.skipNewlinesInside();
        if (this.at("}")) break; // a trailing comma
      }
    }
    this.closeDelimiter(open, "}", true);
    this.depth -= 1;
    return this.finish(this.here());
  }

  /** `patField = ident [ ':' pat ]`. */
  private parsePatField(context: PatternContext): CstNode {
    this.start("patField");
    if (this.at("ident")) this.bump();
    else this.report("E2002", this.spanHere(), "Expected a field name in the pattern.");
    if (this.at(":")) {
      this.bump(); // ':'
      this.push(this.parsePattern(context));
    }
    return this.finish(this.here());
  }

  /** `tuplePat = '(' [ pat { ',' pat } ] ')'`. */
  private parseTuplePattern(context: PatternContext): CstNode {
    this.start("tuplePat");
    const open = this.bump(); // '('
    this.depth += 1;
    this.skipNewlinesInside();
    if (!this.at(")")) {
      for (;;) {
        this.push(this.parsePattern(context));
        this.skipNewlinesInside();
        if (!this.at(",")) break;
        this.bump(); // ','
        this.skipNewlinesInside();
        if (this.at(")")) break; // a trailing comma
      }
    }
    this.closeDelimiter(open, ")", false);
    this.depth -= 1;
    return this.finish(this.here());
  }

  /** `listPat = '[' [ pat { ',' pat } ] ']'`. */
  private parseListPattern(context: PatternContext): CstNode {
    this.start("listPat");
    const open = this.bump(); // '['
    this.depth += 1;
    this.skipNewlinesInside();
    if (!this.at("]")) {
      for (;;) {
        this.push(this.parsePattern(context));
        this.skipNewlinesInside();
        if (!this.at(",")) break;
        this.bump(); // ','
        this.skipNewlinesInside();
        if (this.at("]")) break; // a trailing comma
      }
    }
    this.closeDelimiter(open, "]", false);
    this.depth -= 1;
    return this.finish(this.here());
  }
}

/** True when the token can start an expression (used to tell `guard` and `return` apart from a
 *  bare identifier). */
function startsExpression(token: Token): boolean {
  switch (token.kind) {
    case "ident":
    case "int":
    case "float":
    case "string":
    case "rawString":
    case "multilineString":
    case "char":
    case "byte":
    case "(":
    case "[":
    case "-":
    case "!":
      return true;
    case "keyword":
      return (
        token.text === "if" ||
        token.text === "match" ||
        token.text === "fn" ||
        token.text === "true" ||
        token.text === "false" ||
        token.text === "none"
      );
    default:
      return false;
  }
}

/** Parse one token stream into a lossless syntax tree plus the diagnostics it found.
 *
 * Pure: the same tokens give the same tree and the same diagnostics, every time.
 */
export function parse(tokens: readonly Token[]): ParseResult {
  return new CstParser(tokens).parseSourceFile();
}
