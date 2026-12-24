/** Setu SIR - the textual form: a SIR module in, text out, and the text back in again.
 *
 * The syntax is the one the instruction pages use in their Example blocks (IR-001 to IR-084):
 * a block is a label line, then one instruction per line indented under it.
 *
 * ```
 * fn add(%a: int, %b: int) -> int {
 *   entry:
 *       add %0 = %a + %b : int
 *       return %0
 * }
 * ```
 *
 * A file that carries no `fn` header is a single anonymous function whose blocks are written
 * flush left, which is exactly how the pages write their examples:
 *
 * ```
 * entry:
 *     add %0 = %a + %b : int
 * ```
 *
 * ## What a line means
 *
 * An instruction line is `opcode [result =] operands [ : type ]`:
 *
 *   - the first word is the opcode, and it must be one of the 84 in `instructions.ts`; anything
 *     else is a `SirTextError` (unknown opcode) - the parser never invents an instruction;
 *   - `%0 = ` at the start of the rest is the destination register. A destination is a plain
 *     register (`%` and a name), so `%s.0 = %v` and `%m[%k] = %v` keep their first operand;
 *   - the type annotation is the text after the **last** ` : ` on the line, and it may contain
 *     spaces (`: dyn Trait`). Everything between the opcode and that annotation is the operand
 *     text, split on whitespace into `operands`. A line with no ` : ` has `type: null`;
 *   - the operand text is kept as the words it was written with, so `%a + %b`, `%m[%k] = %v`,
 *     `%e { E1 => bb1, _ => bb2 }` and `%a.fetch_add(%v)` all survive a round trip untouched.
 *
 * `branch %c ? bb1 : bb2` is the one page form that reads like a type annotation: its page
 * declares the result type `bb2`, and the last ` : ` rule gives `operands: ["%c", "?", "bb1"]`
 * and `type: "bb2"`, which prints back as the same line.
 *
 * ## Round trip
 *
 * `printModule(parseModule(text))` is `text` for every canonical text - every example on the 84
 * pages and every fixture in `tests/fixtures/sir` - and `parseModule(printModule(m))` is `m` for
 * every module. The printer is the single source of layout: two spaces for a block label inside
 * a `fn`, four more for its instructions, one instruction per line, a single space between
 * words, one trailing newline.
 *
 * ## What this module does not check
 *
 * It is a reader and a writer, not a verifier (PASS-018, `sir-verifier.md`): operand types, the
 * terminator rule, dominance and effect tags are checked there, from the table in
 * `instructions.ts`. Unknown opcodes, a malformed header, an instruction before any label and a
 * missing closing brace are the errors this module reports.
 *
 * Plan: IR-001..IR-084, PASS-017 (HIR to SIR), WP-023.
 */

import { isSirOpcode, type SirOpcode } from "./instructions.js";

/** A parameter of a SIR function: a register name and its type. */
export interface SirParam {
  /** The register, with its `%`: `%a`. */
  name: string;
  /** The type, as written: `int`. */
  type: string;
}

/** One SIR instruction, as a line of the textual form. */
export interface SirInstr {
  /** The opcode; always one of the 84 in `SIR_OPCODES`. */
  opcode: SirOpcode;
  /** The destination register (`%0`), or `null` when the instruction writes no result. */
  result: string | null;
  /** The operands, in the order written, split on whitespace. */
  operands: readonly string[];
  /** The type annotation after ` : `, or `null` when the line has none. */
  type: string | null;
}

/** A basic block: a label and the instructions it holds. */
export interface SirBlock {
  /** The label, without its `:`. */
  label: string;
  /** The instructions, in order. */
  instructions: readonly SirInstr[];
}

/** A SIR function: an optional header and its blocks. */
export interface SirFunction {
  /** The name from the `fn` header, or `null` for the anonymous block list of a page example. */
  name: string | null;
  /** The parameters; empty for an anonymous function. */
  params: readonly SirParam[];
  /** The declared result type, or `null` when the header declares none. */
  result: string | null;
  /** The blocks, in order. */
  blocks: readonly SirBlock[];
}

/** A SIR module: the functions a file holds. */
export interface SirModule {
  functions: readonly SirFunction[];
}

/** A failure to read the textual form, carrying a stable code, the cause and the fix.
 *
 * The codes are this module's own (`SIR-TEXT-*`); they are not from the plan's E-codes
 * catalogue, because the textual SIR form is an internal artefact, not Setu source. */
export class SirTextError extends Error {
  /** The stable code: `SIR-TEXT-UNKNOWN-OPCODE`, `SIR-TEXT-BAD-LINE`, ... */
  readonly code: string;
  /** The 1-based line in the text the error is about, or `null` when it is about the whole text. */
  readonly line: number | null;
  /** The fix: what to write instead. */
  readonly fix: string;

