/** Setu compiler — the text form of a type, read back (WP-055).
 *
 * The monomorphiser's fixtures (`tests/fixtures/mono/*.json`) and its snapshots state a type the
 * way a programmer writes it — `int`, `list[int]`, `Pair[int, string]`, `T?`,
 * `fn(int) -> bool`, `(int, string)` — and this module reads that text into the compiler's own
 * type (`src/types/types.ts`). The inverse is `renderType`, which `src/types/types.ts` already
 * has, so `renderType(parseTypeText(text))` is the canonical spelling of the same type.
 *
 * It reads types only, and only the spellings `renderType` writes: a qualified name keeps its
 * dots (`Map.Entry`), a generic application uses `[ ]` (GRAM-007), `?` is postfix (LANG-020),
 * `|` is a union (LANG-021), `fn(...) -> ...` is a function type (GRAM-002) and `(a, b)` is a
 * tuple (LANG-011). `Option[T]` is kept as the named type it was written as; `normalize` turns it
 * into `T?` (LANG-020) when the type enters a pass.
 *
 * This is a reader for text this work package writes, not a source parser: the frontend's parser
 * (`src/frontend/parser.ts`) is the one that reads a program, and it reports diagnostics rather
 * than throwing. A text that is not a type throws `TypeTextError` with the offset it stopped at.
 *
 * Plan: GRAM-002 (types), GRAM-007 (generics), LANG-011, LANG-020, LANG-021, WP-055.
 */

import {
  fnOf,
  isPrimitiveName,
  named,
  optionalOf,
  param,
  prim,
  tupleOf,
  unionOf,
  type Type,
} from "../types/types.js";

/** A type text that is not a type: what was found, and the offset in the text. */
export class TypeTextError extends Error {
  constructor(
    message: string,
    readonly offset: number,
  ) {
    super(`${message} (at offset ${offset})`);
    this.name = "TypeTextError";
  }
}

/** One token of a type text. */
interface Token {
  readonly kind: "name" | "punct" | "end";
  readonly text: string;
  readonly offset: number;
}

/** Split a type text into names and punctuation. Every character that is not a name character is
 *  one punctuation token, so `->` is `-` then `>`, and the parser reads it as one arrow. */
function tokenize(text: string): readonly Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i] as string;
    if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") {
      i += 1;
      continue;
    }
    const isNameChar = /[A-Za-z0-9_.]/.test(ch);
    if (!isNameChar) {
      tokens.push({ kind: "punct", text: ch, offset: i });
      i += 1;
      continue;
    }
    let j = i;
    while (j < text.length && /[A-Za-z0-9_.]/.test(text[j] as string)) j += 1;
    tokens.push({ kind: "name", text: text.slice(i, j), offset: i });
    i = j;
  }
  tokens.push({ kind: "end", text: "", offset: text.length });
  return tokens;
}

/** The parser of one type text. */
class TypeTextParser {
  private index = 0;

  constructor(
    private readonly tokens: readonly Token[],
    private readonly typeParams: ReadonlySet<string>,
  ) {}

  parse(): Type {
    const type = this.type();
    const next = this.peek();
    if (next.kind !== "end") {
      throw new TypeTextError(`unexpected \`${next.text}\` after a type`, next.offset);
    }
    return type;
  }

  private peek(): Token {
    return this.tokens[this.index] as Token;
  }

  private next(): Token {
    const token = this.peek();
    this.index += 1;
    return token;
  }

  private expectPunct(text: string): void {
    const token = this.peek();
    if (token.kind !== "punct" || token.text !== text) {
      throw new TypeTextError(`expected \`${text}\``, token.offset);
    }
    this.index += 1;
  }

  private atPunct(text: string): boolean {
    const token = this.peek();
    return token.kind === "punct" && token.text === text;
  }

  /** `type := postfix ('|' postfix)*` */
  private type(): Type {
    const first = this.postfix();
    const members: Type[] = [first];
    while (this.atPunct("|")) {
      this.index += 1;
      members.push(this.postfix());
    }
    return members.length === 1 ? first : unionOf(members);
  }

  /** `postfix := primary '?'*` */
  private postfix(): Type {
    let type = this.primary();
    while (this.atPunct("?")) {
      this.index += 1;
      type = optionalOf(type);
    }
    return type;
  }

  /** `primary := 'fn' '(' ... ')' '->' type | '(' ... ')' | ident ['[' ... ']']` */
  private primary(): Type {
    const token = this.peek();
    if (token.kind === "punct" && token.text === "(") {
      this.index += 1;
      const elements: Type[] = [];
      let comma = false;
      if (!this.atPunct(")")) {
        for (;;) {
          elements.push(this.type());
          if (this.atPunct(",")) {
            comma = true;
            this.index += 1;
            if (this.atPunct(")")) break;
            continue;
          }
          break;
        }
      }
      this.expectPunct(")");
      if (elements.length === 1 && !comma) return elements[0] as Type;
      return tupleOf(elements);
    }
    if (token.kind !== "name") {
      throw new TypeTextError("expected a type", token.offset);
    }
    this.index += 1;
    if (token.text === "fn" && this.atPunct("(")) {
      this.index += 1;
      const params: Type[] = [];
      if (!this.atPunct(")")) {
        for (;;) {
          params.push(this.type());
          if (this.atPunct(",")) {
            this.index += 1;
            continue;
          }
          break;
        }
      }
      this.expectPunct(")");
      if (!this.atPunct("-")) {
        throw new TypeTextError("expected `->` after a function type's parameters", this.peek().offset);
      }
      this.index += 1;
      this.expectPunct(">");
      const result = this.type();
      return fnOf(params, result);
    }
    const args: Type[] = [];
    if (this.atPunct("[")) {
      this.index += 1;
      if (this.atPunct("]")) {
        throw new TypeTextError("a type argument list is empty", this.peek().offset);
      }
      for (;;) {
        args.push(this.type());
        if (this.atPunct(",")) {
          this.index += 1;
          continue;
        }
        break;
      }
      this.expectPunct("]");
    }
    if (args.length === 0 && this.typeParams.has(token.text)) return param(token.text);
    if (args.length === 0 && isPrimitiveName(token.text)) return prim(token.text);
    if (args.length === 0 && token.text === "never") return { kind: "never" };
    return named(token.text, args);
  }
}

/** Read a type from its text (`int`, `list[int]`, `Pair[int, string]`, `T?`,
 *  `fn(int) -> bool`, `(int, string)`). Throws `TypeTextError` when the text is not a type.
 *
 * `typeParams` names the type parameters in scope: a bare name in it reads as the rigid parameter
 * `param(name)` (LANG-017) rather than as a named type, so `list[T]` with `["T"]` is a list of
 * the parameter `T` and substitutes the way the declaration's own type does. Without it every
 * bare name is a named type. */
export function parseTypeText(text: string, typeParams: readonly string[] = []): Type {
  const parser = new TypeTextParser(tokenize(text), new Set(typeParams));
  return parser.parse();
}

/** The type text of a type: `renderType`, re-exported so a caller that reads a type text and
 *  writes one back uses the two halves from one place. */
export { renderType } from "../types/types.js";

/** True when `text` is a type text this module reads. */
export function isTypeText(text: string): boolean {
  try {
    parseTypeText(text);
    return true;
  } catch {
    return false;
  }
}
