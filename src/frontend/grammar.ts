// generated from grammar/setu.ebnf — do not edit
// Setu grammar v0.1 — regenerate with: python3 tools/gen_grammar.py

export const GENERATED_FROM = "grammar/setu.ebnf" as const;
export const GRAMMAR_VERSION = "0.1" as const;

/** Associativity of a precedence level: the plan states 'right associative' for one level. */
export type Associativity = "left" | "right";

/** One level of the GRAM-012 operator precedence table. */
export interface PrecedenceLevel {
  readonly level: number;
  readonly operators: readonly string[];
  readonly associativity: Associativity;
  /** The parenthesised note in the plan table, "" when the plan gives none. */
  readonly note: string;
}

export const PRECEDENCE: readonly PrecedenceLevel[] = [
  { level: 1, operators: [".", "?", "!"], associativity: "left", note: "postfix" },
  { level: 2, operators: ["-", "!"], associativity: "left", note: "unary" },
  { level: 3, operators: ["*", "/", "%"], associativity: "left", note: "" },
  { level: 4, operators: ["+", "-"], associativity: "left", note: "" },
  { level: 5, operators: ["<", "<=", ">", ">=", "==", "!="], associativity: "left", note: "" },
  { level: 6, operators: ["and"], associativity: "left", note: "" },
  { level: 7, operators: ["or"], associativity: "left", note: "" },
  { level: 8, operators: ["|>", "|>"], associativity: "left", note: "" },
  { level: 9, operators: ["??"], associativity: "left", note: "" },
  { level: 10, operators: ["=", "+=", "-="], associativity: "right", note: "right associative" },
];

/** The parser's operator precedence table, tightest first: the @prec block the @support
 *  section carries beside the GRAM-012 table. It names the operators the parser implements
 *  but GRAM-012 does not (the bitwise and shift operators, AUDIT-P3), and it supersedes
 *  PRECEDENCE where the two differ. PRECEDENCE itself stays the plan's 10-level table. */
export const SUPPORT_PRECEDENCE: readonly PrecedenceLevel[] = [
  { level: 1, operators: [".", "?", "!"], associativity: "left", note: "postfix" },
  { level: 2, operators: ["-", "!", "+"], associativity: "left", note: "unary" },
  { level: 3, operators: ["*", "/", "%"], associativity: "left", note: "" },
  { level: 4, operators: ["+", "-"], associativity: "left", note: "" },
  { level: 5, operators: ["<<", ">>", ">>>"], associativity: "left", note: "" },
  { level: 6, operators: ["<", "<=", ">", ">="], associativity: "left", note: "" },
  { level: 7, operators: ["==", "!="], associativity: "left", note: "" },
  { level: 8, operators: ["&"], associativity: "left", note: "" },
  { level: 9, operators: ["^"], associativity: "left", note: "" },
  { level: 10, operators: ["|"], associativity: "left", note: "" },
  { level: 11, operators: ["and"], associativity: "left", note: "" },
  { level: 12, operators: ["or"], associativity: "left", note: "" },
  { level: 13, operators: ["??"], associativity: "left", note: "" },
  { level: 14, operators: ["|>"], associativity: "left", note: "" },
  { level: 15, operators: ["=", "+=", "-="], associativity: "right", note: "right associative" },
];

/** Lexical token table: terminals that are lowercase words. */
export const KEYWORDS: readonly string[] = ["after", "agent", "and", "as", "async", "break", "budget", "catch", "const", "continue", "default", "defer", "effect", "else", "enum", "false", "fn", "for", "from", "guard", "handle", "if", "impl", "import", "in", "let", "macro", "match", "module", "mut", "none", "or", "pub", "quote", "return", "select", "spawn", "struct", "task", "throw", "tools", "trait", "true", "try", "type", "while", "with"];

/** Lexical token table: terminals made only of operator characters. */
export const OPERATORS: readonly string[] = ["!", "!=", "%", "&", "*", "*/", "+", "+=", "-", "-=", "->", ".", "..", "...", "/", "/*", "//", "///", "<", "<<", "<=", "=", "==", "=>", ">", ">=", ">>", ">>>", "?", "??", "^", "|", "|>"];

/** Lexical token table: every other terminal (brackets, separators, sigils). */
export const PUNCTUATION: readonly string[] = ["\"", "$", "(", ")", ",", "0b", "0o", "0x", ":", "@", "[", "]", "_", "{", "}"];

export interface TokenTable {
  readonly keywords: readonly string[];
  readonly operators: readonly string[];
  readonly punctuation: readonly string[];
}

export const TOKENS: TokenTable = { keywords: KEYWORDS, operators: OPERATORS, punctuation: PUNCTUATION };

