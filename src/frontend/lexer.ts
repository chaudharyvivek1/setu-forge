/** Setu lexer — source text to tokens with byte-offset spans and trivia attached.
 *
 * Pure function `lex(text)`: the same input always gives the same output, with no hidden state.
 * Plan: PASS-002 (lexer), GRAM-001 (lexical), GRAM-011 (literals), GRAM-014 (comments),
 * GRAM-012 (operators), and the lexical diagnostics E1001–E1030.
 */

import type { Diagnostic, Span, Token, TokenKind, Trivia, TriviaKind } from "./token.js";

/** The result of lexing one source text. */
export interface LexResult {
  readonly tokens: Token[];
  readonly diagnostics: Diagnostic[];
}

/** A stable diagnostic record: the fields every E10xx code carries. */
export interface DiagnosticRecord {
  readonly code: string;
  readonly severity: "error";
  readonly title: string;
  readonly cause: string;
  readonly fix: string;
}

/** The reserved words of Setu. The plan does not enumerate them, so this list is derived from
 *  the grammar pages (declarations, statements, operators) and is the lexer's own choice. */
export const KEYWORDS: ReadonlySet<string> = new Set([
  "let",
  "mut",
  "fn",
  "pub",
  "async",
  "module",
  "import",
  "struct",
  "enum",
  "trait",
  "impl",
  "type",
  "const",
  "agent",
  "macro",
  "if",
  "else",
  "when",
  "match",
  "for",
  "while",
  "loop",
  "break",
  "continue",
  "return",
  "throw",
  "try",
  "catch",
  "defer",
  "spawn",
  "await",
  "true",
  "false",
  "none",
  "and",
  "or",
]);