  constructor(code: string, message: string, fix: string, line: number | null) {
    super(line === null ? `${code}: ${message} (fix: ${fix})` : `${code}: line ${line}: ${message} (fix: ${fix})`);
    this.name = "SirTextError";
    this.code = code;
    this.line = line;
    this.fix = fix;
  }
}

/** The indent of one instruction under its block label, in the anonymous (page example) form. */
const INSTR_INDENT = "    ";
/** The indent of a block label inside a `fn` header. */
const FN_LABEL_INDENT = "  ";

const OPCODE_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const REGISTER_RE = /^%[A-Za-z0-9_]+$/;
const LABEL_RE = /^[A-Za-z_][A-Za-z0-9_.]*$/;
const RESULT_RE = /^(%[A-Za-z0-9_]+) = /;
const FN_HEADER_RE = /^fn\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)\s*(?:->\s*(.+?))?\s*\{\s*$/;

/** The canonical text of one instruction, without indentation or a newline. */
export function printInstr(instr: SirInstr): string {
  const head = instr.result === null ? instr.opcode : `${instr.opcode} ${instr.result} =`;
  const operands = instr.operands.length === 0 ? "" : ` ${instr.operands.join(" ")}`;
  const type = instr.type === null ? "" : ` : ${instr.type}`;
  return `${head}${operands}${type}`;
}

/** The canonical text of one block: the label line and one instruction per line. */
export function printBlock(block: SirBlock, labelIndent = ""): string {
  const indent = labelIndent + INSTR_INDENT;
  const lines = [`${labelIndent}${block.label}:`];
  for (const instr of block.instructions) lines.push(`${indent}${printInstr(instr)}`);
  return `${lines.join("\n")}\n`;
}

/** The canonical text of one function, header and body. */
export function printFunction(fn: SirFunction): string {
  if (fn.name === null) return fn.blocks.map((block) => printBlock(block)).join("");
  const params = fn.params.map((p) => `${p.name}: ${p.type}`).join(", ");
  const result = fn.result === null ? "" : ` -> ${fn.result}`;
  const body = fn.blocks.map((block) => printBlock(block, FN_LABEL_INDENT)).join("");
  return `fn ${fn.name}(${params})${result} {\n${body}}\n`;
}

/** The canonical text of a module: its functions, one after another. */
export function printModule(module: SirModule): string {
  return module.functions.map((fn) => printFunction(fn)).join("");
}

/** Parse one instruction line (already trimmed, opcode included).
 *
 * `line` is only used to build the error, and may be `null` when the caller has no line number.
 */
export function parseInstr(text: string, line: number | null = null): SirInstr {
  const trimmed = text.trim();
  if (trimmed.length === 0) {
    throw new SirTextError("SIR-TEXT-BAD-LINE", "an empty instruction line", "write an instruction", line);
  }
  const space = trimmed.search(/\s/);
  const opcode = space === -1 ? trimmed : trimmed.slice(0, space);
  let rest = space === -1 ? "" : trimmed.slice(space + 1).trim();

  if (!OPCODE_RE.test(opcode)) {
    throw new SirTextError(
      "SIR-TEXT-BAD-LINE",
      `\`${opcode}\` does not start an instruction`,
      "a line starts with an opcode, e.g. `add %0 = %a + %b : int`",
      line,
    );
  }
  if (!isSirOpcode(opcode)) {
    throw new SirTextError(
      "SIR-TEXT-UNKNOWN-OPCODE",
      `unknown SIR opcode \`${opcode}\``,
      "use one of the 84 opcodes in src/sir/instructions.ts",
      line,
    );
  }

  let type: string | null = null;
  const colon = rest.lastIndexOf(" : ");
  if (colon !== -1) {
    type = rest.slice(colon + 3).trim();
    rest = rest.slice(0, colon).trim();
    if (type.length === 0) {
      throw new SirTextError("SIR-TEXT-BAD-LINE", "the type after ` : ` is empty", "write a type, e.g. `: int`", line);
    }
  }

  let result: string | null = null;
  const m = RESULT_RE.exec(rest);
  if (m !== null && m[1] !== undefined) {
    result = m[1];
    rest = rest.slice(m[0].length).trim();
  }

  const operands = rest.length === 0 ? [] : rest.split(/\s+/);
  return { opcode, result, operands, type };
}

/** Split a module's text into lines, without the line endings. */
function splitLines(text: string): string[] {
  return text.split(/\r?\n/);
}

/** The label of a block-header line, or `null` when the line is not one. */
function labelOf(trimmed: string): string | null {
  if (!trimmed.endsWith(":")) return null;
  const label = trimmed.slice(0, -1);
  return LABEL_RE.test(label) ? label : null;
}

/** Parse a `fn` header line into its name, parameters and result type. */
function parseHeader(trimmed: string, line: number): SirFunction {
  const m = FN_HEADER_RE.exec(trimmed);
  if (m === null || m[1] === undefined || m[2] === undefined) {
    throw new SirTextError(
      "SIR-TEXT-BAD-HEADER",
      `\`${trimmed}\` is not a function header`,
      "write `fn name(%a: int) -> int {`",
      line,
    );
  }
  const name = m[1];
  const result = m[3] === undefined ? null : m[3].trim();
  const params: SirParam[] = [];
  const raw = m[2].trim();
  if (raw.length > 0) {
    for (const part of raw.split(",")) {
      const item = part.trim();
      const cut = item.indexOf(":");
      if (cut === -1) {
        throw new SirTextError(
          "SIR-TEXT-BAD-HEADER",
          `the parameter \`${item}\` has no type`,
          "write `%a: int`",
          line,
        );
      }
      const pname = item.slice(0, cut).trim();
      const ptype = item.slice(cut + 1).trim();
      if (!REGISTER_RE.test(pname) || ptype.length === 0) {
        throw new SirTextError(
          "SIR-TEXT-BAD-HEADER",
          `the parameter \`${item}\` is not \`%name: type\``,
          "write `%a: int`",
          line,
        );
      }
      params.push({ name: pname, type: ptype });
    }
  }
  return { name, params, result, blocks: [] };
}

/** Parse the blocks of a function body from `lines`, starting at `start`.
 *
 * Stops at `}` when `untilBrace` is true, or at a `fn` header / the end of the text when it is
 * false. Returns the blocks and the index of the line the parse stopped on.
 */
function parseBlocks(lines: readonly string[], start: number, untilBrace: boolean): { blocks: SirBlock[]; next: number } {
  const blocks: SirBlock[] = [];
  let current: { label: string; instructions: SirInstr[] } | null = null;
  let i = start;
  for (; i < lines.length; i += 1) {
    const raw = lines[i] ?? "";
    const trimmed = raw.trim();
    if (trimmed.length === 0) continue;
    if (trimmed === "}") {
      if (!untilBrace) {
        throw new SirTextError("SIR-TEXT-BAD-LINE", "`}` outside a function", "remove the brace", i + 1);
      }
      break;
    }
    if (!untilBrace && /^fn\s/.test(trimmed)) break;
    if (untilBrace && /^fn\s/.test(trimmed)) {
      throw new SirTextError("SIR-TEXT-BAD-LINE", "a function starts inside a function", "close the function with `}`", i + 1);
    }
    const label = labelOf(trimmed);
    if (label !== null) {
      current = { label, instructions: [] };
      blocks.push(current);
      continue;
    }
    if (current === null) {
      throw new SirTextError(
        "SIR-TEXT-BAD-LINE",
        `\`${trimmed}\` appears before the first block label`,
        "start the block with a label line, e.g. `entry:`",
        i + 1,
      );
    }
    current.instructions.push(parseInstr(trimmed, i + 1));
  }
  if (untilBrace && i >= lines.length) {
    throw new SirTextError("SIR-TEXT-UNCLOSED", "a function is never closed", "add the closing `}`", lines.length);
  }
  return { blocks, next: untilBrace ? i + 1 : i };
}

/** Parse the textual form of a module: zero or more functions, in order. */
export function parseModule(text: string): SirModule {
  const lines = splitLines(text);
  const functions: SirFunction[] = [];
  let i = 0;
  while (i < lines.length) {
    const trimmed = (lines[i] ?? "").trim();
    if (trimmed.length === 0) {
      i += 1;
      continue;
    }
    if (/^fn\s/.test(trimmed)) {
      const fn = parseHeader(trimmed, i + 1);
      const body = parseBlocks(lines, i + 1, true);
      functions.push({ ...fn, blocks: body.blocks });
      i = body.next;
      continue;
    }
    const body = parseBlocks(lines, i, false);
    functions.push({ name: null, params: [], result: null, blocks: body.blocks });
    i = body.next;
  }
  return { functions };
}

/** Parse the textual form of exactly one function: a `fn` header with its body, or a bare block
 *  list, as the instruction pages write their examples. */
export function parseFunction(text: string): SirFunction {
  const module = parseModule(text);
  const first = module.functions[0];
  if (first === undefined || module.functions.length !== 1) {
    throw new SirTextError(
      "SIR-TEXT-BAD-LINE",
      `expected one function, found ${module.functions.length}`,
      "pass the text of a single function",
      null,
    );
  }
  return first;
}

/** The blocks of a function by label, in order: the lookup a reader wants after a parse. */
export function blockByLabel(fn: SirFunction, label: string): SirBlock | undefined {
  return fn.blocks.find((block) => block.label === label);
}
