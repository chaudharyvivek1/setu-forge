# The bootstrap lexer's duplicate scan functions — found by `setuc duplicates`, fixed

**When:** 2026-12-27. **Gate:** 2,277 tests (2,271 pass, 6 skipped), VERIFY PASSED.

## What the new command found

```
$ setuc duplicates bootstrap/lexer.setu
duplicates: 3 finding(s) in 21 module-level function(s)
  line 472  same-body       scanByte duplicates scanString
  line 496  same-body       scanChar duplicates scanByte
  line 496  same-body       scanChar duplicates scanString
```

Three of the lexer's scanners — `scanString`, `scanByte`, `scanChar` — were the same loop over a
quoted run, differing only in where the body starts (`i + 1`, `i + 2`).

## The fix

- one `scanQuoted(src, start, n)` holds the loop; the call sites pass `i + 2` for a byte literal
  and `i + 1` for a character literal, and the two wrapper functions are gone.
- `setuc duplicates bootstrap/lexer.setu` → **0 findings in 20 functions**.
- `setuc check bootstrap/lexer.setu` → ok (0 diagnostics); `tests/bootstrap/bootstrap.test.ts`
  (the WP-110 acceptance test, which compares the bootstrap's tokens with the TypeScript lexer's)
  passes unchanged — the behaviour is the same.
- the file is 632 lines (was 650).

## Follow-up

The real-program token benchmark is measured on this file, so its numbers moved with the edit:
**3,421 → 1,271 tokens = 62.8 %** (was 1,323 / 61.3 %). Regenerated with
`node tools/gen-real-program-benchmark.mjs`; the figure is updated in the README, the overview,
the benchmark README, the audit (A-7, A-10, C-16).
