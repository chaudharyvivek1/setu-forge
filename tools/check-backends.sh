#!/usr/bin/env bash
# tools/check-backends.sh — compile and run the emitted code of every backend whose toolchain is
# on this machine, and skip the rest.
#
# Audit finding P1 (docs/audit/REPOSITORY_AUDIT.md §4.2): 12 of the 17 backend emitters were only
# ever probed as text. Only `js`, `py` and `ts` are BUILD_TARGETS (src/build/targets.ts), so the
# CLI's `build --target` refuses the other names; this script therefore calls the backend's
# emitter directly, the way tests/backend/*.test.ts does, through the small node program it
# writes to a temporary directory.
#
# The backends covered are the ones whose toolchain a GitHub `ubuntu-latest` runner image carries,
# or carries after one `apt-get install` (the step is in .github/workflows/backends.yml):
#
#   java   javac + java   (a JDK, on the image)
#   go     go             (on the image)
#   rust   rustc          (on the image)
#   cs     dotnet         (.NET SDK, on the image)
#   php    php            (on the image)
#   ruby   ruby           (on the image)
#   cpp    g++ or clang++ (on the image; compiled with -std=c++23, the flag the emitter asks for)
#   swift  swiftc         (on the image; compiled with -parse-as-library, because the emitted
#                          module's entry point is an `@main` type)
#   lua    lua5.4         (`apt-get install -y lua5.4`; a plain `lua` is accepted too)
#   wasm   wat2wasm       (`apt-get install -y wabt`; the module is assembled and then run under
#                          node, which is already here — the backend emits the text format)
#   sql    sqlite3        (`apt-get install -y sqlite3`; the check is that sqlite3 accepts the
#                          emitted file, see below)
#
# For each one the check is the same three steps, run over THREE probe fixtures per backend
# (audit backlog A-08 — `probe_fixtures` below names them per backend; they are the first three
# fixtures of each backend's own emit test, so one probe cannot stand in for the emitter's
# ordinary paths):
#
#   1. emit each probe fixture with its emitter and fail if the emitter reports an error;
#   2. compile and run the emitted program with the real toolchain;
#   3. compare its standard output, byte for byte, with the JavaScript backend's run of the
#      same fixture — the JavaScript output is the reference, and every backend's runtime shim
#      documents that it prints the same values.
#
# Two backends differ from that shape, and neither is allowed to pretend otherwise:
#
#   sql    emits no program. A module is a schema (CREATE TABLE per struct) and a set of queries
#          (SELECT per fn), so step 2 is `sqlite3 -bail :memory: < file`: SQLite parses and
#          executes every statement and stops at the first error. There is no stdout to compare
#          with the JavaScript run, so step 3 does not apply and the check for sql is only that
#          SQLite accepted the file.
#   wasm   emits WebAssembly text (.wat), not a binary and not a program. Step 2 is
#          `wat2wasm file.wat -o probe.wasm` and then `node tests/fixtures/backend-toolchain/wasm/
#          host.mjs probe.wasm`, the small host that supplies the `env` print imports, calls the
#          exported `__setu_init` and prints each value the way the other shims print it. Step 3
#          then applies as it does for the other backends.
#
# A backend whose toolchain command is not on PATH is skipped, not failed: this sandbox has node
# and python3 only. The exit code is 1 only when a backend that WAS available failed.
#
# kotlin, dart and zig are NOT covered: none of their toolchains is on the runner image, and this
# script does not download one. They stay structural-only, as do the four other backends with no
# entry here.
#
#   bash tools/check-backends.sh                # every backend it covers
#   bash tools/check-backends.sh go rust        # a subset
#
# One line per backend, and nothing else on stdout:
#
#   ok <name>
#   skip <name> (no <tool>)
#   FAIL <name>: <reason>
set -uo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT" || exit 1

ALL_BACKENDS=(java go rust cs php ruby cpp swift lua wasm sql)
if [ "$#" -gt 0 ]; then
  BACKENDS=("$@")
else
  BACKENDS=("${ALL_BACKENDS[@]}")
fi
for name in "${BACKENDS[@]}"; do
  case " ${ALL_BACKENDS[*]} " in
    *" $name "*) ;;
    *) echo "usage: bash tools/check-backends.sh [${ALL_BACKENDS[*]}]" >&2; exit 2 ;;
  esac
done

