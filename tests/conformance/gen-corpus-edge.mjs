// WP-128 — generator of the edge-case conformance corpus.
//
// The corpus under `tests/fixtures/corpus/edge/` is generated, not hand-typed: this script holds
// every case as a row of the table below (an id, what the case is, its kind and its Setu source),
// compiles and runs each `run` case through the pipeline that exists today (`compileToJs`, then
// node on the emitted module), and writes the two files a WP-030 case is made of:
//
//     tests/fixtures/corpus/edge/<id>.setu            the source
//     tests/fixtures/corpus/edge/<id>.expected.json   the expectation, from the real run
//
// The 60 inputs are the ones the edge-case plan asks for: an empty file, whitespace only, comments
// only, deeply nested expressions, very long identifiers and lines, Unicode identifiers and
// strings, CRLF and CR line endings, tabs, numbers at the boundaries of the integer range, empty
// blocks and collections, single-element lists, nested match, shadowing, and the other shapes a
// source can take at the edge of what the lexer, the parser and the backend accept.
//
// A `run` case is written only when the compile is clean (no diagnostic of any severity), the
// emitted module exits 0, writes nothing to stderr and prints what the probe captured. A `trap`
// row is a `run` case that fails at run time instead: the module writes nothing to stdout, writes
// an error to stderr and exits non-zero, and the expectation records the exit code it observed
// with an empty `expectStdout` (audit finding B-06: integer division by zero is a runtime error,
// the contract the SIR `div` states and the wasm backend's `i64.div_s` traps on). A `reject`
// case is written only when the compile reports an error; its `expectDiagnostics` names the
// primary code — the first one the pipeline reports — and the whole cascade as it stood at
// generation time is recorded in the case's header comment, so a reader can see what the refusal
// drags with it without pinning the cascade.
//
// After writing, the whole directory is loaded and run through the conformance runner once more;
// a case that fails that check is removed, so the directory left behind is exactly the set that
// passes. Every candidate that is dropped is reported on stdout, with the reason.
//
// Usage (from the repository root, after `npm run build`):
//
//     node tests/conformance/gen-corpus-edge.mjs            write the corpus
//     node tests/conformance/gen-corpus-edge.mjs --dry-run  report what would be written
//
// The generated `.setu` and `.expected.json` files are the deliverable; this script is the way
// they were produced and the way they are regenerated when the language grows.

import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { CASE_SUFFIX, EXPECTATION_SUFFIX, loadCorpus } from "../../dist/src/conformance/corpus.js";
import { compileToJs, normalizeStdout, runCorpusDirectory } from "../../dist/src/conformance/runner.js";

/** The corpus directory this script writes. */
const HERE = dirname(fileURLToPath(import.meta.url));
const CORPUS = join(HERE, "..", "fixtures", "corpus", "edge");

/** How many cases the corpus holds: the WP-128 target. */
export const CASE_COUNT = 60;

/** A repetition helper, so a long line stays one line in the table. */
const rep = (count, text) => text.repeat(count);

/** A source built from lines. */
const lines = (...parts) => parts.join("\n") + "\n";

/**
 * One candidate case.
 *
 *   id       the case id; the file stem, and the name a failure is reported under
 *   about    one line on what the edge is
 *   kind     "run" or "reject"
 *   trap     true when a `run` case must fail at run time rather than print and exit 0
 *   source   the Setu source, written verbatim
 *   raw      true when the file must hold the source alone: a header comment would change the
 *            edge (an empty file is not empty once a comment is prepended to it)
 */
