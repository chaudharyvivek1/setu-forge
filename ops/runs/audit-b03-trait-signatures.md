# Audit B-03 — the trait impl checker compares the method signature

**When:** 2026-12-27. **Gate:** 2,333 tests (2,327 pass, 6 skipped), VERIFY PASSED.

`trait Show { fn show(x: int) -> int }` accepted an impl whose method was `fn show() -> string`:
`checkImpls` compared method names only.

- `src/traits/table.ts` records each trait and impl method's written signature (parameter names
  and type text, return type); `renderTraitTable` stays name-only.
- `src/traits/resolve.ts`: `checkImpls` compares arity, then each parameter's type, then the
  return type, and reports one diagnostic at the impl's method.
- **Code used: E3011** ("Missing required method for trait", fix: "Add the method with the exact
  signature"). The plan has no code for a signature mismatch; no record was changed and the
  catalogues stay in sync.
- receiver rule: `self`'s type is never compared; a trait parameter typed `Self` or the receiver's
  placeholder type stands for the impl's type, so the existing fixtures (`mut self`, `Self`) stay
  valid.
- new `tests/traits/impl-signature.test.ts` (8 tests): wrong arity, wrong return type, wrong
  parameter type, a matching impl passes, receiver rules, the diagnostic span and record.

Repro now: `setuc check` → `error[E3011]` at `fn show() -> string`, exit 1.

Noted by the sub-agent, not changed: `setuc check` never prints the `detail` a pass attaches
(pre-existing, also affects E4001); `self: Self` is currently E3008 from the name resolver.
