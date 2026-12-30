#!/usr/bin/env node
/** Generate docs/backends/feature-matrix.md — the backend × feature matrix of WP-142.
 *
 * What the page claims and where the claim comes from. Every cell is derived from the compiler
 * itself, never from a hand-written table:
 *
 *   - the *feature* side is a small Setu probe module per feature (literal values, a function, a
 *     closure, if/else, loops, a struct, an enum, a `match`, Option/Result, a generic function, an
 *     effect clause, an `async fn`), held in this file (`FEATURES`);
 *   - the *backend* side is the emitter the build produces (`dist/src/backend/<id>/emit.js`) and
 *     the diagnostic records it exports (`<ID>_BACKEND_DIAGNOSTIC_RECORDS`);
 *   - a cell is one probe: the probe module goes through the shared front end
 *     (`runFrontEnd` in `src/build/pipeline.ts`) and then through the backend's emitter, and the
 *     cell reports what came back — a diagnostic code, or the fact that the construct was emitted.
 *
 * A probe that cannot settle the question is reported as "not known from code" rather than
 * guessed: the front end blocked the probe, the emitter threw, or the emitter reported nothing and
 * the construct's marker is absent from the emitted text (a silent drop). The page has a "Gaps"
 * section that lists those cells; it is empty while every probe settles.
 *
 * The page is generated, so run `npm run build` first (the generator reads `dist/`), then:
 *
 *   node tools/gen-backend-matrix.mjs            # write docs/backends/feature-matrix.md
 *   node tools/gen-backend-matrix.mjs --check    # exit 1 if the page is out of date
 *
 * Plan: WP-142 (Doc depth: backend feature matrix generator), docs/setu-plan/04-backends/INDEX.md.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "docs", "backends", "feature-matrix.md");
const DIST = join(ROOT, "dist");

/** The text of a cell whose probe could not settle the question. Never a guess. */
const UNKNOWN = "not known from code";

/** The banners that open the module's own text, for the backends that use the common ones. */
const DEFAULT_BODY_START = ["---- declarations ----", "---- module initialiser ----"];

/** The seventeen backends this page covers, in the order the columns appear.
 *
 * `module` is the compiled emitter under `dist/src/`, `emit` the exported emitter function and
 * `records` the exported diagnostic record table. `options` are the emitter options a probe runs
 * with (the backend's defaults — the matrix describes what a plain `emitXModule(hir)` does);
 * `variants` are the non-default option settings worth a row in the "option modes" table.
 *
 * `bodyStart`, when present, replaces `DEFAULT_BODY_START`: the line banners that mark where a
 * backend's emitted text stops being the runtime shim and starts being the module itself. Most
 * backends mark that with a `---- declarations ----` or `---- module initialiser ----` banner;
 * the four that do not (`cpp`, `wasm`, `sql`, `zig`) name the boundary their own way. */
