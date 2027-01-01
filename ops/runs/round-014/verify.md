# Verify — round 014

- WP-4.1.1 — **verified** — gate green (verify.sh exit 0, 2431 tests / 0 fail); before red on base f773d853, after `# pass 6 / # fail 0`; first failure: none
- WP-4.1.2 — **verified** — gate green (verify.sh exit 0, 2431 tests / 0 fail); before red on base f773d853, after `# pass 4 / # fail 0`; first failure: none
- WP-4.1.3 — **verified** — gate green (verify.sh exit 0, 2431 tests / 0 fail); before red on base c9b1bdaa, after `# pass 4 / # fail 0`; first failure: none
- WP-4.1.4 — **verified** — gate green (verify.sh exit 0, 2431 tests / 0 fail); before red on base 6fc351d5, after `# pass 3 / # fail 0`; first failure: none
- WP-4.2.1 — **verified** — gate green (verify.sh exit 0, 2431 tests / 0 fail); before red on base d8b69cd5, after `# pass 4 / # fail 0`; first failure: none
- WP-4.2.2 — **verified** — gate green (verify.sh exit 0, 2431 tests / 0 fail); before red on base 65f46c47, after `# pass 4 / # fail 0`; first failure: none
- WP-4.2.3 — **verified** — gate green (verify.sh exit 0, 2431 tests / 0 fail); before red on base 1ee972df, after `# pass 4 / # fail 0`; first failure: none
- WP-4.2.4 — **verified** — gate green (verify.sh exit 0, 2431 tests / 0 fail); before red on base 1ee972df, after `# pass 3 / # fail 0`; first failure: none
- WP-4.3.1 — **verified** — gate green (verify.sh exit 0, 2431 tests / 0 fail); before red on base d32c64e0, after `# pass 4 / # fail 0`; first failure: none
- WP-4.3.2 — **verified** — gate green (verify.sh exit 0, 2431 tests / 0 fail); before red on base c856d4cb, after `# pass 3 / # fail 0`; first failure: none
- WP-4.3.3 — **verified** — gate green (verify.sh exit 0, 2431 tests / 0 fail); before red on base 247cb88c, after `# pass 4 / # fail 0`; first failure: none
- WP-4.3.4 — **verified** — gate green (verify.sh exit 0, 2431 tests / 0 fail); before red on base ad319e17, after `# pass 4 / # fail 0`; first failure: none
- WP-4.4.1 — **verified** — gate green (verify.sh exit 0, 2431 tests / 0 fail); before red on base 545c7bf3, after `# pass 4 / # fail 0`; first failure: none
- WP-4.4.2 — **verified** — gate green (verify.sh exit 0, 2431 tests / 0 fail); before red on base 32d1df6a, after `# pass 3 / # fail 0`; first failure: none
- WP-4.4.3 — **verified** — gate green (verify.sh exit 0, 2431 tests / 0 fail); before red on base c244051f, after `# pass 4 / # fail 0`; first failure: none

All 15 packages sit on the one shared branch ai/phase-4-5 @ 1d3ae586. Gate run once on that head covers all of them.
Before/after per package was run in a clean worktree at the implementing commit's parent with the package's test file copied in (npx tsc + node --test on that one test).
Reports: ops/verifies/<wp-id>.md for WP-4.1.1 .. WP-4.4.3. No code changed.
