# Setu Forge - the plan and its documents

Setu Forge is the project: the Setu language and the setuc compiler. Setu is a language for AI agents: one source, eighteen targets, structured
diagnostics, a compact summary form, and a fleet of sub-agents that keeps a long task clean.

This folder is the full documentation set behind the master plan (the PDF).

- Start at [INDEX.md](INDEX.md).
- 2210 files in 17 folders: 2191 content pages plus 17 folder indexes, the master index and this README.
- Every document has exactly one owner agent (see 05-agents).
- Every folder has an INDEX.md; every page links to its neighbours and back to its index.

## Folder map

| Folder | Contents |
|---|---|
| 00-overview | Vision, problem, principles, architecture, roadmap, risks, cost, FAQ, long-task problem, fleet |
| 01-language | Reference (one page per construct, with pitfalls) and grammar |
| 02-compiler | Passes, 320 diagnostics with family guides, SIR instructions, optimisations |
| 03-stdlib | Standard library modules with effects and complexity |
| 04-backends | Target backends with feature matrices |
| 05-agents | The sub-agent fleet: role agents, group leads, one owner per document |
| 06-verification | 60 verification claims and their evidence |
| 07-engineering | 90 ADRs and 150 work packages |
| 08-testing | 70 test areas |
| 09-process | Process and conventions |
| 10-research | Research notes |
| 11-long-tasks | Long-task reliability: mistake taxonomy, ledger, checkpoints, gates, benchmark |

## Status

Draft v0.2. Generated from one data source; counts on every index page are computed, not typed.
