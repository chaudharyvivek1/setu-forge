# Bug-fix — round 018

- **Package:** WP-4.2.3 — read_at (stdlib-fs, phase 4), branch `ai/phase-4-5`
- **Finding:** [blocker] `src/stdlib/fs/read-at.ts:168` — `closeSync(fd)` unguarded in the `finally`
  block; a failing close throws out of `readAt` and discards the `err(...)` the `catch` already
  built, against the "nothing here throws" contract. (2 nits left untouched — one finding, one change.)
- **Fix:** `finally { try { closeSync(fd); } catch { /* the read result already decided the outcome */ } }`
  — the same shape `src/stdlib/fs/file.ts:146–150` uses. No test, plan or other code touched.
- **Verdict:** fixed. `bash tools/verify.sh` on the pushed head → `VERIFY PASSED`, exit 0
  (byte-identical rebuild 4265c3ae8ec0e5c09a0472e38db6ff1fedbf1f5048c1828904880caa664b8653).
  Commit: `fix(stdlib-fs): read_at no longer throws when close fails — guard closeSync in finally (WP-4.2.3 review blocker)`.
- **Ledger:** WP-4.2.3 → `implemented` (fix round 1).
