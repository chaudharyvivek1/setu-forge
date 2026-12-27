# Risk register

**Commit:** `479e515`. Severity × likelihood → impact. Owner: the repository owner
(Vivek Chaudhary) for all rows.

| # | Risk | Severity | Likelihood | Impact | Mitigation |
|---|---|---|---|---|---|
| R-1 | **A silent mistake passes `setuc check`** — exhaustiveness (A-01), ownership and concurrency (A-06) are wired now; the trait and contract checks are still libraries the CLI never calls (A-3) | Medium | Reduced | a wrong program compiles and runs; the product's core promise ("no silent mistakes") does not hold for these checks | wire the exhaustiveness checker first (A-01), then the rest one per package; a corpus case per check |
| R-2 | **Two pipelines drift** — fixed by A-02 (one driver, `runFrontEnd`) | Low | Low | a check added to one is missing from the other; tests pass while the CLI behaves differently | one driver, imported by both (A-02) |
| R-3 | **Version drift** — fixed by A-03 (the version is read from `package.json`) | Low | Low | a user cannot tell which build they run; a bug report is misleading | one source of truth + a test |
| R-4 | **The benchmark claim is not met** — 55 % against five measured figures (43.6 %, 78.6 %, −96.6 %, 19.2 %, 52.5 %) | Medium | Certain | an unmet public claim; the report states it honestly | keep the claim labelled as the target; a real-port benchmark (A-07) |
| R-5 | **12 backends emit code that is only probed as text** — 3 (kotlin, dart, zig) never compiled; the other 11 now get 3 probes each (A-08) | Medium | Reduced | an emitter bug ships; only one program per backend is compiled in CI | grow the probe set (corpus per backend) |
| R-6 | **The npm tarball ships the ledger and the fleet registry** — fixed by A-04 | Low | Low | 10.2 MB unpacked, internal artefacts exposed to users | trim `files` (A-04) |
| R-7 | **No multi-module end-to-end corpus** (A-10) | Medium | Medium | the `import` path can regress unseen | a 5-case multi-module corpus (A-07) |
| R-8 | **The agent runtime is a library, not a shipped runtime** — a user reading the README may believe tools execute | Medium | Medium | a security expectation is set that the code does not meet | describe as a library; a `setuc agent` path or a clear label (A-09) |
| R-9 | **185 catalogue pages are marked not implemented** | Low | Certain | a reader may cite a code the compiler does not emit | the page says "Not implemented in this compiler" at the top |
| R-10 | **The standard library (63 modules) does not exist** | Medium | Certain | a program cannot read a file, do HTTP or parse JSON | README says so; stdlib work is its own phase |

No credential, secret or network call exists in `src/`; the CI workflows run only on the
repository's own code.