/** Every E10xx diagnostic record, verbatim from the plan's "Compiler record" blocks. */
export const DIAGNOSTIC_RECORDS: Readonly<Record<string, DiagnosticRecord>> = {
  E1001: {
    code: "E1001",
    severity: "error",
    title: "Unterminated string literal",
    cause: "The lexer reached the end of the line before the closing quote.",
    fix: "Close the quote, or write a raw string r'...' when the text contains quotes.",
  },
  E1002: {
    code: "E1002",
    severity: "error",
    title: "Unterminated block comment",
    cause: "A /* was opened and no */ was found before the end of the file.",
    fix: "Close the comment, or nest it correctly; Setu block comments do not nest.",
  },
  E1003: {
    code: "E1003",
    severity: "error",
    title: "Invalid escape sequence",
    cause: "A backslash in a string is followed by a character with no defined escape.",
    fix: "Use \\, \\n, \\t, \\r, \\0, \\u{...} or \\x.., or write a raw string.",
  },
  E1004: {
    code: "E1004",
    severity: "error",
    title: "Invalid numeric literal",
    cause: "The digits after the prefix are not valid for the base.",
    fix: "Check the prefix: 0x hex, 0b binary, 0o octal, or write the value in decimal.",
  },
  E1005: {
    code: "E1005",
    severity: "error",
    title: "Integer literal out of range",
    cause: "The literal does not fit a signed 64-bit integer.",
    fix: "Use bigint('...') or split the constant.",
  },
  E1006: {
    code: "E1006",
    severity: "error",
    title: "Invalid hex digit",
    cause: "A 0x literal contains a character outside 0-9a-fA-F.",
    fix: "Remove the invalid character or use the correct base prefix.",
  },
  E1007: {
    code: "E1007",
    severity: "error",
    title: "Invalid binary digit",
    cause: "A 0b literal contains a digit other than 0 or 1.",
    fix: "Remove the digit or convert the number to hex.",
  },
  E1008: {
    code: "E1008",
    severity: "error",
    title: "Invalid octal digit",
    cause: "A 0o literal contains a digit 8 or 9.",
    fix: "Remove the digit or write the value in decimal.",
  },
  E1009: {
    code: "E1009",
    severity: "error",
    title: "Empty character literal",
    cause: "A single-quoted literal has nothing between the quotes.",
    fix: "Write the character, or use an escape such as '\\0'.",
  },
  E1010: {
    code: "E1010",
    severity: "error",
    title: "Character literal too long",
    cause: "A single-quoted literal holds more than one character.",
    fix: "Use a string literal with double quotes for text.",
  },
  E1011: {
    code: "E1011",
    severity: "error",
    title: "Invalid unicode escape",
    cause: "A \\u{...} escape has no valid code point.",
    fix: "Write a code point from U+0000 to U+10FFFF, excluding surrogates.",
  },
  E1012: {
    code: "E1012",
    severity: "error",
    title: "Unterminated raw string",
    cause: "A raw string ran past its closing delimiter.",
    fix: "Close the raw string, or use a longer delimiter run.",
  },
  E1013: {
    code: "E1013",
    severity: "error",
    title: "Invalid string interpolation brace",
    cause: "A { in a template string has no matching } or the expression is empty.",
    fix: "Close the brace or escape it as {{ and }}.",
  },
  E1014: {
    code: "E1014",
    severity: "error",
    title: "Unexpected character",
    cause: "A character appears that cannot start any token.",
    fix: "Remove the character; check for a smart quote pasted from a document.",
  },
  E1015: {
    code: "E1015",
    severity: "error",
    title: "Tab in a multi-line string indent",
    cause: "A triple-quoted string has mixed tabs and spaces in its common indent.",
    fix: "Replace the tabs with spaces; the formatter can do this.",
  },
  E1016: {
    code: "E1016",
    severity: "error",
    title: "Invalid identifier start",
    cause: "An identifier begins with a digit or a symbol.",
    fix: "Start an identifier with a letter or an underscore.",
  },
  E1017: {
    code: "E1017",
    severity: "error",
    title: "Identifier contains an invalid character",
    cause: "An identifier contains a hyphen or another non-identifier character.",
    fix: "Use an underscore; names are snake_case for values and PascalCase for types.",
  },
  E1018: {
    code: "E1018",
    severity: "error",
    title: "Unterminated template expression",
    cause: "The expression inside { } in a string was not closed.",
    fix: "Close the expression or escape the brace.",
  },
  E1019: {
    code: "E1019",
    severity: "error",
    title: "Invalid float exponent",
    cause: "The exponent after e is missing its digits.",
    fix: "Write the exponent as e10 or e-3.",
  },
  E1020: {
    code: "E1020",
    severity: "error",
    title: "Float literal out of range",
    cause: "The literal is larger than the maximum finite double.",
    fix: "Use float.inf or scale the value.",
  },
  E1021: {
    code: "E1021",
    severity: "error",
    title: "Invalid suffix on numeric literal",
    cause: "A letter follows a numeric literal that is not a known suffix.",
    fix: "Remove the suffix or write the unit as a named constant.",
  },
  E1022: {
    code: "E1022",
    severity: "error",
    title: "Line continuation not allowed here",
    cause: "A backslash line continuation appears where newlines are not significant.",
    fix: "Remove the backslash; a newline inside brackets already continues the expression.",
  },
  E1023: {
    code: "E1023",
    severity: "error",
    title: "Nested block comment is not supported",
    cause: "A /* appears inside a block comment.",
    fix: "Use line comments inside a block comment, or split the comment.",
  },
  E1024: {
    code: "E1024",
    severity: "error",
    title: "Byte order mark after the first byte",
    cause: "A BOM appears in the middle of the file.",
    fix: "Remove the character; only one BOM at the start of the file is allowed.",
  },
  E1025: {
    code: "E1025",
    severity: "error",
    title: "Non-UTF-8 byte in source",
    cause: "The file contains a byte sequence that is not valid UTF-8.",
    fix: "Re-save the file as UTF-8 and remove the stray bytes.",
  },
  E1026: {
    code: "E1026",
    severity: "error",
    title: "Carriage-return-only line ending",
    cause: "The file uses old Mac line endings (CR only).",
    fix: "Convert the file to LF line endings.",
  },
  E1027: {
    code: "E1027",
    severity: "error",
    title: "Byte literal has an invalid escape",
    cause: "A b'...' literal contains an escape that is not a byte escape.",
    fix: "Use \\xNN for a byte escape.",
  },
  E1028: {
    code: "E1028",
    severity: "error",
    title: "Shebang line not first line",
    cause: "A #! line appears after the first line of the file.",
    fix: "Move the shebang to line 1 or delete it.",
  },
  E1029: {
    code: "E1029",
    severity: "error",
    title: "Unknown escape in raw string",
    cause: "A raw string ends with an odd number of backslashes.",
    fix: "Add one more backslash so the closing quote is not escaped.",
  },
  E1030: {
    code: "E1030",
    severity: "error",
    title: "Comment delimiter inside a doc comment",
    cause: "A doc comment contains a stray /* or */.",
    fix: "Remove the delimiter from the doc comment text.",
  },
};