/** Rule-name index: every production in the grammar file, sorted by name. */
export interface RuleEntry {
  readonly name: string;
  /** The grammar page the rule block comes from; 'supporting' for the v0.1 completion rules. */
  readonly page: string;
  /** The page's Doc ID (GRAM-0NN), or "" when the rule has no page of its own. */
  readonly docId: string;
}

export const RULES: readonly RuleEntry[] = [
  { name: "agentDecl", page: "agents.md", docId: "GRAM-009" },
  { name: "agentItem", page: "agents.md", docId: "GRAM-009" },
  { name: "arg", page: "expressions.md", docId: "GRAM-003" },
  { name: "arm", page: "concurrency.md", docId: "GRAM-016" },
  { name: "assign", page: "supporting", docId: "" },
  { name: "attrArgs", page: "supporting", docId: "" },
  { name: "attribute", page: "attributes.md", docId: "GRAM-013" },
  { name: "bin", page: "supporting", docId: "" },
  { name: "binary", page: "supporting", docId: "" },
  { name: "bitwiseOp", page: "supporting", docId: "" },
  { name: "block", page: "statements.md", docId: "GRAM-004" },
  { name: "blockComment", page: "comments.md", docId: "GRAM-014" },
  { name: "bool", page: "supporting", docId: "" },
  { name: "bound", page: "supporting", docId: "" },
  { name: "breakStmt", page: "supporting", docId: "" },
  { name: "call", page: "expressions.md", docId: "GRAM-003" },
  { name: "catchClause", page: "error-handling.md", docId: "GRAM-017" },
  { name: "catchClauseSupported", page: "supporting", docId: "" },
  { name: "char", page: "supporting", docId: "" },
  { name: "comment", page: "lexical.md", docId: "GRAM-001" },
  { name: "constDecl", page: "supporting", docId: "" },
  { name: "continueStmt", page: "supporting", docId: "" },
  { name: "decl", page: "declarations.md", docId: "GRAM-005" },
  { name: "deferStmt", page: "supporting", docId: "" },
  { name: "digit", page: "supporting", docId: "" },
  { name: "docComment", page: "comments.md", docId: "GRAM-014" },
  { name: "duration", page: "supporting", docId: "" },
  { name: "effectDecl", page: "effects.md", docId: "GRAM-008" },
  { name: "effectName", page: "supporting", docId: "" },
  { name: "effects", page: "effects.md", docId: "GRAM-008" },
  { name: "enumDecl", page: "supporting", docId: "" },
  { name: "enumPat", page: "supporting", docId: "" },
  { name: "escape", page: "supporting", docId: "" },
  { name: "expand", page: "macros.md", docId: "GRAM-010" },
  { name: "expr", page: "expressions.md", docId: "GRAM-003" },
  { name: "exprStmt", page: "supporting", docId: "" },
  { name: "fieldDecl", page: "supporting", docId: "" },
  { name: "float", page: "supporting", docId: "" },
  { name: "fnDecl", page: "declarations.md", docId: "GRAM-005" },
  { name: "fnSig", page: "supporting", docId: "" },
  { name: "fnType", page: "types.md", docId: "GRAM-002" },
  { name: "forStmt", page: "supporting", docId: "" },
  { name: "generic", page: "generics.md", docId: "GRAM-007" },
  { name: "guardStmt", page: "supporting", docId: "" },
  { name: "handle", page: "effects.md", docId: "GRAM-008" },
  { name: "hex", page: "supporting", docId: "" },
  { name: "ident", page: "lexical.md", docId: "GRAM-001" },
  { name: "ifExpr", page: "supporting", docId: "" },
  { name: "ifLetExpr", page: "supporting", docId: "" },
  { name: "ifStmt", page: "supporting", docId: "" },
  { name: "implDecl", page: "supporting", docId: "" },
  { name: "importDecl", page: "supporting", docId: "" },
  { name: "index", page: "supporting", docId: "" },
  { name: "inlineTable", page: "supporting", docId: "" },
  { name: "int", page: "lexical.md", docId: "GRAM-001" },
  { name: "key", page: "packages.md", docId: "GRAM-015" },
  { name: "label", page: "supporting", docId: "" },
  { name: "lambda", page: "supporting", docId: "" },
  { name: "letStmt", page: "supporting", docId: "" },
  { name: "letter", page: "supporting", docId: "" },
  { name: "lineComment", page: "comments.md", docId: "GRAM-014" },
  { name: "list", page: "supporting", docId: "" },
  { name: "listPat", page: "supporting", docId: "" },
  { name: "literal", page: "literals.md", docId: "GRAM-011" },
  { name: "macroDecl", page: "macros.md", docId: "GRAM-010" },
  { name: "macroParams", page: "supporting", docId: "" },
  { name: "manifest", page: "packages.md", docId: "GRAM-015" },
  { name: "map", page: "supporting", docId: "" },
  { name: "mapEntry", page: "supporting", docId: "" },
  { name: "matchArm", page: "supporting", docId: "" },
  { name: "matchExpr", page: "supporting", docId: "" },
  { name: "member", page: "supporting", docId: "" },
  { name: "moduleDecl", page: "supporting", docId: "" },
  { name: "name", page: "supporting", docId: "" },
  { name: "newline", page: "supporting", docId: "" },
  { name: "oct", page: "supporting", docId: "" },
  { name: "operator", page: "supporting", docId: "" },
  { name: "param", page: "supporting", docId: "" },
  { name: "params", page: "supporting", docId: "" },
  { name: "pat", page: "patterns.md", docId: "GRAM-006" },
  { name: "patField", page: "supporting", docId: "" },
  { name: "pipe", page: "expressions.md", docId: "GRAM-003" },
  { name: "quote", page: "macros.md", docId: "GRAM-010" },
  { name: "range", page: "supporting", docId: "" },
  { name: "record", page: "supporting", docId: "" },
  { name: "returnStmt", page: "supporting", docId: "" },
  { name: "selectExpr", page: "concurrency.md", docId: "GRAM-016" },
  { name: "set", page: "supporting", docId: "" },
  { name: "shiftOp", page: "supporting", docId: "" },
  { name: "spawnExpr", page: "concurrency.md", docId: "GRAM-016" },
  { name: "stmt", page: "statements.md", docId: "GRAM-004" },
  { name: "stmtSupport", page: "supporting", docId: "" },
  { name: "string", page: "lexical.md", docId: "GRAM-001" },
  { name: "structDecl", page: "supporting", docId: "" },
  { name: "structPat", page: "supporting", docId: "" },
  { name: "taskDecl", page: "agents.md", docId: "GRAM-009" },
  { name: "text", page: "supporting", docId: "" },
  { name: "throwStmt", page: "error-handling.md", docId: "GRAM-017" },
  { name: "traitDecl", page: "supporting", docId: "" },
  { name: "tryExpr", page: "supporting", docId: "" },
  { name: "tryStmt", page: "error-handling.md", docId: "GRAM-017" },
  { name: "tuple", page: "supporting", docId: "" },
  { name: "tuplePat", page: "supporting", docId: "" },
  { name: "type", page: "types.md", docId: "GRAM-002" },
  { name: "typeAlias", page: "supporting", docId: "" },
  { name: "unary", page: "supporting", docId: "" },
  { name: "union", page: "types.md", docId: "GRAM-002" },
  { name: "unit", page: "supporting", docId: "" },
  { name: "value", page: "packages.md", docId: "GRAM-015" },
  { name: "variantDecl", page: "supporting", docId: "" },
  { name: "whileStmt", page: "supporting", docId: "" },
];

