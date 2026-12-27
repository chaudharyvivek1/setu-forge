import assert from "node:assert/strict";
import { test } from "node:test";
import { analyzeProgram } from "../../src/cli.js";

test("shared dependencies count only once against the module limit", () => {
  const imports = (prefix: string, n: number) =>
    Array.from({ length: n }, (_, i) => 'import "' + prefix + i + '"\n').join("");
  let reads = 0;
  const p = analyzeProgram(imports("a", 12), {
    file: "main.setu",
    readFile(file) {
      reads++;
      if (file.startsWith("a")) return imports("b", 11) + (file === "a11.setu" ? 'import "last"\n' : "");
      return file === "last.setu" ? "let =\n" : "print(1)\n";
    },
  });
  assert.equal(p.ok, false);
  assert.equal(p.modules.length, 25);
  assert.equal(reads, 24);
  assert.equal(p.modules.find(m => m.module.file === "last.setu")?.analysis.blocked, true);
});

test("a check cannot succeed after a real module limit was reached", () => {
  const p = analyzeProgram('import "m1"\n', {
    file: "main.setu",
    readFile: path => 'import "m' + (Number(path.slice(1, -5)) + 1) + '"\n',
  });
  assert.equal(p.modules.length, 128);
  assert.equal(p.ok, false);
  assert.ok(p.modules.some(m => m.analysis.diagnostics.some(d => /limit.*128/.test(d.cause))));
});

test("a cycle reaches the CLI as E3007, as in resolvePackage", () => {
  const p = analyzeProgram('import "b" as b\n', {
    file: "main.setu", readFile: () => 'import "main" as a\n',
  });
  assert.deepEqual(p.modules.flatMap(m => m.analysis.diagnostics.map(d => d.code)), ["E3007"]);
});