const BACKENDS = [
  {
    id: "js",
    name: "JavaScript (ES2022)",
    source: "src/backend/js/emit.ts",
    module: ["backend", "js", "emit.js"],
    emit: "emitJsModule",
    records: "JS_BACKEND_DIAGNOSTIC_RECORDS",
    options: {},
    variants: [],
  },
  {
    id: "py",
    name: "Python 3.12",
    source: "src/backend/py/emit.ts",
    module: ["backend", "py", "emit.js"],
    emit: "emitPyModule",
    records: "PY_BACKEND_DIAGNOSTIC_RECORDS",
    options: {},
    variants: [],
  },
  {
    id: "ts",
    name: "TypeScript",
    source: "src/backend/ts/emit.ts",
    module: ["backend", "ts", "emit.js"],
    emit: "emitTsModule",
    records: "TS_BACKEND_DIAGNOSTIC_RECORDS",
    options: {},
    variants: [],
  },
  {
    id: "java",
    name: "Java 21",
    source: "src/backend/java/emit.ts",
    module: ["backend", "java", "emit.js"],
    emit: "emitJavaModule",
    records: "JAVA_BACKEND_DIAGNOSTIC_RECORDS",
    options: {},
    variants: [
      { option: "types", value: '"native"', options: { types: "native" } },
      { option: "threads", value: '"erased"', options: { threads: "erased" } },
    ],
  },
  {
    id: "go",
    name: "Go 1.22",
    source: "src/backend/go/emit.ts",
    module: ["backend", "go", "emit.js"],
    emit: "emitGoModule",
    records: "GO_BACKEND_DIAGNOSTIC_RECORDS",
    options: {},
    variants: [
      { option: "errors", value: '"go"', options: { errors: "go" } },
      { option: "goroutines", value: '"go"', options: { goroutines: "go" } },
    ],
  },
  {
    id: "rust",
    name: "Rust 1.80",
    source: "src/backend/rust/emit.ts",
    module: ["backend", "rust", "emit.js"],
    emit: "emitRustModule",
    records: "RUST_BACKEND_DIAGNOSTIC_RECORDS",
    options: {},
    variants: [],
  },
  {
    id: "cs",
    name: "C# 12 (.NET 8)",
    source: "src/backend/cs/emit.ts",
    module: ["backend", "cs", "emit.js"],
    emit: "emitCsModule",
    records: "CS_BACKEND_DIAGNOSTIC_RECORDS",
    // The C# emitter imports its record table without re-exporting it, so the table is read
    // from the backend's own `diagnostics.ts` module.
    recordsModule: ["backend", "cs", "diagnostics.js"],
    options: {},
    variants: [
      { option: "types", value: '"erased"', options: { types: "erased" } },
    ],
  },
  {
    id: "cpp",
    name: "C++20",
    source: "src/backend/cpp/emit.ts",
    module: ["backend", "cpp", "emit.js"],
    emit: "emitCppModule",
    records: "CPP_BACKEND_DIAGNOSTIC_RECORDS",
    options: {},
    variants: [],
    bodyStart: ["end of the Setu runtime shim"],
  },
  {
    id: "swift",
    name: "Swift 5.10",
    source: "src/backend/swift/emit.ts",
    module: ["backend", "swift", "emit.js"],
    emit: "emitSwiftModule",
    records: "SWIFT_BACKEND_DIAGNOSTIC_RECORDS",
    options: {},
    variants: [],
  },
  {
    id: "kotlin",
    name: "Kotlin 1.9",
    source: "src/backend/kotlin/emit.ts",
    module: ["backend", "kotlin", "emit.js"],
    emit: "emitKotlinModule",
    records: "KOTLIN_BACKEND_DIAGNOSTIC_RECORDS",
    options: {},
    variants: [
      { option: "coroutines", value: '"erased"', options: { coroutines: "erased" } },
    ],
  },
  {
    id: "wasm",
    name: "WebAssembly Text (.wat)",
    source: "src/backend/wasm/emit.ts",
    module: ["backend", "wasm", "emit.js"],
    emit: "emitWasmModule",
    records: "WASM_BACKEND_DIAGNOSTIC_RECORDS",
    options: {},
    variants: [],
    bodyStart: [";; Setu functions", ";; declarations that emit no code"],
  },
  {
    id: "sql",
    name: "SQL (PostgreSQL 16 / SQLite 3.45)",
    source: "src/backend/sql/emit.ts",
    module: ["backend", "sql", "emit.js"],
    emit: "emitSqlModule",
    records: "SQL_BACKEND_DIAGNOSTIC_RECORDS",
    options: {},
    variants: [],
    bodyStart: ["-- ---- query module ----", "-- ---- schema module ----", "-- ---- not emitted ----"],
  },
  {
    id: "php",
    name: "PHP 8.3",
    source: "src/backend/php/emit.ts",
    module: ["backend", "php", "emit.js"],
    emit: "emitPhpModule",
    records: "PHP_BACKEND_DIAGNOSTIC_RECORDS",
    options: {},
    variants: [],
  },
  {
    id: "ruby",
    name: "Ruby 3.3",
    source: "src/backend/ruby/emit.ts",
    module: ["backend", "ruby", "emit.js"],
    emit: "emitRubyModule",
    records: "RUBY_BACKEND_DIAGNOSTIC_RECORDS",
    options: {},
    variants: [],
  },
  {
    id: "lua",
    name: "Lua 5.4",
    source: "src/backend/lua/emit.ts",
    module: ["backend", "lua", "emit.js"],
    emit: "emitLuaModule",
    records: "LUA_BACKEND_DIAGNOSTIC_RECORDS",
    options: {},
    variants: [],
  },
  {
    id: "dart",
    name: "Dart 3",
    source: "src/backend/dart/emit.ts",
    module: ["backend", "dart", "emit.js"],
    emit: "emitDartModule",
    records: "DART_BACKEND_DIAGNOSTIC_RECORDS",
    options: {},
    variants: [],
  },
  {
    id: "zig",
    name: "Zig 0.13",
    source: "src/backend/zig/emit.ts",
    module: ["backend", "zig", "emit.js"],
    emit: "emitZigModule",
    records: "ZIG_BACKEND_DIAGNOSTIC_RECORDS",
    options: {},
    variants: [],
    bodyStart: [
      "---- declarations ----",
      "---- lifted closures ----",
      "---- module constants ----",
      "pub fn main()",
    ],
  },
];

