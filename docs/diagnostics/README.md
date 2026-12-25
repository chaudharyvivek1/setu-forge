# Diagnostics documentation

**Owner:** [Vivek Chaudhary](../../ops/owner.json)

The documentation for the Setu compiler's diagnostics: the wording rules, the catalogue of
messages, and the per-family guide.

| Document | What it is |
|---|---|
| [families.md](families.md) | The per-family guide: what each family means, the codes you meet in it, how to read the message, how to fix the typical case. Start here. |
| [style-guide.md](style-guide.md) | The wording rules every diagnostic message follows (title, cause, fix, example). |
| [messages.md](messages.md) | Every record the compiler's diagnostic tables define today, one row per code. Generated. |
| `E*.md` | The generated catalogue: one page per code, 113 pages today (E10xx 30, E20xx 40, E30xx 16, E40xx 25). Generated. |

## Regenerating

The catalogue pages and the messages catalogue are generated from the compiler's own record
tables. Run the build first; the tools read `dist/`.

```
npm run build
node tools/check-diagnostic-style.mjs --write        # writes messages.md
node tools/gen-diagnostic-catalogue.mjs              # writes the E10xx and E20xx pages
node tools/gen-diagnostic-catalogue-e3-e4.mjs        # writes the E30xx and E40xx pages
```

Each generator also takes `--check`, which exits non-zero when the pages on disk are out of date;
`tools/verify.sh` runs both checks. Do not edit a generated page by hand.

The plan's 320 diagnostic pages live under `docs/setu-plan/02-compiler/diagnostics/`. They are the
specification: read them, never edit them from here.
