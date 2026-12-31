/** Setu compiler — target capability records (upgrade prompt phase 1).
 *
 * What each of the 17 build targets can actually do today, in one place the CLI can print as
 * text or JSON. Every record is evidence-backed:
 *
 *   level "runtime-verified"  the conformance runner compiles and EXECUTES the corpus on it
 *                             (`src/conformance/multi-target.ts` registers js and py)
 *   level "compile-only"      the runner compiles it and judges the compile, never executes
 *                             (ts: node 20 cannot run TypeScript)
 *   level "toolchain-checked" `tools/check-backends.sh` (`.github/workflows/backends.yml`)
 *                             compiles and runs ONE probe fixture with the real toolchain when
 *                             it is on PATH; a single fixture, not a corpus run
 *   level "structural-only"   the emitted text is inspected by tests and no toolchain runs it
 *                             (kotlin, dart, zig)
 *
 * `toolchain` names what a user needs to run the emitted code; `notes` states the limit in
 * words. This module holds data only — no pipeline, no disk.
 */

import { BUILD_TARGETS } from "./targets.js";

/** What a target has been shown to do. */
export type TargetLevel = "runtime-verified" | "compile-only" | "toolchain-checked" | "structural-only";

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
  { id: "java", name: "Java", level: "toolchain-checked", toolchain: "jdk", notes: "one probe fixture compiled and run by tools/check-backends.sh when the jdk is on PATH; structs need the native types option" },
  { id: "go", name: "Go", level: "toolchain-checked", toolchain: "go", notes: "one probe fixture compiled and run by tools/check-backends.sh when go is on PATH" },
  { id: "rust", name: "Rust", level: "toolchain-checked", toolchain: "rustc", notes: "one probe fixture compiled and run by tools/check-backends.sh when rustc is on PATH" },
  { id: "cs", name: "C#", level: "toolchain-checked", toolchain: "dotnet", notes: "one probe fixture compiled and run by tools/check-backends.sh when dotnet is on PATH" },
  { id: "cpp", name: "C++", level: "toolchain-checked", toolchain: "clang++ or g++", notes: "one probe fixture compiled and run by tools/check-backends.sh when clang++ or g++ is on PATH" },
  { id: "swift", name: "Swift", level: "toolchain-checked", toolchain: "swiftc", notes: "one probe fixture compiled and run by tools/check-backends.sh when swiftc is on PATH" },
  { id: "kotlin", name: "Kotlin", level: "structural-only", toolchain: "kotlinc", notes: "structural check of the emitted text only; no toolchain in the CI runner image" },
  { id: "wasm", name: "WebAssembly", level: "toolchain-checked", toolchain: "wat2wasm", notes: "emits 5 of 12 probe features; one fixture assembled and run by tools/check-backends.sh when wat2wasm is on PATH" },
  { id: "sql", name: "SQL", level: "toolchain-checked", toolchain: "sqlite3", notes: "emits 0 of 12 probe features (E9602 / E9604); sqlite3 executes the emitted statements" },
  { id: "php", name: "PHP", level: "toolchain-checked", toolchain: "php", notes: "one probe fixture run by tools/check-backends.sh when php is on PATH" },
  { id: "ruby", name: "Ruby", level: "toolchain-checked", toolchain: "ruby", notes: "one probe fixture run by tools/check-backends.sh when ruby is on PATH" },
  { id: "lua", name: "Lua 5.4", level: "toolchain-checked", toolchain: "lua", notes: "one probe fixture run by tools/check-backends.sh when lua is on PATH" },
  { id: "dart", name: "Dart", level: "structural-only", toolchain: "dart", notes: "structural check of the emitted text only; no toolchain in the CI runner image" },
  { id: "zig", name: "Zig", level: "structural-only", toolchain: "zig", notes: "structural check of the emitted text only; no toolchain in the CI runner image" },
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