/** Syntax-highlighting groups, derived from the token table and the rule names. */
export interface HighlightGroup {
  readonly name: string;
  readonly terminals: readonly string[];
  readonly rules: readonly string[];
}

export const HIGHLIGHT_GROUPS: readonly HighlightGroup[] = [
  { name: "keyword", terminals: ["after", "agent", "and", "as", "async", "break", "budget", "catch", "const", "continue", "default", "defer", "effect", "else", "enum", "false", "fn", "for", "from", "guard", "handle", "if", "impl", "import", "in", "let", "macro", "match", "module", "mut", "none", "or", "pub", "quote", "return", "select", "spawn", "struct", "task", "throw", "tools", "trait", "true", "try", "type", "while", "with"], rules: [] },
  { name: "operator", terminals: ["!", "!=", "%", "&", "*", "*/", "+", "+=", "-", "-=", "->", ".", "..", "...", "/", "/*", "//", "///", "<", "<<", "<=", "=", "==", "=>", ">", ">=", ">>", ">>>", "?", "??", "^", "|", "|>"], rules: [] },
  { name: "punctuation", terminals: ["\"", "$", "(", ")", ",", "0b", "0o", "0x", ":", "@", "[", "]", "_", "{", "}"], rules: [] },
  { name: "comment", terminals: [], rules: ["blockComment", "comment", "docComment", "lineComment"] },
  { name: "string", terminals: [], rules: ["string"] },
  { name: "number", terminals: [], rules: ["float", "int"] },
  { name: "identifier", terminals: [], rules: ["ident"] },
  { name: "type", terminals: [], rules: ["fnType", "generic", "type", "typeAlias", "union"] },
];