if [ ! -f dist/src/backend/js/emit.js ]; then
  echo "check-backends: dist/ is missing — run 'npm run build' first" >&2
  exit 1
fi

WORK="$(mktemp -d "${TMPDIR:-/tmp}/setu-backends.XXXXXX")" || exit 1
trap 'rm -rf "$WORK"' EXIT

# ---- the emitter helper ------------------------------------------------------------------------
# `node emit.mjs <backend> <fixture.setu> <out-file>`: run the front end, lower to the HIR and
# write the backend's emitted text to <out-file>. Exit 1, with a one-line reason on stderr, when
# the fixture does not lower clean or the emitter reports an error.
cat > "$WORK/emit.mjs" <<'SETU_EMIT'
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const [backend, fixture, out] = process.argv.slice(2);
const root = process.env["SETU_ROOT"] ?? process.cwd();
const load = (rel) => import(pathToFileURL(resolve(root, rel)).href);

/** The emitter module and the name of the function it exports, per backend. */
const EMITTERS = {
  js: ["dist/src/backend/js/emit.js", "emitJsModule"],
  java: ["dist/src/backend/java/emit.js", "emitJavaModule"],
  go: ["dist/src/backend/go/emit.js", "emitGoModule"],
  rust: ["dist/src/backend/rust/emit.js", "emitRustModule"],
  cs: ["dist/src/backend/cs/emit.js", "emitCsModule"],
  php: ["dist/src/backend/php/emit.js", "emitPhpModule"],
  ruby: ["dist/src/backend/ruby/emit.js", "emitRubyModule"],
  cpp: ["dist/src/backend/cpp/emit.js", "emitCppModule"],
  swift: ["dist/src/backend/swift/emit.js", "emitSwiftModule"],
  lua: ["dist/src/backend/lua/emit.js", "emitLuaModule"],
  wasm: ["dist/src/backend/wasm/emit.js", "emitWasmModule"],
  sql: ["dist/src/backend/sql/emit.js", "emitSqlModule"],
};

const entry = EMITTERS[backend];
if (entry === undefined) {
  console.error(`unknown backend '${backend}'`);
  process.exit(2);
}

const { lex } = await load("dist/src/frontend/lexer.js");
const { parse } = await load("dist/src/frontend/parser.js");
const { lower } = await load("dist/src/frontend/cst-to-ast.js");
const { lowerAst } = await load("dist/src/hir/lower.js");

const source = readFileSync(fixture, "utf8");
const lexed = lex(source);
const tokens = Array.isArray(lexed) ? lexed : lexed.tokens;
const parsed = parse(tokens);
const lowered = lower(parsed.tree);
const hir = lowerAst(lowered.ast);
const front = [...parsed.diagnostics, ...lowered.diagnostics, ...hir.diagnostics];
if (front.length > 0) {
  console.error(
    `${fixture} did not lower clean: ${front.map((d) => `${d.code} ${d.title}`).join("; ")}`,
  );
  process.exit(1);
}

const emitter = await load(entry[0]);
const result = emitter[entry[1]](hir.hir);
const errors = result.diagnostics.filter((d) => d.severity === "error");
if (errors.length > 0) {
  console.error(
    `the ${backend} emitter reported ${errors.length} error(s): ` +
      errors.map((d) => `${d.code} ${d.title}`).join("; "),
  );
  process.exit(1);
}
writeFileSync(out, result.code, "utf8");
SETU_EMIT
export SETU_ROOT="$ROOT"

# ---- toolchain lookup --------------------------------------------------------------------------

# Resolve one toolchain command to a path: PATH first, then $JAVA_HOME/bin (the way the Java
# acceptance test looks for a JDK). Echoes the bare name when it is nowhere, so a caller that
# already checked `have_tool` still gets something runnable-looking to fail on.
resolve_tool() {
  local t="$1"
  if command -v "$t" >/dev/null 2>&1; then command -v "$t"; return; fi
  local home="${JAVA_HOME:-}"
  if [ -n "$home" ] && [ -x "$home/bin/$t" ]; then echo "$home/bin/$t"; return; fi
  echo "$t"
}

have_tool() {
  local t="$1"
  if command -v "$t" >/dev/null 2>&1; then return 0; fi
  local home="${JAVA_HOME:-}"
  [ -n "$home" ] && [ -x "$home/bin/$t" ]
}

