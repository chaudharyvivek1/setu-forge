/** Setu compiler — build target selection (WP-046).
 *
 * Plan: WP-046 (build driver and target selection), AGT-0053 (build driver agent: "owns target
 * selection, parallel build and the deterministic output rules"), OVR-008 (the pipeline).
 *
 * This module is the list of targets a build may emit and the parser for a `--target` list. It
 * holds no pipeline and touches no disk, so the CLI (WP-047) and the build driver
 * (`src/build/driver.ts`) share one rule for what a target list means.
 *
 * ## The targets
 *
 * A build emits one or more of the three targets the compiler has a backend for today:
 *
 *     js   src/backend/js/emit.ts   JavaScript (ES2022)
 *     py   src/backend/py/emit.ts   Python 3.12
 *     ts   src/backend/ts/emit.ts   TypeScript
 *
 * The plan's `docs/setu-plan/04-backends/INDEX.md` lists eighteen targets; the other fifteen
 * have no backend in this compiler yet, so they are not targets a build can select. They are
 * rejected like any other unknown name, with the list of the ones that do exist.
 *
 * ## A target list
 *
 * `parseTargetList("js,py")` is the `--target js,py` value: comma-separated, surrounding
 * whitespace allowed, an empty item (a trailing comma, a doubled comma) ignored. The result is
 * deduped and put in the canonical order `js, py, ts`, so `--target ts,js` and `--target js,ts`
 * select the same build and the driver's output never depends on the order the user typed the
 * targets in. That is the determinism rule of AGT-0053 ("the deterministic output rules") at the
 * selection layer.
 *
 * An item that is not a target is an error, not a silent drop: the selection keeps the targets
 * it did understand, and reports the rest as `unknown-target` with the list it expected. A list
 * that names no target at all is the `no-targets` error. The driver emits nothing while a
 * selection error stands, so a typo never produces a partial build.
 *
 * Plan: WP-046. Targets: OVR-008, docs/setu-plan/04-backends/INDEX.md.
 */

/** The targets a build can emit, in the order a build reports them. */
export const BUILD_TARGETS = [
  "js",
  "py",
  "ts",
  "java",
  "go",
  "rust",
  "cs",
  "cpp",
  "swift",
  "kotlin",
  "wasm",
  "sql",
  "php",
  "ruby",
  "lua",
  "dart",
  "zig",
] as const;

/** One target a build can emit. */
export type Target = (typeof BUILD_TARGETS)[number];

/** The file extension of an emitted module for each target. */
const TARGET_EXTENSIONS: Readonly<Record<Target, string>> = Object.freeze({
  js: ".js",
  py: ".py",
  ts: ".ts",
  java: ".java",
  go: ".go",
  rust: ".rs",
  cs: ".cs",
  cpp: ".cpp",
  swift: ".swift",
  kotlin: ".kt",
  wasm: ".wat",
  sql: ".sql",
  php: ".php",
  ruby: ".rb",
  lua: ".lua",
  dart: ".dart",
  zig: ".zig",
});

/** True when `value` names a target a build can emit. */
export function isTarget(value: string): value is Target {
  return (BUILD_TARGETS as readonly string[]).includes(value);
}

/** The file extension of the module an emitted file of `target` is written with. */
export function targetExtension(target: Target): string {
  return TARGET_EXTENSIONS[target];
}

/** One reason a target list was rejected. */
export interface TargetSelectionError {
  /** `unknown-target`: an item is not a target. `no-targets`: the list named none at all. */
  readonly kind: "unknown-target" | "no-targets";
  /** The item that was rejected, or the empty string when the list was empty. */
  readonly value: string;
  /** The targets that could have been named, in canonical order. */
  readonly expected: readonly Target[];
  /** One line a person can read, naming the offending item and the targets that exist. */
  readonly message: string;
}

/** What `parseTargetList` made of a `--target` value. */
export interface TargetSelection {
  /** The selected targets: deduped, in canonical order `js, py, ts`. Empty when `ok` is false. */
  readonly targets: readonly Target[];
  /** One entry per rejected item, in the order the items appeared. */
  readonly errors: readonly TargetSelectionError[];
  /** True when the list named at least one target and every item was a target. */
  readonly ok: boolean;
}

/** The targets a build can emit, spelled the way the messages list them. */
function expectedList(): string {
  return BUILD_TARGETS.join(", ");
}

/** The error for a list that named no target at all. */
function noTargetsError(): TargetSelectionError {
  return {
    kind: "no-targets",
    value: "",
    expected: BUILD_TARGETS,
    message: `no target selected (expected ${expectedList()})`,
  };
}

/** The error for one item that is not a target. */
function unknownTargetError(value: string): TargetSelectionError {
  return {
    kind: "unknown-target",
    value,
    expected: BUILD_TARGETS,
    message: `unknown target '${value}' (expected ${expectedList()})`,
  };
}

/** Parse a target list: `"js,py"`, or the items of repeated `--target` flags.
 *
 * The list is split on commas, each item is trimmed, and empty items are ignored. Every item
 * that is not a target is reported; the selection keeps the targets it understood and orders
 * them canonically. `ok` is false when any item was rejected or when the list named no target,
 * and then `targets` is empty: a selection with an error selects nothing, so a typo in one item
 * never emits a partial build. */
export function parseTargetList(spec: string | readonly string[]): TargetSelection {
  const items = (typeof spec === "string" ? spec.split(",") : [...spec])
    .flatMap((item) => item.split(","))
    .map((item) => item.trim())
    .filter((item) => item !== "");

  const errors: TargetSelectionError[] = [];
  const chosen = new Set<Target>();
  for (const item of items) {
    if (isTarget(item)) chosen.add(item);
    else errors.push(unknownTargetError(item));
  }
  if (items.length === 0) errors.push(noTargetsError());

  if (errors.length > 0) {
    return { targets: [], errors, ok: false };
  }
  return {
    targets: BUILD_TARGETS.filter((target) => chosen.has(target)),
    errors: [],
    ok: true,
  };
}
