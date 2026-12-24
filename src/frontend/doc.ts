/** Setu frontend — the pretty-printing document algebra (Wadler/Leijen style).
 *
 * A `Doc` is a description of a layout, not a string: `render` turns it into text and decides,
 * per `group`, whether the group fits on the line it starts on. The algebra is pure and has no
 * dependency beyond itself, so the formatter (WP-006) and its test can both use it.
 * Plan: RES-025 (formatter design) — "Wadler-style pretty printing and round-trip guarantees".
 *
 * The vocabulary:
 *
 *   text("let")           literal text, never broken
 *   line                  a space when its group fits, a newline + indent when it does not
 *   softline              nothing when its group fits, a newline + indent when it does not
 *   hardline              always a newline + indent, and it forces every enclosing group to break
 *   concat / cat / join   sequence
 *   nest(n, doc)          add n columns of indentation to every newline inside doc
 *   group(doc)            try doc flat on the current line; break it if it does not fit
 *
 * `render` is the classic two-phase algorithm: a stack of frames, each carrying the indentation
 * it breaks to and whether it is being laid out flat or broken, plus a bounded look-ahead
 * (`fits`) that measures the flattened rest of the line before committing to flat.
 */

/** A layout description. Values are immutable and cheap to share. */
export type Doc =
  | { readonly kind: "empty" }
  | { readonly kind: "text"; readonly text: string }
  /** A break: `flat` is what it becomes when its group fits; `hard` never flattens. */
  | { readonly kind: "line"; readonly flat: string; readonly hard: boolean }
  | { readonly kind: "concat"; readonly parts: readonly Doc[] }
  | { readonly kind: "nest"; readonly indent: number; readonly doc: Doc }
  | { readonly kind: "group"; readonly doc: Doc };

/** The width `render` fits groups into when the caller names none. */
export const DEFAULT_WIDTH = 80;

/** The empty document: it renders as nothing. */
export const empty: Doc = { kind: "empty" };

/** A line that becomes a single space when its group fits. */
export const line: Doc = { kind: "line", flat: " ", hard: false };

/** A line that becomes nothing when its group fits. */
export const softline: Doc = { kind: "line", flat: "", hard: false };

/** A line that is always a break, and that forces every enclosing group to break. */
export const hardline: Doc = { kind: "line", flat: "", hard: true };

/** Literal text. A text that contains a newline is emitted as-is. */
export function text(value: string): Doc {
  return value === "" ? empty : { kind: "text", text: value };
}

/** The documents one after another. `empty` parts are dropped. */
export function concat(...parts: readonly Doc[]): Doc {
  return cat(parts);
}

/** The documents of an array one after another. */
export function cat(parts: readonly Doc[]): Doc {
  const kept = parts.filter((part) => part.kind !== "empty");
  if (kept.length === 0) return empty;
  if (kept.length === 1) {
    const only = kept[0];
    return only !== undefined ? only : empty;
  }
  return { kind: "concat", parts: kept };
}

/** `parts` with `separator` between each two of them. */
export function join(separator: Doc, parts: readonly Doc[]): Doc {
  const out: Doc[] = [];
  parts.forEach((part, index) => {
    if (index > 0) out.push(separator);
    out.push(part);
  });
  return cat(out);
}

/** Indent every newline inside `doc` by `indent` more columns. */
export function nest(indent: number, doc: Doc): Doc {
  if (indent === 0 || doc.kind === "empty") return doc;
  return { kind: "nest", indent, doc };
}

/** Lay `doc` out flat if it fits in the remaining width; otherwise break its `line`s. */
export function group(doc: Doc): Doc {
  if (doc.kind === "empty") return doc;
  return { kind: "group", doc };
}

/** One entry of the render stack: the indentation to break to, the mode, and the doc. */
interface Frame {
  readonly indent: number;
  readonly mode: "flat" | "break";
  readonly doc: Doc;
}

/** The column reached after writing `value` at column `col`. A text with a newline resets it. */
function advance(col: number, value: string): number {
  const lastBreak = value.lastIndexOf("\n");
  return lastBreak < 0 ? col + value.length : value.length - lastBreak - 1;
}

/** True when `first` (and the rest of the line after it) fits in `remaining` columns.
 *
 * `stack` is the render stack as it stands: the top of the stack is what is rendered next.
 * Everything is measured as if it were flat, which is what a group committing to flat would do.
 */
function fits(remaining: number, stack: readonly Frame[], first: Frame): boolean {
  let rem = remaining;
  const work: Frame[] = [...stack];
  work.push(first);
  while (work.length > 0) {
    const frame = work.pop();
    if (frame === undefined) return true;
    const { indent, mode, doc } = frame;
    switch (doc.kind) {
      case "empty":
        break;
      case "text": {
        // A text with a newline ends the line being measured, so the group fits as far as we know.
        if (doc.text.includes("\n")) return true;
        rem -= doc.text.length;
        if (rem < 0) return false;
        break;
      }
      case "concat": {
        for (let i = doc.parts.length - 1; i >= 0; i -= 1) {
          const part = doc.parts[i];
          if (part !== undefined) work.push({ indent, mode, doc: part });
        }
        break;
      }
      case "nest":
        work.push({ indent: indent + doc.indent, mode, doc: doc.doc });
        break;
      case "group":
        // A nested group is measured flat too: this is the classic bounded look-ahead.
        work.push({ indent, mode: "flat", doc: doc.doc });
        break;
      case "line":
        if (mode === "flat") {
          // A hard break inside the group being flattened: it can never be flat.
          if (doc.hard) return false;
          rem -= doc.flat.length;
          if (rem < 0) return false;
        } else {
          // A break in break mode ends the line being measured, and the line fits.
          return true;
        }
        break;
    }
  }
  return true;
}

/** Render `doc` to text, fitting groups into `width` columns. The result ends where the doc does:
 *  a trailing `hardline` is a trailing newline. */
export function render(doc: Doc, width: number = DEFAULT_WIDTH): string {
  const out: string[] = [];
  let col = 0;
  const stack: Frame[] = [{ indent: 0, mode: "break", doc }];
  while (stack.length > 0) {
    const frame = stack.pop();
    if (frame === undefined) break;
    const { indent, mode, doc: current } = frame;
    switch (current.kind) {
      case "empty":
        break;
      case "text":
        out.push(current.text);
        col = advance(col, current.text);
        break;
      case "concat": {
        for (let i = current.parts.length - 1; i >= 0; i -= 1) {
          const part = current.parts[i];
          if (part !== undefined) stack.push({ indent, mode, doc: part });
        }
        break;
      }
      case "nest":
        stack.push({ indent: indent + current.indent, mode, doc: current.doc });
        break;
      case "group": {
        const flat: Frame = { indent, mode: "flat", doc: current.doc };
        const chosen = fits(width - col, stack, flat) ? "flat" : "break";
        stack.push({ indent, mode: chosen, doc: current.doc });
        break;
      }
      case "line":
        if (mode === "flat" && !current.hard) {
          out.push(current.flat);
          col += current.flat.length;
        } else {
          out.push("\n" + " ".repeat(indent));
          col = indent;
        }
        break;
    }
  }
  return out.join("");
}
