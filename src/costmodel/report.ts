/** Setu compiler — the cost model's report: markdown and JSON (WP-105).
 *
 * Two renderers over one `ModuleCost` (`src/costmodel/model.ts`):
 *
 *   `renderCostReport(cost)`  a markdown report: the totals, the top functions, the hot loops and
 *                             one section per function with its blocks and its loops;
 *   `costReportJson(cost)`    the same data as a JSON document, pretty-printed with two spaces.
 *
 * Both are pure functions of the `ModuleCost` they are given. Neither reads a clock, a path, the
 * environment or the filesystem, so two calls over the same module give the same bytes: the report
 * a reviewer diffs is the report the model produced. Every table row is written in the order the
 * model fixed — functions in module order, the top lists by rank, blocks in module order, loops by
 * estimated cost — so a report carries no ordering of its own.
 *
 * Plan: WP-105 ("Cost model in the compiler and the report"), AGT-0058 / perf-agent.
 */

import type { CostWeights, FunctionCost, LoopCost, ModuleCost } from "./model.js";

/** How a trip count reads in the report: the number, or `unknown` when it is not a constant. */
export function formatTripCount(tripCount: number | null): string {
  return tripCount === null ? "unknown" : String(tripCount);
}

/** How a share reads: a percentage with one decimal place. */
export function formatShare(share: number): string {
  return `${(share * 100).toFixed(1)}%`;
}

/** The weights line the report carries, in the order the interface declares them. */
export function formatCostWeights(weights: CostWeights): string {
  const keys: readonly (keyof CostWeights)[] = [
    "value",
    "arithmetic",
    "field",
    "index",
    "stringConcat",
    "allocation",
    "call",
    "control",
    "effect",
    "loopBackEdge",
  ];
  return keys.map((key) => `${key}=${weights[key]}`).join(", ");
}

/** One markdown table row, from its cells. */
function row(cells: readonly (string | number)[]): string {
  return `| ${cells.join(" | ")} |`;
}

/** The markdown table header and its rule. */
function head(cells: readonly string[]): string[] {
  return [row(cells), row(cells.map(() => "---"))];
}

/** One function's section: its totals, its blocks and its loops. */
export function renderFunctionCost(fn: FunctionCost): string {
  const lines: string[] = [];
  lines.push(`### ${fn.index + 1}. \`${fn.name}\``);
  lines.push("");
  lines.push(
    `${fn.blocks} block${fn.blocks === 1 ? "" : "s"}, ${fn.instructions} instruction${
      fn.instructions === 1 ? "" : "s"
    }, static cost ${fn.staticCost}, estimated cost ${fn.estimatedCost}, ${
      fn.loopCount === 0 ? "no loops" : `${fn.loopCount} loop${fn.loopCount === 1 ? "" : "s"}`
    }.`,
  );
  lines.push("");
  lines.push(...head(["Block", "Instructions", "Static", "Loop depth", "Multiplier", "Estimated"]));
  for (const block of fn.blockCosts) {
    lines.push(
      row([block.label, block.instructions, block.cost, block.loopDepth, block.multiplier, block.estimatedCost]),
    );
  }
  lines.push("");
  if (fn.loops.length > 0) {
    lines.push(...head(["Loop", "Header", "Depth", "Body cost", "Trip count", "Estimated", "Back edges"]));
    fn.loops.forEach((loop, position) => {
      lines.push(
        row([
          position + 1,
          loop.header,
          loop.depth,
          loop.bodyCost,
          formatTripCount(loop.tripCount),
          loop.estimatedCost,
          loop.backEdges.map((edge) => `${edge.block}: ${edge.opcode}`).join(", "),
        ]),
      );
    });
    lines.push("");
  }
  return lines.join("\n");
}

/** Render a module's cost report as markdown. */
export function renderCostReport(cost: ModuleCost): string {
  const lines: string[] = [];
  lines.push("# Setu cost model report");
  lines.push("");
  lines.push(`Schema: \`${cost.schema}\`.`);
  lines.push(`Weights: ${formatCostWeights(cost.weights)}.`);
  lines.push(`Top N: ${cost.topN}.`);
  lines.push("");
  lines.push(...head(["Measure", "Value"]));
  lines.push(row(["Functions", cost.functionCount]));
  lines.push(row(["Blocks", cost.blockCount]));
  lines.push(row(["Instructions", cost.instructionCount]));
  lines.push(row(["Loops", cost.loopCount]));
  lines.push(row(["Static cost", cost.staticCost]));
  lines.push(row(["Estimated cost", cost.estimatedCost]));
  lines.push("");

  lines.push(`## Top functions`);
  lines.push("");
  if (cost.topFunctions.length === 0) {
    lines.push("No functions.");
  } else {
    lines.push(...head(["Rank", "Function", "Static", "Estimated", "Share"]));
    for (const fn of cost.topFunctions) {
      lines.push(row([fn.rank, `\`${fn.name}\``, fn.staticCost, fn.estimatedCost, formatShare(fn.share)]));
    }
  }
  lines.push("");

  lines.push(`## Hot loops`);
  lines.push("");
  if (cost.hotLoops.length === 0) {
    lines.push("No loops.");
  } else {
    lines.push(...head(["Rank", "Function", "Header", "Depth", "Body cost", "Trip count", "Estimated"]));
    for (const loop of cost.hotLoops) {
      lines.push(
        row([
          loop.rank,
          `\`${loop.function}\``,
          loop.header,
          loop.depth,
          loop.bodyCost,
          formatTripCount(loop.tripCount),
          loop.estimatedCost,
        ]),
      );
    }
  }
  lines.push("");

  lines.push(`## Functions`);
  lines.push("");
  if (cost.functions.length === 0) {
    lines.push("No functions.");
  } else {
    for (const fn of cost.functions) {
      lines.push(renderFunctionCost(fn));
    }
  }
  return `${lines.join("\n").trimEnd()}\n`;
}

/** Render a module's cost report as JSON: the `ModuleCost` itself, two-space indented, one
 *  trailing newline. The shape is `ModuleCost`, so the schema string is `cost.schema`. */
export function costReportJson(cost: ModuleCost): string {
  return `${JSON.stringify(cost, null, 2)}\n`;
}

/** The one-line summary of a loop, for a caller that wants a line rather than a table. */
export function formatLoopCost(loop: LoopCost): string {
  const trips = loop.tripCount === null ? "unknown trips" : `${loop.tripCount} trips`;
  return `loop ${loop.header} (depth ${loop.depth}): body ${loop.bodyCost}, ${trips}, estimated ${loop.estimatedCost}`;
}
