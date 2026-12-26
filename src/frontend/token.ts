/** Setu frontend — token, span and trivia types.
 *
 * The shapes the lexer (WP-002) produces and the parser (WP-003) consumes.
 * Plan: PASS-002 (lexer), GRAM-001 (lexical), GRAM-011 (literals), GRAM-014 (comments).
 * Spans are UTF-8 byte offsets into the source text, 0-based and half-open [start, end).
 */

/** A half-open range of UTF-8 byte offsets into the source text. */
export interface Span {
  /** First byte of the range (inclusive). */
  readonly start: number;
  /** Byte just past the range (exclusive). */
  readonly end: number;
}

/** The kinds of trivia the lexer recognises. Trivia is attached to the token that follows it. */
export type TriviaKind =
  | "whitespace"
  | "newline"
  | "lineComment"
  | "blockComment"
  | "docComment";

/** A run of source that carries no syntactic meaning of its own. */
export interface Trivia {
  readonly kind: TriviaKind;
  readonly text: string;
  readonly span: Span;
}

/** Every kind of token the lexer emits.
 *
 * Words (identifiers and keywords) carry the `"ident"` / `"keyword"` kind; operators and
 * punctuation carry their own source spelling as the kind, so `tokens[i].kind === "<="` reads
 * naturally. Newlines are emitted as tokens because they end a statement (GRAM-001).
 */
export type TokenKind =
  | "ident"
  | "keyword"
  | "int"
  | "float"
  | "string"
  | "rawString"
  | "multilineString"
  | "char"
  | "byte"
  | "newline"
  | "."
  | "?"
  | "!"
  | "*"
  | "/"
  | "%"
  | "+"
  | "-"
  | "<"
  | "<="
  | ">"
  | ">="
  | "=="
  | "!="
  | "|>"
  | "??"
  | "&"
  | "^"
  | "<<"
  | ">>"
  | ">>>"
  | "="
  | "+="
  | "-="
  | "("
  | ")"
  | "["
  | "]"
  | "{"
  | "}"
  | ","
  | ":"
  | "@"
  | ";"
  | "|"
  | "->";

/** One lexed token: its kind, its source spelling, its byte span, and the trivia before it. */
export interface Token {
  readonly kind: TokenKind;
  readonly text: string;
  readonly span: Span;
  /** Leading trivia: whitespace, comments and other trivia that precede this token. */
  readonly trivia: readonly Trivia[];
}

/** Diagnostic severities. The lexer emits only `"error"` records today. */
export type Severity = "error" | "warning" | "info";

/** A compiler diagnostic: a stable code, a cause, a fix and the span it applies to. */
export interface Diagnostic {
  readonly code: string;
  readonly severity: Severity;
  readonly title: string;
  readonly cause: string;
  readonly fix: string;
  readonly span: Span;
}