/** Two-character operators, longest match first (GRAM-012). */
const TWO_CHAR_OPERATORS: ReadonlySet<string> = new Set([
  "<=",
  ">=",
  "==",
  "!=",
  "|>",
  "??",
  "+=",
  "-=",
  "->",
  "<<",
  ">>",
]);

/** Three-character operators, longest match first. */
const THREE_CHAR_OPERATORS: ReadonlySet<string> = new Set([">>>"]);

/** One-character operators and punctuation. */
const SINGLE_CHAR_OPERATORS: ReadonlySet<string> = new Set([
  ".",
  "?",
  "!",
  "*",
  "/",
  "%",
  "+",
  "-",
  "<",
  ">",
  "=",
  "(",
  ")",
  "[",
  "]",
  "{",
  "}",
  ",",
  ":",
  "@",
  ";",
  "|",
  "&",
  "^",
]);

/** The largest value a signed 64-bit integer holds (LANG-001). */
const INT64_MAX = 9223372036854775807n;

const isDigit = (c: string): boolean => c >= "0" && c <= "9";
const isHexDigit = (c: string): boolean =>
  isDigit(c) || (c >= "a" && c <= "f") || (c >= "A" && c <= "F");
const isIdentStart = (c: string): boolean =>
  (c >= "a" && c <= "z") || (c >= "A" && c <= "Z") || c === "_";
const isIdentPart = (c: string): boolean => isIdentStart(c) || isDigit(c);

/** UTF-8 length of one Unicode code point. */
function utf8Length(cp: number): number {
  if (cp <= 0x7f) return 1;
  if (cp <= 0x7ff) return 2;
  if (cp <= 0xffff) return 3;
  return 4;
}

/** Map every UTF-16 code-unit index to its UTF-8 byte offset, plus one past the end. */
function byteOffsets(text: string): number[] {
  const offsets: number[] = new Array<number>(text.length + 1).fill(0);
  let bytes = 0;
  let i = 0;
  while (i < text.length) {
    offsets[i] = bytes;
    const cp = text.codePointAt(i) ?? 0;
    const width = cp > 0xffff ? 2 : 1;
    for (let k = 1; k < width; k++) offsets[i + k] = bytes;
    bytes += utf8Length(cp);
    i += width;
  }
  offsets[text.length] = bytes;
  return offsets;
}

/** True when a triple-quoted string's content mixes tab-indented and space-indented lines. */
function hasMixedIndent(content: string): boolean {
  let sawTab = false;
  let sawSpace = false;
  for (const line of content.split("\n")) {
    if (line.trim().length === 0) continue;
    const indent = line.slice(0, line.length - line.trimStart().length);
    if (indent.includes("\t")) sawTab = true;
    if (indent.includes(" ")) sawSpace = true;
  }
  return sawTab && sawSpace;
}

