# Design principles

**Doc ID:** OVR-003 | **Type:** overview | **Owner:** spec-writer-agent

> Design principles.

Seven rules decide every open question in this plan. When two designs conflict, the
higher rule wins.

1. **One meaning, many targets.** A Setu program has one semantics. A target that cannot
   express it fails at compile time with a named error, never by silently changing
   behaviour.
2. **No silent mistakes.** A construct that can fail must say so in its type: absence is
   Option, failure is Result, side effects are effects. The compiler rejects a program
   that ignores any of them.
3. **Errors are for the agent that reads them.** Every diagnostic has a stable code, a
   cause, a fix and an example. The fix text is written so a model can apply it without
   reading the compiler source.
4. **Tokens are a budget.** The compiler ships a summary form of every module, hashed so
   it can be cached. An agent reads the summary, not the file.
5. **Deterministic by default.** The same source and the same compiler version produce
   byte-identical output. No timestamps, no map iteration order, no random names.
6. **Small core, wide library.** The language has 40 constructs. Everything else lives
   in the standard library, where it can be versioned and replaced.
7. **Escape hatches are visible.** extern, unsafe, reflection and @backend exist. Each
   one is listed by a lint and counted in the module report.

A proposal that breaks a higher rule loses to one that keeps it, even when it is faster
to build.

---

## Related

- [Folder index](INDEX.md)
