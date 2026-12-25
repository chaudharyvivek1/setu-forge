# Security Policy

## Supported versions

Only the `main` branch is supported. There are no released versions yet.

## Reporting a vulnerability

Please do **not** open a public issue for a security problem.

Email **vivekchaudhary.b@gmail.com** with:

- what the problem is and where (file, command, or diagnostic code),
- how to reproduce it (a small `.setu` input if the compiler is involved),
- what you think the impact is.

You can expect an acknowledgement within 72 hours and an assessment within a week.

## Scope

In scope:

- the `setuc` compiler in `src/` (wrong output, a crash, a diagnostic that hides an error,
  a check that can be bypassed),
- the tools in `tools/` and the CI workflow,
- the conformance corpus and fixtures.

Out of scope:

- the plan documents in `docs/setu-plan/` (they are specification text, not code),
- anything that requires write access to the repository.