export const EDGE_CASES = [
  // ---- an empty file, whitespace only, comments only ---------------------------------------

  { id: "emp01-empty-file", about: "an empty file: no statement, no token, no diagnostic", kind: "run", raw: true, source: "" },
  { id: "emp02-whitespace-only", about: "a file of spaces and newlines only", kind: "run", raw: true, source: "   \n  \n" },
  { id: "emp03-newlines-only", about: "a file of three newlines only", kind: "run", raw: true, source: "\n\n\n" },
  { id: "emp04-comment-line-only", about: "a file that holds one line comment and nothing else", kind: "run", source: "// just a comment\n" },
  { id: "emp05-comment-block-only", about: "a file that holds one block comment and nothing else", kind: "run", source: "/* only a block comment */\n" },
  { id: "emp06-no-trailing-newline", about: "a statement at end of file with no trailing newline", kind: "run", source: "print(1)" },

  // ---- line endings ------------------------------------------------------------------------

  { id: "eol01-crlf-two-statements", about: "a two-statement file written with CRLF line endings", kind: "run", source: "let a = 1\r\nlet b = 2\r\nprint(a + b)\r\n" },
  { id: "eol02-crlf-function", about: "a function and its call written with CRLF line endings", kind: "run", source: "fn f(n: int) -> int {\r\n  return n * 2\r\n}\r\nprint(f(4))\r\n" },
  { id: "eol03-mixed-line-endings", about: "one file that mixes CRLF and LF line endings", kind: "run", source: "let a = 1\r\nlet b = 2\nprint(a + b)\r\n" },
  { id: "eol04-cr-only", about: "a file that uses carriage-return-only line endings", kind: "reject", source: "print(1)\rprint(2)\r" },

  // ---- tabs --------------------------------------------------------------------------------

  { id: "tab01-tab-in-string", about: "a literal tab inside a string", kind: "run", source: 'print("a\tb")\n' },
  { id: "tab02-tab-between-tokens", about: "a tab between an operand and the operator after it", kind: "run", source: "print(1\t+ 2)\n" },
  { id: "tab04-tab-blank-line", about: "a line that holds a tab and nothing else, between two statements", kind: "run", source: "print(1)\n\t\nprint(2)\n" },
  { id: "tab05-tab-indent-in-block", about: "a block body indented with a tab", kind: "run", source: "if true {\n\tprint(1)\n}\n" },
  { id: "tab06-tab-triple-indent", about: "a triple-quoted string whose common indent mixes a tab and spaces", kind: "reject", source: 'let s = """\n\ta\n  b\n"""\nprint(s)\n' },

  // ---- unicode -----------------------------------------------------------------------------

  { id: "uni01-unicode-string", about: "a string of Latin, Devanagari, CJK characters and an em dash", kind: "run", source: 'print("héllo wörld — नमस्ते 你好 🎉")\n' },
  { id: "uni02-emoji-string", about: "a string of astral-plane emoji", kind: "run", source: 'print("🎉🎊✨")\n' },
  { id: "uni03-unicode-escape-astral", about: "a braced Unicode escape above the basic multilingual plane", kind: "run", source: 'print("\\u{1F600}")\n' },
  { id: "uni04-unicode-escape-bmp", about: "a braced Unicode escape inside the basic multilingual plane", kind: "run", source: 'print("caf\\u00e9")\n' },
  { id: "uni05-unicode-comment", about: "a line comment written in Japanese and French", kind: "run", source: "// コメント — commentaire\nprint(1)\n" },
  { id: "uni06-bom-at-start", about: "a byte order mark at the very start of the file", kind: "run", raw: true, source: "\ufeffprint(1)\n" },
  { id: "uni07-unicode-identifier", about: "an identifier with an accented Latin letter in it", kind: "reject", source: "let café = 1\nprint(café)\n" },
  { id: "uni08-unicode-identifier-cjk", about: "an identifier written in CJK characters", kind: "reject", source: "let 名前 = 5\nprint(名前)\n" },
  { id: "uni09-bom-mid-file", about: "a byte order mark between two statements", kind: "reject", source: "let x = 1\n\ufeffprint(x)\n" },

  // ---- numbers at the boundaries -------------------------------------------------------------

  { id: "num01-zero", about: "the zero literal", kind: "run", source: "print(0)\n" },
  { id: "num02-i64-max", about: "the largest signed 64-bit integer literal, refused on JavaScript: it loses precision (E8902)", kind: "reject", source: "print(9223372036854775807)\n" },
  { id: "num03-i64-max-negated", about: "the largest signed 64-bit integer literal under a unary minus, refused on JavaScript (E8902)", kind: "reject", source: "print(-9223372036854775807)\n" },
  { id: "num04-float-max", about: "the largest finite float literal", kind: "run", source: "print(1.7976931348623157e308)\n" },
  { id: "num05-div-by-zero", about: "integer division by zero, which is a runtime error: the SIR div traps and the JavaScript and TypeScript shims throw where JavaScript's own / gives Infinity", kind: "run", trap: true, source: "print(1 / 0)\n" },
  { id: "num06-mod-by-zero", about: "the remainder of a division by zero, which is a runtime error too: the JavaScript and TypeScript shims throw where JavaScript's own % gives NaN", kind: "run", trap: true, source: "print(1 % 0)\n" },
  { id: "num07-i64-overflow", about: "an integer literal one past the largest signed 64-bit integer", kind: "reject", source: "print(9223372036854775808)\n" },
  { id: "num08-i64-min-negated", about: "the negated literal of the smallest signed 64-bit integer", kind: "reject", source: "print(-9223372036854775808)\n" },
  { id: "num09-hex-overflow", about: "a hexadecimal literal one past the largest signed 64-bit integer", kind: "reject", source: "print(0x8000_0000_0000_0000)\n" },

  // ---- nesting -------------------------------------------------------------------------------

  { id: "nst01-deep-parens-50", about: "fifty nested parentheses around one literal", kind: "run", source: `print(${rep(50, "(")}1${rep(50, ")")})\n` },
  { id: "nst02-deep-parens-200", about: "two hundred nested parentheses around one literal", kind: "run", source: `print(${rep(200, "(")}1${rep(200, ")")})\n` },
  { id: "nst03-unary-chain", about: "ten unary minuses in a row", kind: "run", source: `print(${rep(10, "- ")}1)\n` },
  { id: "nst04-call-nesting", about: "a call six levels deep in its own result", kind: "run", source: "fn f(n: int) -> int {\n  return n + 1\n}\nprint(f(f(f(f(f(f(1)))))))\n" },
  { id: "nst05-deep-blocks-20", about: "twenty nested blocks inside a function", kind: "run", source: `fn f() -> int {\n${rep(20, "{\n")}${rep(20, "}\n")}  return 1\n}\nprint(f())\n` },
  { id: "nst06-unclosed-paren", about: "a call whose closing parenthesis is missing", kind: "reject", source: "print((1 + 2)\n" },

  // ---- long identifiers and long lines --------------------------------------------------------

  { id: "lng01-long-identifier", about: "a 300-character identifier bound and then read", kind: "run", source: `let ${rep(300, "a")} = 1\nprint(${rep(300, "a")})\n` },
  { id: "lng02-long-string", about: "a string literal of a thousand characters", kind: "run", source: `print("${rep(1000, "y")}")\n` },
  { id: "lng03-long-add-chain", about: "one line that adds a hundred integers", kind: "run", source: `print(${Array.from({ length: 100 }, (_, i) => String(i + 1)).join(" + ")})\n` },
  { id: "lng04-many-bindings", about: "sixty bindings in one block", kind: "run", source: `${Array.from({ length: 60 }, (_, i) => `let v${i} = ${i}`).join("\n")}\nprint(v59)\n` },

  // ---- empty blocks and collections -----------------------------------------------------------

  { id: "col01-empty-if-block", about: "an if whose block is empty", kind: "run", source: "if true {\n}\nprint(1)\n" },
  { id: "col02-empty-while-body", about: "a while whose body is empty and whose condition is false", kind: "run", source: "let mut n = 0\nwhile n < 0 {\n}\nprint(n)\n" },
  { id: "col03-empty-struct", about: "a struct declaration with no field", kind: "run", source: "struct S {\n}\nprint(1)\n" },
  { id: "col04-empty-list", about: "the empty list literal", kind: "run", source: "let l = []\nprint(1)\n", expectStdout: "1\n" },
  { id: "col05-single-element-list", about: "a one-element list literal", kind: "run", source: "let l = [1]\nprint(1)\n", expectStdout: "1\n" },
  { id: "col06-empty-parens", about: "an empty pair of parentheses as an expression", kind: "reject", source: "print(())\n" },

  // ---- shadowing ------------------------------------------------------------------------------

  { id: "shd01-top-level", about: "the same name bound twice in the top-level block", kind: "reject", source: "let x = 1\nlet x = 2\nprint(x)\n" },
  { id: "shd02-block-scope", about: "an inner block that rebinds a name the outer block holds", kind: "run", source: "let x = 1\nif true {\n  let x = 2\n  print(x)\n}\nprint(x)\n" },
  { id: "shd03-const-then-let", about: "a const followed by a let of the same name", kind: "reject", source: "const C = 1\nlet C = 2\nprint(C)\n" },

  // ---- match -----------------------------------------------------------------------------------

  { id: "mch01-match-statement", about: "a match used as a statement", kind: "run", source: "fn f(n: int) -> int {\n  match n {\n    1 => 10\n    _ => 20\n  }\n}\nprint(f(1))\n", expectStdout: "10\n" },
  { id: "mch02-nested-match", about: "a match nested inside the arm of another match", kind: "run", source: "fn f(n: int) -> int {\n  match n {\n    1 => match n {\n      _ => 10\n    }\n    _ => 20\n  }\n}\nprint(f(1))\n", expectStdout: "10\n" },
  { id: "mch03-match-inline-nested", about: "a match nested inline in an arm, arms separated by a semicolon", kind: "run", source: "fn f() -> int {\n  match 1 { _ => match 2 { _ => 3 } }\n}\nprint(f())\n", expectStdout: "3\n" },
  { id: "mch04-empty-match", about: "a match with no arm at all", kind: "reject", source: "fn f(n: int) -> int {\n  match n {\n  }\n}\nprint(f(1))\n" },
  { id: "mch05-arm-without-arrow", about: "a match arm with a pattern and a body but no =>", kind: "reject", source: "fn f(n: int) -> int {\n  match n {\n    _ 2\n  }\n}\nprint(f(1))\n" },

  // ---- misc: statements at the edge of the grammar ----------------------------------------------

  { id: "msc01-semicolon-terminator", about: "a statement closed by a semicolon", kind: "run", source: "print(1);\n" },
  { id: "msc02-trailing-comma-call", about: "a call whose argument list ends in a trailing comma", kind: "run", source: "fn f(a: int, b: int) -> int {\n  return a + b\n}\nprint(f(1, 2,))\n" },
  { id: "msc04-nested-block-comment", about: "a block comment opened inside another block comment", kind: "reject", source: "/* a /* b */ c */\nprint(1)\n" },
];

