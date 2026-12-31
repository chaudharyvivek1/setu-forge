# Deployment

## What the job needs

- an artifact to ship: a binary, a bundle, a container image
- reproducible builds
- configuration and secrets kept out of the source
- health checks, rollbacks, logs

## How the mainstream stacks do it

- Compiled languages ship a binary (Go, Rust, C++, Zig, C#) or a runtime image (JVM, .NET).
- Interpreted languages ship the interpreter plus the source (Python, Ruby, PHP, JavaScript).
- Containers (Docker) and orchestrators (Kubernetes) are the common denominator; serverless for
  small functions.

## Where Setu stands

- `setuc build file.setu --target <id>` emits source for the target; the target's own toolchain
  builds and ships it. Setu has no deploy command, no container recipe and no config format.
- The compiler itself is a Node package (`npm install -g setuc`); its own release uses
  `tools/gen-release-artifacts.mjs` for the manifest and hashes.
- Determinism is a stated rule: the same source gives byte-identical output (the gate checks a
  double build).

## What it would take

- a project manifest (`setu.toml` is named in the plan, not implemented)
- a build that produces a deployable artifact per target
- an environment/config story with secrets kept out of the source

## See also

- [Compare](../compare-index.html) · [Capabilities](../capabilities.html) ·
  [Backend feature matrix](../backends-feature-matrix.html)
