# Per-target performance benchmark fixtures (WP-104)

The fixed program set of the per-target performance benchmark
([`process/benchmark/perf.ts`](../../../process/benchmark/perf.ts)) as readable Setu files, plus the line
each one prints.

| File | What it is |
|---|---|
| `loop-sum.setu` | the loop program: a `while` loop over 20,000,000 integers, summed |
| `recursive-fib.setu` | the recursion program: naive double recursion, `fib(30)` |
| `string-build.setu` | the string program: 100,000 concatenations, then 200,000 indexed character tests |
| `expected.json` | the manifest: one entry per program with its id, kind, title, file and the one line it prints |

The benchmark holds the same three sources as text inside `PERF_PROGRAMS`, so the module can run
without reading a fixture directory. `tests/benchmark/perf.test.ts` holds the two copies to the
same bytes: edit the program in `process/benchmark/perf.ts`, copy it here, and the test passes again.
A program whose printed line is not its `expectedOutput` is a failed run, not a measurement.