// ---- generation -------------------------------------------------------------------------------

/** Compile one `run` source and run it under node. Returns what the case would expect.
 *
 * A `trap` row is the other kind of `run`: the module is expected to fail. It must write nothing
 * to stdout, write an error to stderr and exit non-zero, and the exit code it observed is what
 * the expectation records. */
function probeRun(source, trap = false) {
  const compiled = compileToJs(source);
  if (!compiled.ok) {
    return { ok: false, why: `the compile reported ${compiled.diagnosticCodes.join(", ")}` };
  }
  const dir = mkdtempSync(join(tmpdir(), "setu-edge-probe-"));
  try {
    const file = join(dir, "case.mjs");
    writeFileSync(file, compiled.code, "utf8");
    const run = spawnSync(process.execPath, [file], {
      encoding: "utf8",
      timeout: 5000,
      maxBuffer: 8 * 1024 * 1024,
    });
    if (run.error !== undefined) return { ok: false, why: `node could not run it: ${run.error.message}` };
    if (trap) {
      if (run.status === 0 || run.status === null) return { ok: false, why: "it did not trap" };
      if (normalizeStdout(run.stdout ?? "") !== "") return { ok: false, why: "a trap wrote to stdout" };
      if ((run.stderr ?? "") === "") return { ok: false, why: "a trap wrote nothing to stderr" };
      return { ok: true, stdout: "", exitCode: run.status };
    }
    if (run.status !== 0) return { ok: false, why: `exit code ${String(run.status)}` };
    if (run.stderr !== "") return { ok: false, why: "it wrote to stderr" };
    return { ok: true, stdout: normalizeStdout(run.stdout ?? ""), exitCode: 0 };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Compile one `reject` source. Returns the primary code and the cascade the compile reports. */
function probeReject(source) {
  const compiled = compileToJs(source);
  if (compiled.ok) return { ok: false, why: "it compiled clean" };
  const codes = [...new Set(compiled.diagnosticCodes)];
  const primary = codes[0];
  if (primary === undefined) return { ok: false, why: "the compile failed with no diagnostic code" };
  return { ok: true, primary, cascade: codes };
}

/** The header comment of a case, or the empty string for a raw case. */
function headerOf(entry, expect) {
  if (entry.raw === true) return "";
  if (entry.kind === "run") {
    if (entry.trap === true) {
      return (
        `// ${entry.id} — ${entry.about}.\n` +
        `// kind: run — the case compiles clean, traps at run time: it writes nothing to stdout,\n` +
        `// writes an error to stderr and exits ${String(expect.exitCode)}.\n`
      );
    }
    return `// ${entry.id} — ${entry.about}.\n// kind: run — the case compiles clean, prints what it prints and exits 0.\n`;
  }
  const cascade = expect.cascade.join(", ");
  return (
    `// ${entry.id} — ${entry.about}.\n` +
    `// kind: reject — the compile reports ${expect.primary} and no module is run.\n` +
    `// cascade: ${cascade}.\n`
  );
}

/** The source file's text: the header (unless the case is raw) and then the source verbatim. */
function sourceOf(entry, expect) {
  return headerOf(entry, expect) + entry.source;
}

/** The expectation file's text. */
function expectationOf(id, kind, expect) {
  const data =
    kind === "run"
      ? { id, kind, targets: ["js"], expectStdout: expect.stdout, expectExitCode: expect.exitCode, expectDiagnostics: [] }
      : { id, kind, targets: ["js"], expectDiagnostics: [expect.primary] };
  return JSON.stringify(data, null, 2) + "\n";
}

/** Remove every `.setu` and `.expected.json` in the corpus directory. */
function clearCorpus(directory) {
  let names = [];
  try {
    names = readdirSync(directory);
  } catch {
    return;
  }
  for (const name of names) {
    if (name.endsWith(CASE_SUFFIX) || name.endsWith(EXPECTATION_SUFFIX)) {
      rmSync(join(directory, name), { force: true });
    }
  }
}

/** Write the corpus. Returns the number of cases written. */
export function generate(dryRun = false) {
  const dropped = [];
  const written = [];

  if (!dryRun) {
    mkdirSync(CORPUS, { recursive: true });
    clearCorpus(CORPUS);
  }

  for (const entry of EDGE_CASES) {
    const expect = entry.kind === "run" ? probeRun(entry.source, entry.trap === true) : probeReject(entry.source);
    if (!expect.ok) {
      dropped.push(`${entry.id}: ${expect.why}`);
      continue;
    }
    written.push(entry.id);
    if (dryRun) {
      console.log(`would write ${entry.id} (${entry.kind})`);
      continue;
    }
    writeFileSync(join(CORPUS, `${entry.id}${CASE_SUFFIX}`), sourceOf(entry, expect), "utf8");
    writeFileSync(
      join(CORPUS, `${entry.id}${EXPECTATION_SUFFIX}`),
      expectationOf(entry.id, entry.kind, expect),
      "utf8",
    );
  }

  for (const line of dropped) console.log(`dropped ${line}`);
  console.log(`candidates: ${String(EDGE_CASES.length)}, written: ${String(written.length)}`);

  if (dryRun) return written.length;

  // The directory as written, loaded and run through the conformance runner once more. A case
  // that fails here is removed: what is left is exactly the set that passes.
  const report = runCorpusDirectory(CORPUS);
  for (const result of report.results) {
    if (result.status === "pass") continue;
    console.log(`removing ${result.id}: ${result.failures.join("; ")}`);
    rmSync(join(CORPUS, `${result.id}${CASE_SUFFIX}`), { force: true });
    rmSync(join(CORPUS, `${result.id}${EXPECTATION_SUFFIX}`), { force: true });
  }
  const loaded = loadCorpus(CORPUS);
  for (const issue of loaded.issues) console.log(`corpus issue: ${issue.file}: ${issue.message}`);

  const final = runCorpusDirectory(CORPUS);
  console.log(`after verification: ${String(final.passed)} passed, ${String(final.failed)} failed`);
  return final.passed;
}

// Run only when this file is the entry point: an importing test gets the table and nothing else.
if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) {
  generate(process.argv.includes("--dry-run"));
}
