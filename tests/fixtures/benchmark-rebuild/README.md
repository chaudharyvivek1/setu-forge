# Incremental rebuild benchmark fixtures (WP-067)

Fixtures for `tests/benchmark/rebuild.test.ts`. The benchmark itself generates its project in
memory (`process/benchmark/rebuild.ts`); these files pin what it generates and what it reports, so a
change to the synthetic project, the one-line edit, the counts or the gate is a visible diff
rather than a silent drift.

| File | What it is |
|---|---|
| `module-0007.setu` | `generateModuleSource(7)` — the 8th synthetic module, exactly as the generator writes it (54 lines, one `module` declaration, two constants, a struct, four functions). |
| `module-0007.edited.setu` | `oneLineEdit({ path: "src/m0007.setu", source })` — the same module after the benchmark's one-line edit: `const LIMIT_m0007 = 3` became `const LIMIT_m0007 = 4`. Every other line is byte-identical. |
| `expected-24.json` | `renderRebuildBenchmarkJson(runRebuildBenchmark({ modules: 24, clock }))` for the step clock below: the whole result — the three phase timings, the recomputed/reused counts, the verdict and the sanity flags. |

## The step clock

`expected-24.json` is a golden of the whole result for 24 modules on a scripted clock that reads
one millisecond apart:

```ts
let t = 0n;
const clock = () => {
  const value = t;
  t += 1_000_000n; // 1 ms per read
  return value;
};
```

The benchmark reads the clock exactly twice per timed phase, in the order cold, unchanged, edit,
so each phase is 1 ms and the result is byte-identical on every run. The test compares the run
against this file with `renderRebuildBenchmarkJson`; to regenerate after an intended change, run

```bash
node -e '
import("./dist/process/benchmark/rebuild.js").then((m) => {
  let t = 0n;
  const clock = () => { const v = t; t += 1000000n; return v; };
  process.stdout.write(m.renderRebuildBenchmarkJson(m.runRebuildBenchmark({ modules: 24, clock })));
})' > tests/fixtures/benchmark-rebuild/expected-24.json
```

after `npm run build`.
