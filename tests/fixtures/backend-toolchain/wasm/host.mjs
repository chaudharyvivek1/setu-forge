// tests/fixtures/backend-toolchain/wasm/host.mjs — the host that runs an assembled Setu WASM
// module under Node.
//
// The WebAssembly backend emits the text format (`.wat`), not a binary, and a `.wat` module is
// not a program: `wat2wasm` assembles it, and something has to instantiate it. That something is
// this file. `tools/check-backends.sh` runs it as
//
//     node tests/fixtures/backend-toolchain/wasm/host.mjs <module.wasm>
//
// and compares what it writes to stdout with the JavaScript backend's run of the same fixture.
//
// What the host does, in the order the module's own runtime documents (src/backend/wasm/emit.ts,
// src/backend/wasm/runtime.ts):
//
//   1. read the `.wasm` bytes and compile them — a malformed module fails here, before anything
//      is instantiated;
//   2. supply the `env` imports the module declares, one per value type `print` was lowered to:
//      `print_i64`, `print_bool`, `print_f64` and `print_str`. A string is an i32 pointer to a
//      record `[len:i32][utf-8 bytes]`, so `print_str` reads the length header and the bytes out
//      of the module's exported memory;
//   3. instantiate the module and call its exported `__setu_init` — the module initialiser is an
//      exported function, not a WASM start function, so the host calls it;
//   4. print each value the way the other backends' runtime shims print it: an int as its
//      digits, a bool as `true`/`false`, an integer-valued float without a fractional part, one
//      line per print.
//
// The import list is read from the compiled module (`WebAssembly.Module.imports`), so a module
// that declares an import this host does not supply fails with a message naming it instead of
// trapping on a missing function. The arithmetic probe the check uses prints ints only; the
// other three printers are here so a string or float fixture does not need a new host.
import { readFileSync } from "node:fs";

const file = process.argv[2];
if (file === undefined) {
  console.error("usage: node host.mjs <module.wasm>");
  process.exit(2);
}

/** How one float is printed, matching the runtime shims of the other backends. */
function formatFloat(value) {
  if (Number.isFinite(value) && value === Math.trunc(value) && Math.abs(value) < 1e15) {
    return String(Math.trunc(value));
  }
  return String(value);
}

const bytes = readFileSync(file);
const module = new WebAssembly.Module(bytes);

/** Set once the module is instantiated; the printers read the string records through it. */
let instance = null;

/** The string a pointer addresses: an i32 byte length, then that many utf-8 bytes. */
function readString(pointer) {
  const memory = instance.exports["memory"];
  if (!(memory instanceof WebAssembly.Memory)) {
    throw new Error('the module does not export its memory as "memory"');
  }
  const view = new DataView(memory.buffer);
  const length = view.getInt32(pointer, true);
  const start = pointer + 4;
  const text = new Uint8Array(memory.buffer, start, length);
  return new TextDecoder().decode(text);
}

/** The `env` printers, by the import name the emitter gives them. */
const PRINTERS = {
  print_i64: (value) => console.log(String(value)),
  print_i32: (value) => console.log(String(value)),
  print_bool: (value) => console.log(value === 0 ? "false" : "true"),
  print_f64: (value) => console.log(formatFloat(value)),
  print_str: (pointer) => console.log(readString(pointer)),
};

const imports = {};
for (const entry of WebAssembly.Module.imports(module)) {
  const printer = PRINTERS[entry.name];
  if (entry.kind !== "function" || printer === undefined) {
    console.error(`the host does not supply the import ${entry.module}.${entry.name} (${entry.kind})`);
    process.exit(1);
  }
  const namespace = (imports[entry.module] ??= {});
  namespace[entry.name] = printer;
}

instance = new WebAssembly.Instance(module, imports);

const init = instance.exports["__setu_init"];
if (typeof init !== "function") {
  console.error('the module exports no "__setu_init" function: the module initialiser did not run');
  process.exit(1);
}
init();