/** The features the matrix has a column for, in the order the rows appear.
 *
 * Each entry carries the probe module (`source`), the marker that must appear in the emitted
 * module body for the construct to count as emitted (`marker`), and optionally `assess`, which
 * reads the emitted body to say *how* the construct was emitted (a generic function whose type
 * parameter is erased is not the same cell as one that keeps it). `assess` only ever looks at the
 * emitted text; when it has nothing to add the cell is the plain word `emits`.
 *
 * A marker names every spelling the backends give the construct, so a backend that emits it in
 * its own form is not reported as a silent drop: the `match` marker accepts the `when` of Kotlin,
 * the `case` of Ruby and the `SetuMatch` / `setuMatch` bindings the Zig and Lua emitters write. */
const FEATURES = [
  {
    id: "literals",
    name: "Literals",
    note: "int, float, string, bool and char values",
    source: `let a = 1
let b = 1.5
let c = "text"
let d = true
let e = 'x'
print(a)
print(b)
print(c)
print(d)
print(e)
`,
    marker: /1\.5/,
  },
  {
    id: "functions",
    name: "Functions",
    note: "a free `fn` with parameters and a return type",
    source: `fn add(a: int, b: int) -> int {
  return a + b
}
print(add(1, 2))
`,
    marker: /\badd\b/,
  },
  {
    id: "closures",
    name: "Closures",
    note: "a `fn` expression bound to a local",
    source: `let inc = fn(x: int) { x + 1 }
print(inc(1))
`,
    marker: /\binc\b/,
  },
  {
    id: "ifelse",
    name: "if / else",
    note: "`if` / `else if` / `else` as a statement",
    source: `fn f(n: int) -> int {
  if n > 0 {
    return 1
  } else if n == 0 {
    return 0
  } else {
    return -1
  }
}
print(f(1))
`,
    marker: /\belse\b/,
  },
  {
    id: "loops",
    name: "Loops",
    note: "`while` and `for … in`",
    source: `fn total(n: int) -> int {
  let mut i = 0
  let mut sum = 0
  while i < n {
    sum += i
    i += 1
  }
  for ch in "ab" {
    sum += 1
  }
  return sum
}
print(total(3))
`,
    marker: /\b(while|for)\b/,
  },
  {
    id: "structs",
    name: "Structs",
    note: "a `struct` declaration, a constructor call and a field read",
    source: `struct Point {
  x: int
  y: int
}
let p = Point(1, 2)
print(p.x)
`,
    marker: /\bPoint\b/,
  },
  {
    id: "enums",
    name: "Enums",
    note: "an `enum` declaration and a variant",
    source: `enum Colour {
  Red,
  Blue
}
print(Colour.Red)
`,
    marker: /\bColour\b/,
  },
  {
    id: "match",
    name: "match",
    note: "a `match` expression with a literal pattern and a wildcard",
    source: `fn pick(n: int) -> int {
  let picked = match n {
    0 => 1
    _ => 2
  }
  return picked
}
print(pick(0))
`,
    marker: /\b(switch|match|when|case)\b|SetuMatch|setuMatch/,
  },
  {
    id: "optionResult",
    name: "Option / Result",
    note: "`Some` / `None`, `Ok` / `Err` and the accessor methods",
    source: `fn safe(a: int) -> Result[int, string] {
  if a == 0 {
    return Err("zero")
  }
  return Ok(a)
}
let m = Some(7)
print(safe(1).unwrapOr(0))
print(m.isSome())
`,
    marker: /unwrap_?or|value_or/i,
  },
  {
    id: "generics",
    name: "Generics",
    note: "a generic function `fn wrap[T](v: T) -> T`",
    source: `fn wrap[T](v: T) -> T {
  return v
}
print(wrap(1))
`,
    marker: /\bwrap\b/,
    assess: (body) =>
      /<T>/.test(body) ? "emits, type parameter kept" : "emits, type parameter erased",
  },
  {
    id: "effects",
    name: "Effects",
    note: "a function with an `effect[io]` clause",
    source: `fn greet(name: string) -> unit effect[io] {
  print(name)
}
print(1)
`,
    marker: /\bgreet\b/,
    assess: (body) => (/effect\[/.test(body) ? "emits, clause kept" : "emits, clause dropped"),
  },
  {
    id: "async",
    name: "async",
    note: "an `async fn`",
    source: `async fn total(n: int) -> int {
  return n
}
print(1)
`,
    marker: /\btotal\b/,
    assess: (body) => {
      if (/\basync\b/.test(body)) return "emits, async function";
      if (/\bsuspend fun\b/.test(body)) return "emits, suspend function";
      if (/SetuRuntime\.spawn/.test(body)) return "emits, virtual thread (SetuRuntime.spawn)";
      if (/\bgo func\b/.test(body)) return "emits, goroutine (go func)";
      return "emits, async form dropped";
    },
  },
];

// ---- loading the compiler ----------------------------------------------------------------

/** Import a compiled module under `dist/src/`, or stop with the build hint. */
async function load(relative) {
  const file = join(DIST, "src", ...relative);
  if (!existsSync(file)) {
    console.error(`missing ${file} — run \`npm run build\` before generating the matrix`);
    process.exit(2);
  }
  return import(pathToFileURL(file).href);
}

/** The compiled backends: their emitter, their diagnostic records and their source path. */
async function loadBackends() {
  const out = [];
  for (const backend of BACKENDS) {
    const mod = await load(backend.module);
    const emit = mod[backend.emit];
    const recordsMod = backend.recordsModule ? await load(backend.recordsModule) : mod;
    const records = recordsMod[backend.records];
    if (typeof emit !== "function") {
      console.error(`${backend.module.join("/")} exports no ${backend.emit}`);
      process.exit(2);
    }
    if (records === undefined || records === null) {
      const where = (backend.recordsModule ?? backend.module).join("/");
      console.error(`${where} exports no ${backend.records}`);
      process.exit(2);
    }
    out.push({ ...backend, emitFn: emit, recordTable: records });
  }
  return out;
}

// ---- probing -----------------------------------------------------------------------------

/** The emitted module body: everything from the backend's own first section banner, which is
 * `---- declarations ----` when the module has declarations and `---- module initialiser ----`
 * when it has none, or whatever `bodyStart` names for the backends that mark the boundary
 * differently (`cpp`, `wasm`, `sql`, `zig`).
 *
 * Every emitter writes a runtime shim first and the module's own text after that banner, and the
 * shim mentions names (unwrapOr, spawn, …) that a marker would otherwise find. A module with no
 * banner is `null`: the probe then cannot tell the module's own text from the shim. */
function moduleBody(code, backend) {
  const banners = backend.bodyStart ?? DEFAULT_BODY_START;
  const lines = code.split("\n");
  const index = lines.findIndex((line) => banners.some((banner) => line.includes(banner)));
  if (index === -1) return null;
  return lines.slice(index).join("\n");
}

/** One probe: the feature's module through the front end, then through one backend's emitter.
 *
 * The front-end result is the same for every backend, so it is passed in. The verdict is
 * `{ kind: "diagnostic", codes }`, `{ kind: "emits", cell }` or `{ kind: "unknown", reason }`. */
function probe(frontEnd, feature, backend, options) {
  if (frontEnd.blocked) {
    const codes = [...new Set(frontEnd.emissionDiagnostics.map((d) => d.code))].sort();
    return { kind: "unknown", reason: `the front end blocked the probe (${codes.join(", ")})` };
  }
  let result;
  try {
    result = backend.emitFn(frontEnd.hir, options);
  } catch (error) {
    return {
      kind: "unknown",
      reason: `the ${backend.id} emitter threw: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
  const codes = [...new Set(result.diagnostics.map((d) => d.code))].sort();
  if (codes.length > 0) return { kind: "diagnostic", codes };
  const body = moduleBody(result.code, backend);
  if (body === null) {
    return { kind: "unknown", reason: "the emitted module has no section banner to read" };
  }
  if (!feature.marker.test(body)) {
    return {
      kind: "unknown",
      reason: "no diagnostic was reported and the construct is absent from the emitted text",
    };
  }
  return { kind: "emits", cell: feature.assess ? feature.assess(body) : "emits" };
}

/** The cell text for one verdict. */
function cellText(verdict) {
  if (verdict.kind === "diagnostic") return verdict.codes.join(", ");
  if (verdict.kind === "emits") return verdict.cell;
  return UNKNOWN;
}

/** Run every probe once.
 *
 * `cells[featureId][backendId]` is a verdict, `gaps` lists the inconclusive ones, and `modes`
 * lists every option mode that changes a cell against the default. The front end runs once per
 * feature and is shared by all seventeen backends and by the option variants: it is the same probe
 * module, and only the emitter differs. */
function runProbes(backends, runFrontEnd) {
  const cells = {};
  const gaps = [];
  const modes = [];
  for (const feature of FEATURES) {
    const frontEnd = runFrontEnd(feature.source);
    cells[feature.id] = {};
    for (const backend of backends) {
      const verdict = probe(frontEnd, feature, backend, backend.options);
      cells[feature.id][backend.id] = verdict;
      if (verdict.kind === "unknown") {
        gaps.push({ feature, backend, reason: verdict.reason });
      }
    }
    for (const backend of backends) {
      for (const variant of backend.variants) {
        const options = { ...backend.options, ...variant.options };
        const verdict = probe(frontEnd, feature, backend, options);
        const base = cellText(cells[feature.id][backend.id]);
        if (cellText(verdict) !== base) {
          modes.push({
            backend: backend.id,
            option: variant.option,
            value: variant.value,
            feature: feature.name,
            from: base,
            to: cellText(verdict),
          });
        }
      }
    }
  }
  return { cells, gaps, modes };
}

// ---- rendering ---------------------------------------------------------------------------

/** A table cell: the pipe is the column separator, so a cell that holds one is escaped. */
function cell(text) {
  return text.replace(/\|/g, "\\|").replace(/\n/g, " ");
}

/** The markdown page. Every list is sorted or fixed-order, so the text is deterministic. */
function render({ backends, cells, gaps, modes, targets, capabilities }) {
  const out = [];

  out.push("# Backend feature matrix");
  out.push("");
  // The owner line (WP-144, "Doc depth: owner links on every page"). The page is generated, so
  // its owner comes from here: the work package that produced it, as a link to its plan page,
  // which is the convention `docs/guides/README.md` states and `tests/docs/owner-links.test.ts`
  // holds. Edit this line, never the page.
  out.push("**Owner:** [WP-142](../setu-plan/07-engineering/workpackages/WP-142.md)");
  out.push("");
  out.push(
    "> Generated by `tools/gen-backend-matrix.mjs` (WP-142). Do not edit this page by hand: " +
      "change the generator, then run `npm run build && node tools/gen-backend-matrix.mjs`.",
  );
  out.push("");
  out.push(
    `What each backend emits today, feature by feature, against what it reports as a diagnostic. ` +
      `The matrix has one column per backend this compiler has an emitter for — the ` +
      `${countWord(backends.length)} backends ${backends.map((b) => b.id).join(", ")} — and one ` +
      "row per feature. " +
      "Every cell is derived from the compiler: the probe module of the feature is run through " +
      "the shared front end and then through the backend's own emitter, and the cell is what " +
      "came back. Nothing here is written by hand, and a cell the probe cannot settle says " +
      "`" +
      UNKNOWN +
      "` rather than guessing.",
  );
  out.push("");
  out.push("## What a cell means");
  out.push("");
  out.push("| Cell | Meaning |");
  out.push("|---|---|");
  out.push(
    "| `emits` | The probe module compiled and the backend emitted the construct with no " +
      "diagnostic of its own. |",
  );
  out.push(
    "| `E89xx` (one or more codes) | The backend reported that diagnostic code for the " +
      "construct, in ascending code order. The codes are the backend's own family; the " +
      '"Diagnostic codes per backend" table below gives each code its title. |',
  );
  out.push(
    "| `emits, …` | The construct was emitted, and the words after the comma say how, read " +
      "from the emitted text: a generic function whose type parameter is kept or erased, an " +
      "effect clause kept or dropped, an `async fn` as a native async function, a Kotlin " +
      "`suspend fun`, a virtual thread or a goroutine. |",
  );
  out.push(
    "| `" +
      UNKNOWN +
      "` | The probe was inconclusive: the front end blocked the probe, the emitter threw, or " +
      "the emitter reported nothing while the construct is absent from the emitted text. The " +
      '"Gaps" section lists every such cell and why. |',
  );
  out.push("");
  out.push(
    "The probes run the emitters with their default options, which is what " +
      "`emit<Name>Module(hir)` does. The option modes that change a cell are in " +
      '"Option modes that change the matrix".',
  );
  out.push("");
  out.push("## Matrix");
  out.push("");
  out.push(`| Feature | ${backends.map((b) => b.id).join(" | ")} |`);
  out.push(`|---|${backends.map(() => "---").join("|")}|`);
  for (const feature of FEATURES) {
    const row = backends.map((b) => cell(cellText(cells[feature.id][b.id])));
    out.push(`| ${cell(feature.name)} | ${row.join(" | ")} |`);
  }
  out.push("");
  out.push("## Support level per target");
  out.push("");
  out.push(
    "From `src/build/capabilities.ts` — the same record `setuc targets` prints: the conformance " +
      "level, the toolchain that runs the emitted code and the known limit.",
  );
  out.push("");
  out.push("| Target | Level | Toolchain | Limit |");
  out.push("|---|---|---|---|");
  for (const cap of capabilities) {
    out.push(`| ${cap.id} | ${cap.level} | ${cell(cap.toolchain)} | ${cell(cap.notes)} |`);
  }
  out.push("");
  out.push("### What each feature's probe is");
  out.push("");
  out.push("| Feature | Probe |");
  out.push("|---|---|");
  for (const feature of FEATURES) out.push(`| ${cell(feature.name)} | ${cell(feature.note)} |`);
  out.push("");
  out.push(
    "The probe modules themselves are in the " + '"Probe sources" section at the end of this ' +
      "page, so a reader can see exactly what was tested.",
  );
  out.push("");

  // Option modes.
  out.push("## Option modes that change the matrix");
  out.push("");
  const modeRows = modes;
  if (modeRows.length === 0) {
    out.push("No backend option changes any cell of the matrix.");
  } else {
    out.push("| Backend | Option | Value | Feature | Default cell | Cell with the option |");
    out.push("|---|---|---|---|---|---|");
    for (const row of modeRows) {
      out.push(
        `| ${row.backend} | \`${row.option}\` | \`${row.value}\` | ${cell(row.feature)} | ` +
          `${cell(row.from)} | ${cell(row.to)} |`,
      );
    }
  }
  out.push("");

  // Diagnostics per backend.
  out.push("## Diagnostic codes per backend");
  out.push("");
  out.push(
    "The records each backend exports (`<ID>_BACKEND_DIAGNOSTIC_RECORDS` in the backend's " +
      "`emit.ts`), read from the build. Every code a cell of the matrix names is here.",
  );
  out.push("");
  out.push("| Backend | Code | Severity | Title |");
  out.push("|---|---|---|---|");
  for (const backend of backends) {
    const codes = Object.keys(backend.recordTable).sort();
    for (const code of codes) {
      const record = backend.recordTable[code];
      out.push(
        `| ${backend.id} | \`${code}\` | ${cell(String(record.severity))} | ` +
          `${cell(String(record.title))} |`,
      );
    }
  }
  out.push("");

  // Which backends a build can select.
  out.push("## Backends a build can select today");
  out.push("");
  const selectable = backends.filter((b) => targets.includes(b.id));
  const notSelectable = backends.filter((b) => !targets.includes(b.id));
  const selectableNote = selectable.map((b) => `the ${b.id} backend`).join(", ");
  const notSelectableNote = notSelectable.map((b) => `${b.id} (${b.source})`).join(", ");
  out.push(
    `\`BUILD_TARGETS\` in \`src/build/targets.ts\` lists **${targets.join(", ")}**: those are the ` +
      "targets `--target` accepts and the build driver emits, and the matrix has a column for " +
      `each of them (${selectableNote}). ` +
      (notSelectable.length === 0
        ? "Every backend above is a selectable target."
        : `The other ${countWord(notSelectable.length)} backends have an emitter but are not ` +
          `selectable targets today: ${notSelectableNote}.`),
  );
  out.push("");
  out.push(
    "The plan (`docs/setu-plan/04-backends/INDEX.md`) names eighteen targets; the matrix above " +
      `covers the ${countWord(backends.length)} this compiler has an emitter for.`,
  );
  out.push("");

  // Gaps.
  out.push("## Gaps");
  out.push("");
  if (gaps.length === 0) {
    out.push("No cell of the matrix is `" + UNKNOWN + "`: every probe settled from the code.");
  } else {
    out.push("These cells are `" + UNKNOWN + "`, and why:");
    out.push("");
    out.push("| Backend | Feature | Why |");
    out.push("|---|---|---|");
    for (const gap of gaps) {
      out.push(`| ${gap.backend.id} | ${cell(gap.feature.name)} | ${cell(gap.reason)} |`);
    }
  }
  out.push("");

  // Probe sources.
  out.push("## Probe sources");
  out.push("");
  out.push("The Setu module each row of the matrix is derived from, verbatim.");
  out.push("");
  for (const feature of FEATURES) {
    out.push(`### ${feature.name}`);
    out.push("");
    out.push("```setu");
    out.push(feature.source.trimEnd());
    out.push("```");
    out.push("");
  }

  out.push("---");
  out.push("");
  out.push("Generated by `tools/gen-backend-matrix.mjs`. Regenerate with:");
  out.push("");
  out.push("```sh");
  out.push("npm run build && node tools/gen-backend-matrix.mjs");
  out.push("node tools/gen-backend-matrix.mjs --check   # exit 1 when this page is out of date");
  out.push("```");
  out.push("");
  return out.join("\n");
}

/** A small count in words, for the prose of the page (seventeen backends, fourteen targets). */
const COUNT_WORDS = [
  "zero",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
  "eleven",
  "twelve",
  "thirteen",
  "fourteen",
  "fifteen",
  "sixteen",
  "seventeen",
  "eighteen",
];

/** `n` in words when the table above has it, and as digits otherwise. */
function countWord(n) {
  return COUNT_WORDS[n] ?? String(n);
}

// ---- main --------------------------------------------------------------------------------

async function main() {
  const check = process.argv.includes("--check");
  const backends = await loadBackends();
  const runFrontEnd = (await load(["build", "pipeline.js"])).runFrontEnd;
  const { cells, gaps, modes } = runProbes(backends, runFrontEnd);

  const targetsMod = await load(["build", "targets.js"]);
  const targets = [...targetsMod.BUILD_TARGETS];
  const capsMod = await load(["build", "capabilities.js"]);
  const capabilities = capsMod.orderedCapabilities();

  const text = render({ backends, cells, gaps, modes, targets, capabilities });

  if (check) {
    if (!existsSync(OUT)) {
      console.error(`docs/backends/feature-matrix.md is missing — run node tools/gen-backend-matrix.mjs`);
      process.exit(1);
    }
    const current = readFileSync(OUT, "utf8");
    if (current !== text) {
      console.error(
        "docs/backends/feature-matrix.md is out of date — run `node tools/gen-backend-matrix.mjs` " +
          "and commit the result",
      );
      process.exit(1);
    }
    console.log("docs/backends/feature-matrix.md is in sync with the backends");
    return;
  }

  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, text, "utf8");
  console.log(`wrote docs/backends/feature-matrix.md (${FEATURES.length} features × ${backends.length} backends)`);
  if (gaps.length > 0) console.log(`${gaps.length} cell(s) are "${UNKNOWN}" — see the Gaps section`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack : String(error));
  process.exit(2);
});
