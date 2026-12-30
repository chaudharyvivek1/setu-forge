/** Setu compiler — target capability records (upgrade prompt phase 1).
 *
 * What each of the 17 build targets can actually do today, in one place the CLI can print as
 * text or JSON. Every record is evidence-backed:
 *
 *   level "runtime-verified"  the conformance runner compiles and EXECUTES the corpus on it
 *                             (`src/conformance/multi-target.ts` registers js and py)
 *   level "compile-only"      the runner compiles it and judges the compile, never executes
 *                             (ts: node 20 cannot run TypeScript)
 *   level "emits-only"        an emitter exists and the generated feature matrix
 *                             (docs/backends/feature-matrix.md) shows probes that emit;
 *                             no execution evidence
 *
 * `toolchain` names what a user needs to run the emitted code; `notes` states the limit in
 * words. This module holds data only — no pipeline, no disk.
 */

import { BUILD_TARGETS } from "./targets.js";

/** What a target has been shown to do. */
export type TargetLevel = "runtime-verified" | "compile-only" | "emits-only";

/** One target's capability record. */
export interface TargetCapability {
  /** The id `--target` accepts. */
  readonly id: string;
  /** The language the target emits. */
  readonly name: string;
  /** How far the conformance evidence goes. */
  readonly level: TargetLevel;
  /** What runs the emitted code, or "none" when nothing does. */
  readonly toolchain: string;
  /** One line on the evidence and the limit. */
  readonly notes: string;
}

/** Every build target, in the order `setuc build --target` lists them. */
export const TARGET_CAPABILITIES: readonly TargetCapability[] = [
  { id: "js", name: "JavaScript", level: "runtime-verified", toolchain: "node", notes: "the conformance runner compiles and runs the corpus under node" },
  { id: "py", name: "Python 3", level: "runtime-verified", toolchain: "python3", notes: "the conformance runner runs it when python3 is on PATH" },
  { id: "ts", name: "TypeScript", level: "compile-only", toolchain: "none", notes: "compiled and judged, never executed (node 20 cannot run TypeScript)" },
  { id: "java", name: "Java", level: "emits-only", toolchain: "jdk", notes: "no runtime conformance run; structs need the native types option" },
  { id: "go", name: "Go", level: "emits-only", toolchain: "go", notes: "no runtime conformance run" },
  { id: "rust", name: "Rust", level: "emits-only", toolchain: "rustc", notes: "no runtime conformance run" },
  { id: "cs", name: "C#", level: "emits-only", toolchain: "dotnet", notes: "no runtime conformance run" },
  { id: "cpp", name: "C++", level: "emits-only", toolchain: "clang++ or g++", notes: "no runtime conformance run" },
  { id: "swift", name: "Swift", level: "emits-only", toolchain: "swiftc", notes: "no runtime conformance run" },
  { id: "kotlin", name: "Kotlin", level: "emits-only", toolchain: "kotlinc", notes: "no runtime conformance run" },
  { id: "wasm", name: "WebAssembly", level: "emits-only", toolchain: "wasm-ld", notes: "emits 5 of 12 probe features; no runtime conformance run" },
  { id: "sql", name: "SQL", level: "emits-only", toolchain: "none", notes: "emits 0 of 12 probe features (E9602 / E9604); no runtime conformance run" },
  { id: "php", name: "PHP", level: "emits-only", toolchain: "php", notes: "no runtime conformance run" },
  { id: "ruby", name: "Ruby", level: "emits-only", toolchain: "ruby", notes: "no runtime conformance run" },
  { id: "lua", name: "Lua 5.4", level: "emits-only", toolchain: "lua", notes: "no runtime conformance run" },
  { id: "dart", name: "Dart", level: "emits-only", toolchain: "dart", notes: "no runtime conformance run" },
  { id: "zig", name: "Zig", level: "emits-only", toolchain: "zig", notes: "no runtime conformance run" },
];

/** The capability record of one target id, or undefined for an unknown id. */
export function capabilityOf(id: string): TargetCapability | undefined {
  return TARGET_CAPABILITIES.find((cap) => cap.id === id);
}

/** The capability records in `BUILD_TARGETS` order, so the two lists cannot drift silently. */
export function orderedCapabilities(): readonly TargetCapability[] {
  return BUILD_TARGETS.map((id) => capabilityOf(id)).filter((cap): cap is TargetCapability => cap !== undefined);
}

/** The text form: one aligned line per target. */
export function renderCapabilitiesText(caps: readonly TargetCapability[] = orderedCapabilities()): string {
  const width = Math.max(...caps.map((cap) => cap.id.length));
  const level = Math.max(...caps.map((cap) => cap.level.length));
  return (
    caps
      .map((cap) => `${cap.id.padEnd(width)}  ${cap.level.padEnd(level)}  ${cap.toolchain.padEnd(12)}  ${cap.name} — ${cap.notes}`)
      .join("\n") + "\n"
  );
}

/** The JSON form: one versioned document. */
export function renderCapabilitiesJson(caps: readonly TargetCapability[] = orderedCapabilities()): string {
  return (
    JSON.stringify(
      {
        schemaVersion: 1,
        count: caps.length,
        targets: caps.map((cap) => ({
          id: cap.id,
          name: cap.name,
          level: cap.level,
          toolchain: cap.toolchain,
          notes: cap.notes,
        })),
      },
      null,
      2,
    ) + "\n"
  );
}