# Echo the name of the toolchain command this backend needs and does not have; nothing when the
# toolchain is there.
missing_tool() {
  case "$1" in
    java) for t in javac java; do have_tool "$t" || { echo "$t"; return; }; done ;;
    go) have_tool go || echo go ;;
    rust) have_tool rustc || echo rustc ;;
    cs) have_tool dotnet || echo dotnet ;;
    php) have_tool php || echo php ;;
    ruby) have_tool ruby || echo ruby ;;
    cpp) have_tool g++ || have_tool clang++ || echo g++ ;;
    swift) have_tool swiftc || echo swiftc ;;
    lua) have_tool lua5.4 || have_tool lua || echo lua5.4 ;;
    wasm) have_tool wat2wasm || echo wat2wasm ;;
    sql) have_tool sqlite3 || echo sqlite3 ;;
  esac
}

# ---- compile and run, one function per toolchain -----------------------------------------------
# Each takes the emitted file and a scratch directory, writes the program's standard output to
# $dir/stdout.txt, the compiler's output to $dir/build.log and the run's stderr to $dir/run.log,
# and returns non-zero when the compile or the run failed.

run_java() {
  local file="$1" dir="$2" javac java
  javac="$(resolve_tool javac)"
  java="$(resolve_tool java)"
  mkdir -p "$dir/classes"
  "$javac" -d "$dir/classes" "$file" >"$dir/build.log" 2>&1 || return 1
  "$java" -cp "$dir/classes" SetuModule >"$dir/stdout.txt" 2>"$dir/run.log" || return 1
}

run_go() {
  local file="$1" dir="$2" go
  go="$(resolve_tool go)"
  # A one-file module, so `go run .` needs no network and no GOPATH.
  # `any` (used by the shim) needs go1.18 or later, so the module pins a modern language version.
  printf 'module setuprobe\n\ngo 1.21\n' >"$dir/go.mod"
  (cd "$dir" && "$go" run . >"$dir/stdout.txt" 2>"$dir/build.log") || return 1
}

run_rust() {
  local file="$1" dir="$2" rustc
  rustc="$(resolve_tool rustc)"
  "$rustc" --edition 2021 -o "$dir/probe" "$file" >"$dir/build.log" 2>&1 || return 1
  "$dir/probe" >"$dir/stdout.txt" 2>"$dir/run.log" || return 1
}

run_cs() {
  local file="$1" dir="$2" dotnet major
  dotnet="$(resolve_tool dotnet)"
  major="$("$dotnet" --version 2>/dev/null | cut -d. -f1)"
  case "$major" in
    '' | *[!0-9]*) major="$("$dotnet" --list-sdks 2>/dev/null | head -1 | cut -d. -f1)" ;;
  esac
  case "$major" in
    '' | *[!0-9]*)
      echo "could not read the .NET SDK version from 'dotnet --version'" >"$dir/build.log"
      return 1
      ;;
  esac
  cat >"$dir/probe.csproj" <<XML
<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <OutputType>Exe</OutputType>
    <TargetFramework>net${major}.0</TargetFramework>
    <AssemblyName>SetuProbe</AssemblyName>
    <RootNamespace>SetuProbe</RootNamespace>
    <Nullable>enable</Nullable>
    <ImplicitUsings>disable</ImplicitUsings>
    <InvariantGlobalization>true</InvariantGlobalization>
  </PropertyGroup>
</Project>
XML
  (
    cd "$dir" || exit 1
    DOTNET_CLI_TELEMETRY_OPTOUT=1 DOTNET_NOLOGO=1 \
      "$dotnet" build -c Release -o "$dir/bin" --nologo -v quiet >"$dir/build.log" 2>&1 || exit 1
  ) || return 1
  "$dotnet" "$dir/bin/SetuProbe.dll" >"$dir/stdout.txt" 2>"$dir/run.log" || return 1
}

run_php() {
  local file="$1" dir="$2" php
  php="$(resolve_tool php)"
  "$php" "$file" >"$dir/stdout.txt" 2>"$dir/run.log" || return 1
}

run_ruby() {
  local file="$1" dir="$2" ruby
  ruby="$(resolve_tool ruby)"
  "$ruby" "$file" >"$dir/stdout.txt" 2>"$dir/run.log" || return 1
}

