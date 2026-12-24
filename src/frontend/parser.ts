/** Setu parser — tokens to a lossless concrete syntax tree.
 *
 * Pure function `parse(tokens)`: the same tokens always give the same tree and the same
 * diagnostics, with no module-level state. Every token is kept as a leaf of the tree, with the
 * trivia it carries, so the formatter can round-trip the source (PASS-003).
 * Plan: PASS-003 (parser), GRAM-003 (expressions), GRAM-004 (statements), GRAM-018 (ambiguities),
 * and the parser diagnostics E2001–E2004.
 *
 * Precedence, lowest first (GRAM-003: "The pipe operator is left-associative with the lowest
 * precedence above assignment"):
 *
 *   assignment  = += -=      right-associative
 *   pipe        |>           left-associative
 *   ??  or  and  ==  !=  <  <=  >  >=  +  -  *  /  %    all left-associative, one level each
 *   unary       - ! +
 *   postfix     call  member .  index []
 *   primary     literal  ident  ( expr )  if  match  fn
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

/** The parser diagnostics this pass can report. */
export type ParserDiagnosticCode = "E2001" | "E2002" | "E2003" | "E2004";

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
};

/** Binary operator levels, loosest first. Every level is left-associative.
 *  Keywords (`or`, `and`) are matched by their text, operators by their kind. */
const BINARY_LEVELS: readonly (readonly string[])[] = [
  ["??"],
  ["or"],
  ["and"],
  ["==", "!="],
  ["<", "<=", ">", ">="],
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

  /** Consume the closer that matches `open`, or report why it is missing. */
  private closeDelimiter(open: Token, close: TokenKind, isBlockBrace: boolean): void {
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
    this.report("E2002", this.spanHere(), `Expected '${close}'.`);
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
    if (tok.kind === "keyword") {
      switch (tok.text) {
        case "let":
          this.push(this.parseLetStmt());
          return;
        case "if":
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

  /** `block = '{' { stmt } [expr] '}'` (GRAM-004). */
  private parseBlock(): CstNode {
    this.start("block");
    const open = this.bump(); // '{'
    this.parseStatements(true);
    if (this.at("}")) this.bump();
    else this.reportUnclosed(open, true);
    return this.finish(open.span.end);
  }

  /** A block where the grammar requires one: `if`, `else`, `for`, `while`, `try`, `guard`, `defer`. */
  private parseRequiredBlock(): CstNode {
    if (this.at("{")) return this.parseBlock();
    this.report("E2002", this.spanHere(), "Expected '{'.");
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
    if (this.at(":")) {
      this.bump();
      this.push(this.parseTypeRef());
    }
    if (this.at("=")) {
      this.bump();
      this.push(this.parseExpr());
    }
    return this.finish(this.here());
  }

  /** `ifStmt = 'if' expr block ['else' (ifStmt | block)]`, and the same shape as `ifExpr`. */
  private parseIf(asExpr: boolean): CstNode {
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
    }
    return this.finish(this.here());
  }

  /** `forStmt = 'for' ident 'in' expr block` — `in` is contextual, the lexer has no such keyword. */
  private parseForStmt(): CstNode {
    this.start("forStmt");
    this.bump(); // 'for'
    if (this.at("ident")) this.bump();
    else this.report("E2002", this.spanHere(), "Expected a loop variable after 'for'.");
    if (this.atIdent("in")) this.bump();
    else this.report("E2002", this.spanHere(), "Expected 'in'.");
    this.push(this.parseExpr());
    this.push(this.parseRequiredBlock());
    return this.finish(this.here());
  }

  private parseWhileStmt(): CstNode {
    this.start("whileStmt");
    this.bump(); // 'while'
    this.push(this.parseExpr());
    this.push(this.parseRequiredBlock());
    return this.finish(this.here());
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

  /** Postfix forms: call `(args)`, member `.name`, index `[expr]`. */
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

  /** `matchExpr = 'match' expr '{' { matchArm } '}'`, `matchArm = pattern '=>' expr`. */
  private parseMatch(): CstNode {
    this.start("matchExpr");
    this.bump(); // 'match'
    this.push(this.parseExpr());
    if (!this.at("{")) {
      this.report("E2002", this.spanHere(), "Expected '{' after the match target.");
      return this.finish(this.here());
    }
    const open = this.bump(); // '{'
    this.depth += 1;
    for (;;) {
      while (this.at("newline") || this.at(";")) this.bump();
      if (this.isAtEnd() || this.at("}")) break;
      this.push(this.parseMatchArm());
      const tok = this.peek();
      if (tok !== undefined && tok.kind !== "newline" && tok.kind !== ";" && tok.kind !== "}") {
        this.report("E2001", tok.span, `Found '${tok.text}' after a match arm.`);
        this.start("error");
        while (!this.isAtEnd() && !this.at("newline") && !this.at(";") && !this.at("}")) this.bump();
        this.push(this.finish(this.here()));
      }
    }
    this.closeDelimiter(open, "}", true);
    this.depth -= 1;
    return this.finish(this.here());
  }

  private parseMatchArm(): CstNode {
    this.start("matchArm");
    // The pattern stops below the assignment level so `=>` is not read as an assignment.
    this.push(this.parsePipe());
    if (this.atArrowStart()) {
      this.bump(); // '='
      this.bump(); // '>'
    } else {
      this.report("E2002", this.spanHere(), "Expected '=>' after the pattern.");
      const tok = this.peek();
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

  /** `lambda = 'fn' '(' [param {',' param}] ')' (block | expr)`. */
  private parseLambda(): CstNode {
    this.start("lambda");
    this.bump(); // 'fn'
    if (this.at("(")) {
      const open = this.bump(); // '('
      this.depth += 1;
      this.skipNewlinesInside();
      if (!this.at(")")) {
        for (;;) {
          this.push(this.parseParam());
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
      this.report("E2002", this.spanHere(), "Expected '(' after 'fn'.");
    }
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

  private parseParam(): CstNode {
    this.start("param");
    if (this.at("ident") || this.at("keyword")) this.bump();
    else this.report("E2002", this.spanHere(), "Expected a parameter name.");
    if (this.at(":")) {
      this.bump();
      this.push(this.parseTypeRef());
    }
    return this.finish(this.here());
  }

  /** A type in a `let` or a parameter list: a name with `?`/`!` and bracketed type arguments.
   *  Types belong to a later work package; this only keeps the tokens in the tree. */
  private parseTypeRef(): CstNode {
    this.start("typeRef");
    const tok = this.peek();
    if (tok !== undefined && (tok.kind === "ident" || tok.kind === "keyword")) this.bump();
    else this.report("E2002", this.spanHere(), "Expected a type name.");
    for (;;) {
      if (this.at("?") || this.at("!")) {
        this.bump();
        continue;
      }
      if (this.at(".")) {
        this.bump();
        if (this.at("ident") || this.at("keyword")) this.bump();
        continue;
      }
      if (this.at("[")) {
        this.scanTypeBrackets();
        continue;
      }
      break;
    }
    return this.finish(this.here());
  }

  /** Bracketed type arguments, scanned by balance: `[int]`, `[Map[Text, int]]`. */
  private scanTypeBrackets(): void {
    const open = this.bump(); // '['
    let level = 1;
    this.depth += 1;
    while (!this.isAtEnd() && level > 0) {
      if (this.at("[")) level += 1;
      else if (this.at("]")) level -= 1;
      this.bump();
    }
    this.depth -= 1;
    if (level > 0) this.reportUnclosed(open, false);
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
