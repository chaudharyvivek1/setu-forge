# Evidence ledger

Every claim the comparison pages make about Setu, with the command that proves it. Run them from
the repository root after `npm install && npm run build`.

| Claim | Command | Expected |
|---|---|---|
| `setuc check` reports no diagnostic on the Option example | `printf 'fn f(n: int) -> Option[int] {\n  if n > 0 { return Some(n) }\n  return None\n}\nprint(f(3).unwrapOr(0))\n' > /tmp/opt.setu && node dist/src/cli.js check /tmp/opt.setu` | `ok (0 diagnostics)` |
| `setuc run` prints the value | `node dist/src/cli.js run /tmp/opt.setu` | `3` |
| 17 build targets, each with a capability record | `node dist/src/cli.js targets` | 17 lines; `js`/`py` runtime-verified, `ts` compile-only, 11 toolchain-checked, kotlin/dart/zig structural-only |
| the same record as versioned JSON | `node dist/src/cli.js targets --format json` | `"schemaVersion": 1`, `"count": 17` |
| the conformance corpus runs on js | `node dist/src/cli.js conformance tests/fixtures/corpus/core --targets js` | `200 cases: 200 ran, 200 passed, 0 failed, 0 skipped` |
| a compile-only target is never counted as a pass | `node dist/src/cli.js conformance tests/fixtures/corpus/core --targets ts` | `0 ran, 0 passed, 0 failed, 200 skipped — compile-only` |
| the suite is runnable one group at a time | `node tools/test-groups.mjs --list` | the group table, 57 groups |
| the feature matrix is generated from the compiler | `node tools/gen-backend-matrix.mjs --check` | `docs/backends/feature-matrix.md is in sync` |
| the SIR verifier has 14 checks | `grep -o 'SIR-E0[0-9][0-9]' src/sir/verify.ts | sort -u | wc -l` | `14` |
| 84 SIR opcodes | `node -e "import('./dist/src/sir/instructions.js').then(m=>console.log(m.SIR_OPCODES.length))"` | `84` |
| the gate is green | `bash tools/verify.sh` | `VERIFY PASSED` |

## What is a claim, and what is not

- "Setu can X" is only true at the **evidence level** of the target (runtime-verified,
  compile-only, toolchain-checked, structural-only) — see [Capabilities](../capabilities.html).
- A feature that reports a diagnostic on a target is not a feature of that target: the code in
  the [feature matrix](../backends-feature-matrix.html) is the answer.
- No number on these pages is a promise about a future release.
