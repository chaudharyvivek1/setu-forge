import assert from "node:assert/strict";
import { test } from "node:test";
import { emitSource } from "../../src/cli.js";

for (const target of ["js", "py", "ts"] as const) {
  test(target + " treats toString as the function the program declared", () => {
    const source = "fn toString(x: int) -> int { return x + 1 }\nprint(toString(2))\n";
    const r = emitSource(source, target);
    assert.equal(r.ok, true);
    assert.equal(r.code.includes("[native code]"), false);
    assert.match(r.code, /print\(toString\(2\)\)/);
  });
}