run_cpp() {
  local file="$1" dir="$2" cxx
  cxx="$(resolve_tool g++)"
  if ! have_tool g++; then cxx="$(resolve_tool clang++)"; fi
  # `-std=c++23`: std::expected (the backend's Result[T, E]) is a C++23 library feature, and the
  # emitted header says so. Same flags as tests/backend/cpp-emit.test.ts.
  "$cxx" -std=c++23 -o "$dir/probe" "$file" >"$dir/build.log" 2>&1 || return 1
  "$dir/probe" >"$dir/stdout.txt" 2>"$dir/run.log" || return 1
}

run_swift() {
  local file="$1" dir="$2" swiftc
  swiftc="$(resolve_tool swiftc)"
  # `-parse-as-library`: the emitted module has no top-level code — its entry point is an `@main`
  # type — so the file is compiled as a module, not as a script.
  # `-lm`: the emitted shim calls libm (round/floor/ceil), and on Linux the linker does not pull
  # libm in by itself — without it the link fails with "undefined reference to symbol 'round'".
  "$swiftc" -parse-as-library -o "$dir/probe" "$file" -lm >"$dir/build.log" 2>&1 || return 1
  "$dir/probe" >"$dir/stdout.txt" 2>"$dir/run.log" || return 1
}

run_lua() {
  local file="$1" dir="$2" lua
  lua="$(resolve_tool lua5.4)"
  if ! have_tool lua5.4; then lua="$(resolve_tool lua)"; fi
  "$lua" "$file" >"$dir/stdout.txt" 2>"$dir/run.log" || return 1
}

run_wasm() {
  local file="$1" dir="$2" wat2wasm host
  wat2wasm="$(resolve_tool wat2wasm)"
  host="$ROOT/tests/fixtures/backend-toolchain/wasm/host.mjs"
  # The backend emits the text format, so there is nothing to run until it is assembled: wat2wasm
  # writes the binary module, and the node host instantiates it, supplies the `env` print imports
  # and calls the exported `__setu_init` (the module initialiser is an exported function, not a
  # WASM start function).
  "$wat2wasm" "$file" -o "$dir/probe.wasm" >"$dir/build.log" 2>&1 || return 1
  node "$host" "$dir/probe.wasm" >"$dir/stdout.txt" 2>"$dir/run.log" || return 1
}

run_sql() {
  local file="$1" dir="$2" sqlite3
  sqlite3="$(resolve_tool sqlite3)"
  # sql emits no program: a module is a schema and a set of queries. `sqlite3 -bail :memory:` reads
  # the file from stdin, parses and executes every statement and stops at the first error, which is
  # a non-zero exit; anything on stderr is treated as a failure as well. The statement output goes
  # to stdout.txt, which is empty for the probe (no rows) and is not compared with anything.
  "$sqlite3" -bail :memory: <"$file" >"$dir/stdout.txt" 2>"$dir/build.log" || return 1
  if [ -s "$dir/build.log" ]; then return 1; fi
}

# The first useful line of the build or run log of a failed backend: what to put in the FAIL line.
failure_reason() {
  local dir="$1" line log
  for log in build.log run.log; do
    if [ -s "$dir/$log" ]; then
      # A Go build opens with a `# package` header; the error is the line after it.
      line="$(grep -v '^[[:space:]]*$' "$dir/$log" | grep -v '^#' | head -3 | tr '\n' ' ' | cut -c1-300)"
      if [ -n "$line" ]; then echo "$line"; return; fi
    fi
  done
  echo "the toolchain exited non-zero"
}

# The file the emitted text of one backend is written to. Java requires a file named after its
# public class; the others take any name.
emitted_path() {
  case "$1" in
    java) echo "$2/SetuModule.java" ;;
    go) echo "$2/main.go" ;;
    rust) echo "$2/probe.rs" ;;
    cs) echo "$2/Probe.cs" ;;
    php) echo "$2/probe.php" ;;
    ruby) echo "$2/probe.rb" ;;
    cpp) echo "$2/probe.cpp" ;;
    swift) echo "$2/probe.swift" ;;
    lua) echo "$2/probe.lua" ;;
    wasm) echo "$2/probe.wat" ;;
    sql) echo "$2/probe.sql" ;;
  esac
}

