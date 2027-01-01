# bug-fix — round 037

Lane: bug-fix (`ops/lanes/bugfix.md`). Branch: `ai/phase-4-5` @ cd89e98c, two packages in
`needs-fix` from the round-036 review.

## WP-5.2.1 — Pool

- **Finding (blocker):** `src/stdlib/sync/pool.ts:219` — a worker did not serialize its tasks:
  one module-level `current` job was overwritten by the next `run` message, so a
  promise-returning task's value was lost and its join reported a timeout.
- **Fix (77b916a7, fix round 3):** the worker body keeps a per-worker promise `queue`
  (`queue = queue.then(...)`) so each task starts only after the previous one has settled and
  posted its reply; `report(job, message)` takes the job explicitly instead of reading
  `current`; `current` is kept only for the uncaught/exit death report. Added
  `pool: a worker serializes promise-returning tasks and each join returns its own value`
  (two promise-returning tasks on `Pool.new(1)`, both joins return their own value).
- **Gate:** `bash tools/verify.sh` -> exit 0 (VERIFY PASSED).
- **Verdict:** fixed; status -> `implemented`.

## WP-5.2.4 — Thread-count flag

- **Finding (blocker):** `src/cli.ts:1143` with `:375-378` — `-t N` was recorded in the CLI
  process only; `runNode` spawned the program in a child node process with no env/argv carrying
  the count.
- **Fix (b7f005fc, fix round 2):** `runNode` passes `env: { ...process.env, SETU_THREAD_COUNT:
  String(activeThreadCount()) }` to the child; `activeThreadCount()` in `threads.ts` reads
  `SETU_THREAD_COUNT` back (when no flag was set in this process, and when the value passes
  `parseThreadCount`) before falling back to `defaultPoolSize()`. Added
  `thread flag: -t N reaches the child process the program runs in` (real `defaultIo.runNode`
  on a temp module printing the variable -> "3").
- **Gate:** `bash tools/verify.sh` -> exit 0 (VERIFY PASSED).
- **Verdict:** fixed; status -> `implemented`.

## WP-5.3.4 — Benchmark page

- **Finding (blocker):** `tools/gen-scaling-benchmark.mjs:68-72` — the `--out` guard failed open
  when `--out` was the last argument: `args[outFlag + 1] ?? ""` resolved to the cwd, so
  `--render --out` wrote `matmul-scaling.md` into the cwd and exited 0.
- **Fix (370de939, fix round 1):** the guard now also fires when `outFlag + 1 >= args.length` or
  the next token is blank (`trim() === ""`) or starts with `--`; exits 1 with the existing
  `--out needs a directory` message. Reproduced: `--render --out` from a scratch dir -> exit 1,
  no file written; `--render --out ""` -> exit 1; `--check` -> exit 0.
- **Gate:** `bash tools/verify.sh` -> exit 0 (VERIFY PASSED, 22 checks ok, determinism
  2a351e1f…).
- **Verdict:** fixed; status -> `implemented`. Nits not addressed (not blocking).
