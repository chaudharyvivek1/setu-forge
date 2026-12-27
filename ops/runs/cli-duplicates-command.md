# `setuc duplicates <file.setu>` — the duplicate helper check gets a CLI path

**When:** 2026-12-27. **Gate:** 2,277 tests (2,271 pass, 6 skipped), VERIFY PASSED.

## Why

`src/duplicates/check.ts` (WP-127, the plan's AST duplicate helper check) reported two
module-level functions with the same body, or the same name shape (`parse_a` / `parse_b`) — and
no CLI command called it. It is a report, not a diagnostic: a duplicate helper is a smell, not
an error, so it does not join `setuc check`'s diagnostics.

## What

```
$ setuc duplicates bootstrap/lexer.setu
duplicates: 3 finding(s) in 21 module-level function(s)
  line 472  same-body       scanByte duplicates scanString
  line 496  same-body       scanChar duplicates scanByte
  line 496  same-body       scanChar duplicates scanString
```

- exit 0 when the file checks clean (whether or not there are findings), 1 when the file does
  not check clean, 2 on a usage error (no file, unreadable file).
- the usage names the command (`setuc duplicates <file.setu>`) and describes the report.
- new test `tests/cli/duplicates-command.test.ts` (3 tests).
- the README module map no longer marks `src/duplicates/` as a library.
