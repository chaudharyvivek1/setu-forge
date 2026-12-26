# Diagnostics documentation

**Owner:** [Vivek Chaudhary](../../ops/owner.json)

The documentation for the Setu compiler's diagnostics: the wording rules, the catalogue of
messages, and the per-family guide.

| Document | What it is |
|---|---|
| [families.md](families.md) | The per-family guide: what each family means, the codes you meet in it, how to read the message, how to fix the typical case. Start here. |
| [style-guide.md](style-guide.md) | The wording rules every diagnostic message follows (title, cause, fix, example). |
| [messages.md](messages.md) | Every record the compiler's diagnostic tables define today, one row per code. Generated. |
| `E*.md` | The generated catalogue: one page per code, 309 pages today (E10xx 30, E20xx 40, E29xx 3, E30xx 16, E40xx 27, E50xx 13, E60xx 8, E88xx 9, E89xx 60, E90xx 17, E91xx 7, E92xx 7, E93xx 13, E94xx 8, E95xx 9, E96xx 10, E97xx 8, E98xx 8, E99xx 8, W10xx 8). Generated. |

## Regenerating

The catalogue pages and the messages catalogue are generated from the compiler's own record
tables. Run the build first; the tools read `dist/`.

```
npm run build
node tools/check-diagnostic-style.mjs --write        # writes messages.md
node tools/gen-diagnostic-catalogue.mjs              # writes the E10xx and E20xx pages
node tools/gen-diagnostic-catalogue-e3-e4.mjs        # writes the E30xx and E40xx pages
node tools/gen-diagnostic-catalogue-new.mjs          # writes the E29xx, E40xx (E4027, E4032), E50xx, E60xx, E88xx, E89xx, E9xxx and W10xx pages
```

Each generator also takes `--check`, which exits non-zero when the pages on disk are out of date;
`tools/verify.sh` runs all three checks. Do not edit a generated page by hand.

The plan's 320 diagnostic pages live under `docs/setu-plan/02-compiler/diagnostics/`. They are the
specification: read them, never edit them from here.
