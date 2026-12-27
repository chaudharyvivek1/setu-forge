import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultIo, run } from "../../src/cli.js";

for (const [name, body] of [
  ["function parameter", "fn calc(double: int) -> int { return m.double(double) }\nprint(calc(21))"],
  ["let binding", "let double = 21\nprint(m.double(double))"],
] as const) {
  test("a JS named import cannot capture a Setu " + name, () => {
    const io = {
      ...defaultIo,
      readFile: (file: string) => file === "main.setu"
        ? 'import "math" as m\n' + body + "\n"
        : "pub fn double(x: int) -> int { return x * 2 }\n",
    };
    assert.equal(run(["check", "main.setu"], io).code, 0);
    const r = run(["run", "main.setu"], io);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(r.stdout.trim(), "42");
  });
}