/** Lex one source text. Pure: the same input always gives the same tokens and diagnostics. */
export function lex(text: string): LexResult {
  const tokens: Token[] = [];
  const diagnostics: Diagnostic[] = [];
  const offsets = byteOffsets(text);
  const len = text.length;
  let i = 0;
  let line = 1;

  const spanOf = (start: number, end: number): Span => ({
    start: offsets[start] ?? 0,
    end: offsets[end] ?? 0,
  });

  const charAt = (idx: number): string => text.charAt(idx);

  const addDiag = (code: string, start: number, end: number): void => {
    const rec = DIAGNOSTIC_RECORDS[code];
    if (rec === undefined) return;
    diagnostics.push({
      code: rec.code,
      severity: rec.severity,
      title: rec.title,
      cause: rec.cause,
      fix: rec.fix,
      span: spanOf(start, end),
    });
  };

  const isLineStart = (idx: number): boolean =>
    idx === 0 || charAt(idx - 1) === "\n" || charAt(idx - 1) === "\r";

  /** Scan an escape sequence starting at a backslash; return the index past it. */
  const scanEscape = (at: number): number => {
    const nx = charAt(at + 1);
    switch (nx) {
      case "\\":
      case '"':
      case "'":
      case "n":
      case "t":
      case "r":
      case "0":
        return at + 2;
      case "x": {
        if (isHexDigit(charAt(at + 2)) && isHexDigit(charAt(at + 3))) return at + 4;
        addDiag("E1003", at, Math.min(at + 2, len));
        return at + 2;
      }
      case "u": {
        if (charAt(at + 2) === "{") {
          let k = at + 3;
          let hex = "";
          while (k < len && isHexDigit(charAt(k))) {
            hex += charAt(k);
            k++;
          }
          if (charAt(k) !== "}" || hex.length === 0) {
            addDiag("E1011", at, Math.min(k + 1, len));
            return Math.min(k, len);
          }
          const cp = parseInt(hex, 16);
          if (cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) {
            addDiag("E1011", at, k + 1);
          }
          return k + 1;
        }
        let h = "";
        for (let k = at + 2; k < at + 6 && k < len; k++) h += charAt(k);
        if (h.length === 4 && [...h].every(isHexDigit)) return at + 6;
        addDiag("E1003", at, Math.min(at + 2, len));
        return at + 2;
      }
      default:
        addDiag("E1003", at, Math.min(at + 2, len));
        return at + 2;
    }
  };

  while (true) {
    const trivia: Trivia[] = [];
    const pushTrivia = (kind: TriviaKind, start: number, end: number): void => {
      trivia.push({ kind, text: text.slice(start, end), span: spanOf(start, end) });
    };

    // ---- leading trivia: whitespace, comments, BOM, shebang ----
    let gathering = true;
    while (gathering && i < len) {
      const c = charAt(i);

      if (c === " " || c === "\t") {
        const s = i;
        while (i < len && (charAt(i) === " " || charAt(i) === "\t")) i++;
        pushTrivia("whitespace", s, i);
        continue;
      }

      if (c === "\uFEFF") {
        const s = i;
        i++;
        if (s > 0) {
          addDiag("E1024", s, i);
          pushTrivia("whitespace", s, i);
        }
        continue;
      }

      if (c === "#" && charAt(i + 1) === "!" && isLineStart(i)) {
        const s = i;
        if (line > 1) addDiag("E1028", s, s + 2);
        while (i < len && charAt(i) !== "\n" && charAt(i) !== "\r") i++;
        pushTrivia("lineComment", s, i);
        continue;
      }

      if (c === "/" && charAt(i + 1) === "/") {
        const s = i;
        const isDoc = charAt(i + 2) === "/";
        while (i < len && charAt(i) !== "\n" && charAt(i) !== "\r") i++;
        const body = text.slice(s, i);
        pushTrivia(isDoc ? "docComment" : "lineComment", s, i);
        if (isDoc && (body.includes("/*") || body.includes("*/"))) {
          addDiag("E1030", s, i);
        }
        continue;
      }

      if (c === "/" && charAt(i + 1) === "*") {
        const s = i;
        i += 2;
        let closed = false;
        let nestedReported = false;
        while (i < len) {
          if (charAt(i) === "*" && charAt(i + 1) === "/") {
            i += 2;
            closed = true;
            break;
          }
          if (charAt(i) === "/" && charAt(i + 1) === "*") {
            if (!nestedReported) {
              addDiag("E1023", i, i + 2);
              nestedReported = true;
            }
            i += 2;
            continue;
          }
          if (charAt(i) === "\n") line++;
          i++;
        }
        if (!closed) addDiag("E1002", s, i);
        pushTrivia("blockComment", s, i);
        continue;
      }

      gathering = false;
    }

    if (i >= len) break;

    const start = i;
    const c = charAt(i);

    // ---- newline token ----
    if (c === "\n") {
      i++;
      line++;
      tokens.push({ kind: "newline", text: "\n", span: spanOf(start, i), trivia });
      continue;
    }
    if (c === "\r") {
      if (charAt(i + 1) === "\n") {
        i += 2;
        tokens.push({ kind: "newline", text: "\r\n", span: spanOf(start, i), trivia });
      } else {
        i++;
        addDiag("E1026", start, i);
        tokens.push({ kind: "newline", text: "\r", span: spanOf(start, i), trivia });
      }
      line++;
      continue;
    }

    // ---- identifiers, keywords, raw strings, byte literals ----
    if (isIdentStart(c)) {
      if (c === "r" && (charAt(i + 1) === '"' || charAt(i + 1) === "'")) {
        const quote = charAt(i + 1);
        i += 2;
        const contentStart = i;
        let closed = false;
        while (i < len) {
          const ch = charAt(i);
          if (ch === "\n" || ch === "\r") break;
          if (ch === "\\") {
            const nx = charAt(i + 1);
            if (nx === quote || nx === "\\") {
              i += 2;
              continue;
            }
            if (nx === "\n" || nx === "\r" || nx === "") {
              i += 1;
              break;
            }
            i += 2;
            continue;
          }
          if (ch === quote) {
            i++;
            closed = true;
            break;
          }
          i++;
        }
        if (!closed) {
          let bs = 0;
          let k = i - 1;
          while (k >= contentStart && charAt(k) === "\\") {
            bs++;
            k--;
          }
          addDiag(bs % 2 === 1 ? "E1029" : "E1012", start, i);
        }
        tokens.push({
          kind: "rawString",
          text: text.slice(start, i),
          span: spanOf(start, i),
          trivia,
        });
        continue;
      }

      if (c === "b" && charAt(i + 1) === "'") {
        i += 2;
        let closed = false;
        while (i < len) {
          const ch = charAt(i);
          if (ch === "'") {
            i++;
            closed = true;
            break;
          }
          if (ch === "\n" || ch === "\r") break;
          if (ch === "\\") {
            const nx = charAt(i + 1);
            if (nx === "x" && isHexDigit(charAt(i + 2)) && isHexDigit(charAt(i + 3))) {
              i += 4;
              continue;
            }
            if (nx === "\\" || nx === "'" || nx === "0") {
              i += 2;
              continue;
            }
            addDiag("E1027", i, Math.min(i + 2, len));
            i += 2;
            continue;
          }
          i++;
        }
        if (!closed) addDiag("E1001", start, i);
        tokens.push({
          kind: "byte",
          text: text.slice(start, i),
          span: spanOf(start, i),
          trivia,
        });
        continue;
      }

      let j = i;
      while (j < len && isIdentPart(charAt(j))) j++;
      const word = text.slice(start, j);
      i = j;
      if (charAt(i) === "-" && isIdentStart(charAt(i + 1))) {
        addDiag("E1017", i, i + 1);
      }
      tokens.push({
        kind: KEYWORDS.has(word) ? "keyword" : "ident",
        text: word,
        span: spanOf(start, i),
        trivia,
      });
      continue;
    }

    // ---- symbol-prefixed identifier: $name ----
    if (c === "$" && isIdentStart(charAt(i + 1))) {
      const s = i;
      i++;
      while (i < len && isIdentPart(charAt(i))) i++;
      addDiag("E1016", s, s + 1);
      tokens.push({ kind: "ident", text: text.slice(s, i), span: spanOf(s, i), trivia });
      continue;
    }

    // ---- numbers ----
    if (isDigit(c)) {
      if (c === "0" && (charAt(i + 1) === "x" || charAt(i + 1) === "b" || charAt(i + 1) === "o")) {
        const base = charAt(i + 1);
        const pstart = i;
        i += 2;
        const digitsStart = i;
        if (base === "x") {
          while (i < len && (isHexDigit(charAt(i)) || charAt(i) === "_")) i++;
        } else if (base === "b") {
          while (i < len && (charAt(i) === "0" || charAt(i) === "1" || charAt(i) === "_")) i++;
        } else {
          while (i < len && ((charAt(i) >= "0" && charAt(i) <= "7") || charAt(i) === "_")) i++;
        }
        const digits = text.slice(digitsStart, i).replace(/_/g, "");
        if (digits.length === 0) {
          addDiag("E1004", pstart, i);
        } else if (i < len && isIdentPart(charAt(i))) {
          const nx = charAt(i);
          if (base === "x" && !isHexDigit(nx)) addDiag("E1006", i, i + 1);
          else if (base === "b" && nx !== "0" && nx !== "1") addDiag("E1007", i, i + 1);
          else if (base === "o" && !(nx >= "0" && nx <= "7")) addDiag("E1008", i, i + 1);
          while (i < len && isIdentPart(charAt(i))) i++;
        } else {
          const prefix = base === "x" ? "0x" : base === "b" ? "0b" : "0o";
          const value = BigInt(prefix + digits);
          if (value > INT64_MAX) addDiag("E1005", pstart, i);
        }
        tokens.push({
          kind: "int",
          text: text.slice(pstart, i),
          span: spanOf(pstart, i),
          trivia,
        });
        continue;
      }

      let j = i;
      while (j < len && (isDigit(charAt(j)) || charAt(j) === "_")) j++;
      let isFloat = false;
      if (charAt(j) === "." && isDigit(charAt(j + 1))) {
        isFloat = true;
        j++;
        while (j < len && (isDigit(charAt(j)) || charAt(j) === "_")) j++;
      }
      let badExp = false;
      if (charAt(j) === "e" || charAt(j) === "E") {
        const eStart = j;
        const sign = charAt(j + 1);
        const hasSign = sign === "+" || sign === "-";
        const firstExpDigit = charAt(j + (hasSign ? 2 : 1));
        if (isDigit(firstExpDigit)) {
          isFloat = true;
          j += hasSign ? 2 : 1;
          while (j < len && (isDigit(charAt(j)) || charAt(j) === "_")) j++;
        } else if (isFloat) {
          addDiag("E1019", eStart, j + 1);
          badExp = true;
          j += 1;
        }
      }
      i = j;
      const numEnd = i;
      let suffixBad = false;
      if (!badExp && isIdentStart(charAt(i))) {
        addDiag("E1021", i, i + 1);
        suffixBad = true;
        while (i < len && isIdentPart(charAt(i))) i++;
      }
      const raw = text.slice(start, numEnd).replace(/_/g, "");
      const full = text.slice(start, i);
      if (isFloat) {
        if (!badExp && !Number.isFinite(Number(raw))) addDiag("E1020", start, numEnd);
        tokens.push({ kind: "float", text: full, span: spanOf(start, i), trivia });
      } else {
        if (!suffixBad && raw.length > 0) {
          let value = 0n;
          try {
            value = BigInt(raw);
          } catch {
            value = 0n;
          }
          if (value > INT64_MAX) addDiag("E1005", start, numEnd);
        }
        tokens.push({ kind: "int", text: full, span: spanOf(start, i), trivia });
      }
      continue;
    }

    // ---- triple-quoted multi-line string ----
    if (c === '"' && charAt(i + 1) === '"' && charAt(i + 2) === '"') {
      const s = i;
      i += 3;
      const contentStart = i;
      let closed = false;
      while (i < len) {
        if (charAt(i) === '"' && charAt(i + 1) === '"' && charAt(i + 2) === '"') {
          i += 3;
          closed = true;
          break;
        }
        if (charAt(i) === "\\") {
          i = scanEscape(i);
          continue;
        }
        if (charAt(i) === "\n") line++;
        i++;
      }
      if (!closed) addDiag("E1001", s, i);
      const content = text.slice(contentStart, closed ? i - 3 : i);
      if (hasMixedIndent(content)) addDiag("E1015", s, i);
      tokens.push({
        kind: "multilineString",
        text: text.slice(s, i),
        span: spanOf(s, i),
        trivia,
      });
      continue;
    }

    // ---- regular double-quoted string ----
    if (c === '"') {
      const s = i;
      i++;
      let closed = false;
      scan: while (i < len) {
        const ch = charAt(i);
        if (ch === '"') {
          i++;
          closed = true;
          break;
        }
        if (ch === "\n" || ch === "\r") break;
        if (ch === "\\") {
          i = scanEscape(i);
          continue;
        }
        if (ch === "{") {
          if (charAt(i + 1) === "{") {
            i += 2;
            continue;
          }
          const open = i;
          i++;
          if (charAt(i) === "}") {
            addDiag("E1013", open, i + 1);
            i++;
            continue;
          }
          let depth = 1;
          let found = false;
          while (i < len) {
            const e = charAt(i);
            if (e === "\n" || e === "\r" || e === '"') break;
            if (e === "{") depth++;
            else if (e === "}") {
              depth--;
              if (depth === 0) {
                i++;
                found = true;
                break;
              }
            }
            i++;
          }
          if (!found) {
            addDiag("E1018", open, i);
            if (charAt(i) === '"') {
              i++;
              closed = true;
            }
            break scan;
          }
          continue;
        }
        i++;
      }
      if (!closed) addDiag("E1001", s, i);
      tokens.push({ kind: "string", text: text.slice(s, i), span: spanOf(s, i), trivia });
      continue;
    }

    // ---- character literal ----
    if (c === "'") {
      const s = i;
      i++;
      if (charAt(i) === "'") {
        i++;
        addDiag("E1009", s, i);
        tokens.push({ kind: "char", text: text.slice(s, i), span: spanOf(s, i), trivia });
        continue;
      }
      let count = 0;
      while (i < len) {
        const ch = charAt(i);
        if (ch === "'" || ch === "\n" || ch === "\r") break;
        if (ch === "\\") {
          i = scanEscape(i);
          count++;
          continue;
        }
        i++;
        count++;
      }
      if (charAt(i) === "'") {
        i++;
        if (count > 1) addDiag("E1010", s, i);
      } else {
        addDiag("E1001", s, i);
      }
      tokens.push({ kind: "char", text: text.slice(s, i), span: spanOf(s, i), trivia });
      continue;
    }

    // ---- line continuation ----
    if (c === "\\" && (charAt(i + 1) === "\n" || charAt(i + 1) === "\r")) {
      addDiag("E1022", i, i + 1);
      i++;
      continue;
    }

    // ---- three-character operators ----
    const three = text.slice(i, i + 3);
    if (THREE_CHAR_OPERATORS.has(three)) {
      i += 3;
      tokens.push({ kind: three as TokenKind, text: three, span: spanOf(start, i), trivia });
      continue;
    }

    // ---- two-character operators ----
    const two = text.slice(i, i + 2);
    if (TWO_CHAR_OPERATORS.has(two)) {
      i += 2;
      tokens.push({ kind: two as TokenKind, text: two, span: spanOf(start, i), trivia });
      continue;
    }

    // ---- one-character operators and punctuation ----
    if (SINGLE_CHAR_OPERATORS.has(c)) {
      i += 1;
      tokens.push({ kind: c as TokenKind, text: c, span: spanOf(start, i), trivia });
      continue;
    }

    // ---- anything else: unexpected character ----
    const cp = text.codePointAt(i) ?? 0;
    const width = cp > 0xffff ? 2 : 1;
    const badStart = i;
    i += width;
    if (cp === 0xfffd || (cp >= 0xd800 && cp <= 0xdfff)) {
      addDiag("E1025", badStart, i);
    } else {
      addDiag("E1014", badStart, i);
    }
  }

  return { tokens, diagnostics };
}