# The Setu source the check emits for one backend. The first six use the arithmetic fixture their
# acceptance test uses; the others use the first runnable fixture of their own package, except
# sql, which needs a module carrying both statement shapes and so has its own probe under
# tests/fixtures/backend-toolchain/. tests/backend/toolchain-check.test.ts asserts the same paths.
# Three probes per backend (audit backlog A-08). The first three fixtures of each backend are
# the ones its own emit test expects to emit cleanly: arithmetic, expressions and Option/Result
# (the names differ where the backend's fixtures do — cpp, swift, wasm, sql). One probe proves
# the toolchain takes the file; three prove the emitter's ordinary paths, not just the simplest.
probe_fixtures() {
  case "$1" in
    cpp) echo "01-basics.setu 02-option-result.setu 03-types.setu" ;;
    swift) echo "01-functions.setu 02-expressions.setu 03-option-result.setu" ;;
    wasm) echo "01-arithmetic.setu 02-expressions.setu 03-struct.setu" ;;
    sql) echo "01-schema.setu 02-query.setu 03-query-filters.setu" ;;
    java | go | rust | cs | php | ruby | lua) echo "01-arithmetic.setu 02-expressions.setu 03-option-result.setu" ;;
    *) echo "01-arithmetic.setu" ;;
  esac
}

# ---- the check ---------------------------------------------------------------------------------

fail=0
for name in "${BACKENDS[@]}"; do
  missing="$(missing_tool "$name")"
  if [ -n "$missing" ]; then
    echo "skip $name (no $missing)"
    continue
  fi

  probes="$(probe_fixtures "$name")"
  count=0
  ok_count=0
  for stem in $probes; do
    count=$((count + 1))
    fixture="tests/fixtures/$name/$stem"
    dir="$WORK/$name/probe-$count"
    mkdir -p "$dir"
    if [ ! -f "$fixture" ]; then
      echo "FAIL $name: no probe fixture at $fixture"
      fail=1
      continue
    fi

    emitted="$(emitted_path "$name" "$dir")"
    if ! node "$WORK/emit.mjs" "$name" "$fixture" "$emitted" >"$dir/emit.log" 2>&1; then
      echo "FAIL $name ($stem): the emitter refused the fixture: $(grep -m1 -v '^[[:space:]]*$' "$dir/emit.log" | cut -c1-160)"
      fail=1
      continue
    fi

    # sql emits no program and prints nothing to compare: the check for it is that sqlite3
    # accepted every statement of the emitted file (see run_sql).
    if [ "$name" = "sql" ]; then
      if run_sql "$emitted" "$dir"; then
        ok_count=$((ok_count + 1))
      else
        echo "FAIL $name ($stem): $(failure_reason "$dir")"
        fail=1
      fi
      continue
    fi

    # The JavaScript backend's run of the same fixture is the reference output.
    if ! node "$WORK/emit.mjs" js "$fixture" "$dir/reference.mjs" >"$dir/emit-js.log" 2>&1; then
      echo "FAIL $name ($stem): the JavaScript emitter refused the fixture: $(grep -m1 -v '^[[:space:]]*$' "$dir/emit-js.log" | cut -c1-160)"
      fail=1
      continue
    fi
    if ! node "$dir/reference.mjs" >"$dir/expected.txt" 2>"$dir/reference.log"; then
      echo "FAIL $name ($stem): the JavaScript run of the fixture failed: $(grep -m1 -v '^[[:space:]]*$' "$dir/reference.log" | cut -c1-160)"
      fail=1
      continue
    fi

    if ! "run_$name" "$emitted" "$dir"; then
      echo "FAIL $name ($stem): $(failure_reason "$dir")"
      fail=1
      continue
    fi

    # Trailing whitespace is not a difference in what the program printed.
    expected="$(sed -e 's/[[:space:]]*$//' "$dir/expected.txt")"
    got="$(sed -e 's/[[:space:]]*$//' "$dir/stdout.txt")"
    if [ "$expected" = "$got" ]; then
      ok_count=$((ok_count + 1))
    else
      echo "FAIL $name ($stem): stdout differs from the JavaScript run of $fixture (expected '$(echo "$expected" | tr '\n' '|')', got '$(echo "$got" | tr '\n' '|')')"
      fail=1
    fi
  done

  if [ "$ok_count" = "$count" ] && [ "$count" -gt 0 ]; then
    echo "ok $name ($ok_count/$count probes)"
  fi
done

exit "$fail"
