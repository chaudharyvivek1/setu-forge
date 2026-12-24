# Non-goals: what Setu will not do

**Doc ID:** OVR-005 | **Type:** overview | **Owner:** spec-writer-agent

> Non-goals: what Setu will not do.

Stating these plainly keeps the roadmap honest and stops scope creep.

- **Setu will not guarantee a correct program.** The compiler proves types, effects,
  exhaustiveness and contracts. It cannot prove that the code does what the user wanted.
  Verification beyond that needs tests and, for critical modules, a proof assistant.
- **Setu will not be a source-to-source translator for existing code.** It compiles Setu
  to other languages. It does not import a JavaScript codebase and rewrite it as Setu.
- **Setu will not promise identical performance across targets.** Each backend has a cost
  model, and the plan publishes the measured ratios instead of claiming parity.
- **Setu will not support every language.** Eighteen targets are planned. A new target is
  added only when a conformance run passes and a maintainer owns it.
- **Setu will not hide its escape hatches.** extern, unsafe and @backend stay visible and
  are counted in every report.
- **Setu will not be a model or a runtime for models.** It compiles agent code and calls
  a runtime API; it does not host the model.
- **Setu will not replace the target toolchains.** It emits source that the target's own
  compiler builds and tests.

---

## Related

- [Folder index](INDEX.md)
