import assert from "node:assert/strict";
import { test } from "node:test";
import { emitSource } from "../../src/cli.js";

for (const target of ["js", "ts"] as const) {
  test(target + " refuses integer literals that would silently lose precision", () => {
    for (const text of ["9007199254740993", "9_007_199_254_740_993", "0x20000000000001"]) {
      const r = emitSource("print(" + text + ")\n", target);
      assert.equal(r.blocked, true, text);
      assert.ok(r.emissionDiagnostics.some(d => /precision/.test(d.cause)), text);
      assert.equal(r.code, "");
    }
    for (const text of ["0", "007", "0xFF", "9007199254740991", "9007199254740992"]) {
      assert.equal(emitSource("print(" + text + ")\n", target).ok, true, text);
    }
    assert.equal(emitSource("print(9007199254740993)\n", "py").ok, true);
  });
}
