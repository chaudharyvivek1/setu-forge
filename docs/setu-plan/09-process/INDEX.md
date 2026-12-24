# Process and conventions

**Folder:** `09-process` | **Documents:** 30

| Document | Title | Summary |
|---|---|---|
| [Repository layout](repo-layout.md) | Repository layout | The directories of the compiler repo and what belongs in each. |
| [Branching and review](branching.md) | Branching and review | Trunk-based development, one work package per branch, review by one owner. |
| [Commit message style](commit-style.md) | Commit message style | Conventional commits with the work package id in the footer. |
| [Pull request checklist](pr-checklist.md) | Pull request checklist | Tests, docs, diagnostic text, changelog line, link check. |
| [Code review guide](code-review.md) | Code review guide | What a reviewer checks first and what they may leave to CI. |
| [Testing policy](testing-policy.md) | Testing policy | Every pass has a unit test; every backend passes the corpus; every diagnostic has a golden file. |
| [CI pipeline](ci-pipeline.md) | CI pipeline | Build, test, corpus, format check, link check, benchmark, release gate. |
| [Release process](release-process.md) | Release process | Version bump, changelog, artifacts, hashes, announcement. |
| [Versioning and compatibility](versioning.md) | Versioning and compatibility | Semver for the language, the compiler and the standard library separately. |
| [Deprecation policy](deprecation.md) | Deprecation policy | Two minor releases of warning, a migration note, then removal. |
| [Issue triage](issue-triage.md) | Issue triage | Labels, priority, and the one-day response target for crashes. |
| [Bug report template](bug-report-template.md) | Bug report template | What a useful compiler bug report contains, including the SIR dump. |
| [Feature proposal template](feature-proposal.md) | Feature proposal template | The six questions a proposal must answer before an ADR is written. |
| [ADR process](adr-process.md) | ADR process | How a decision is proposed, reviewed, accepted and superseded. |
| [Documentation style guide](docs-style.md) | Documentation style guide | One concept per file, short paragraphs, a link to every related page. |
| [Documentation review](doc-review.md) | Documentation review | Accuracy, links, examples that compile, and the one-line summary at the top. |
| [Diagnostic message style](diagnostic-style.md) | Diagnostic message style | Title, cause, fix, example; the wording rules for each field. |
| [Naming conventions](naming-conventions.md) | Naming conventions | snake_case values, PascalCase types, the reserved prefix rules. |
| [Standard library API design](api-design.md) | Standard library API design | Small modules, explicit errors, no hidden effects, one obvious way. |
| [Standard library deprecation](deprecation-of-stdlib.md) | Standard library deprecation | The process for removing a stdlib item and the compatibility window. |
| [Security policy](security-policy.md) | Security policy | How to report a vulnerability and the response time. |
| [Unsafe and extern review](unsafe-review.md) | Unsafe and extern review | Two reviewers, a safety comment, a test for the invariant. |
| [Benchmark method](benchmark-method.md) | Benchmark method | How the token and performance benchmarks are run and reported. |
| [Sub-agent operating rules](agent-operating-rules.md) | Sub-agent operating rules | One job per agent, a budget, a handoff payload, no silent scope growth. |
| [Agent handoff protocol](agent-handoff.md) | Agent handoff protocol | The payload schema, the acknowledgement and the failure path. |
| [Agent memory and context rules](agent-memory.md) | Agent memory and context rules | What is stored, what is retrieved, what is never stored. |
| [Agent budget policy](agent-budget.md) | Agent budget policy | Default budgets per role and the escalation path. |
| [Agent patch review gate](agent-review-gate.md) | Agent patch review gate | An AST diff, a test or a contract, and a lint clean run. |
| [Incident process](incident-process.md) | Incident process | Severity levels, the owner, the postmortem within five days. |
| [Document index rule](docs-index-rule.md) | Document index rule | Every folder has an INDEX.md generated from the file headers. |

---

[Back to the master index](../INDEX.md)
