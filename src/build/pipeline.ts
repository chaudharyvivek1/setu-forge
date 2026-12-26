/** Setu compiler — the front end a build runs once per module (WP-046).
 *
 * Plan: OVR-008 (the pipeline), WP-046 (build driver and target selection).
 *
 * `runFrontEnd(source)` is the part of the pipeline that is the same for every target: lex, parse,
 * CST to AST, name resolution, type check, effect check, and the lowering to HIR. The build
 * driver runs it **once per module** and then emits each selected target from the same HIR, which
 * is the difference between a build of three targets and three separate compiles.
 *
 * The pass order is the one `src/cli.ts` runs for a single target (`emitSource`), and the split
 * into emission and analysis diagnostics is the one `src/cli.ts` documents:
 *
 *   - *emission* — lex, parse, CST to AST, HIR lowering. An error here means there is no module
 *     to emit, so the driver writes no file for the module on any target.
 *   - *analysis* — name resolution (E30xx), the type checker (E40xx), the effect check (E50xx).
 *     They report on a module the backends can already emit, so an analysis error is reported and
 *     counted but does not block the build. The type checker of this build is still incomplete
 *     against the language, so a build that refused to emit on an analysis error would refuse
 *     programs the backends handle.
 *
 * This module does not import `src/cli.ts`: the driver is below the command surface, and the CLI
 * (WP-047) is free to change without changing what a build means. The pass order is the contract
 * the two share, and `tests/build/driver.test.ts` holds the driver to it.
 */

import { checkEffects } from "../effects/check.js";
import { checkExhaustiveness } from "../exhaustiveness/check.js";
import { checkOwnership } from "../ownership/check.js";
import { checkConcurrency, modelFromSource } from "../concurrency/check.js";
import type { SourceFile } from "../frontend/ast.js";
import { lower as lowerCstToAst } from "../frontend/cst-to-ast.js";
import { lex } from "../frontend/lexer.js";
import { resolveNames } from "../frontend/name-resolution.js";
import { parse } from "../frontend/parser.js";
import type { Diagnostic } from "../frontend/token.js";
import type { HirModule } from "../hir/hir.js";
import { lowerAst } from "../hir/lower.js";
import { checkExpressions } from "../typecheck/check.js";
import { checkDeclarations } from "../typecheck/decls.js";
import { compareTypeCheckDiagnostics } from "../typecheck/diagnostics.js";

/** The result of the front end over one module's source text. */
export interface FrontEndResult {
  /** The lowered file: the AST every analysis pass ran on. */
  readonly ast: SourceFile;
  /** The HIR the target backends emit from. */
  readonly hir: HirModule;
  /** Every front-end diagnostic, in pass order: lex, parse, CST to AST, name resolution, type
   *  check, effects, HIR lowering. */
  readonly diagnostics: readonly Diagnostic[];
  /** The diagnostics of the passes that decide whether the module can be emitted: lex, parse,
   *  CST to AST and HIR lowering. */
  readonly emissionDiagnostics: readonly Diagnostic[];
  /** The diagnostics of the analysis passes: name resolution, type check, effects. */
  readonly analysisDiagnostics: readonly Diagnostic[];
  /** True when an emission pass reported an error: there is no module to emit. */
  readonly blocked: boolean;
}

/** Run the whole front end over one module's source text, once, for every target.
 *
 * Every pass runs on what the one before it produced, so the result holds the whole cascade in
 * pass order. The function is pure: the same source text gives the same result, every time. */
export function runFrontEnd(source: string): FrontEndResult {
  const lexed = lex(source);
  const parsed = parse(lexed.tokens);
  const lowered = lowerCstToAst(parsed.tree);

  const resolution = resolveNames(lowered.ast);
  const declarations = checkDeclarations(resolution.ast, resolution);
  const expressions = checkExpressions(resolution.ast, resolution);
  const typeCheck = [...declarations.diagnostics, ...expressions.diagnostics].sort(
    compareTypeCheckDiagnostics,
  );
  const effects = checkEffects(resolution.ast, { resolution });
  const exhaustiveness = checkExhaustiveness(resolution.ast, expressions.types);
  const ownership = checkOwnership(resolution.ast, { resolution });
  const concurrency = checkConcurrency(modelFromSource(source, { ast: resolution.ast }));

  const hir = lowerAst(lowered.ast);

  const emissionDiagnostics: Diagnostic[] = [
    ...lexed.diagnostics,
    ...parsed.diagnostics,
    ...lowered.diagnostics,
    ...hir.diagnostics,
  ];
  const analysisDiagnostics: Diagnostic[] = [
    ...resolution.diagnostics,
    ...typeCheck,
    ...exhaustiveness.diagnostics,
    ...ownership.diagnostics,
    ...concurrency.diagnostics,
    ...effects.diagnostics,
  ];
  const diagnostics: Diagnostic[] = [...emissionDiagnostics, ...analysisDiagnostics];
  return {
    ast: lowered.ast,
    hir: hir.hir,
    diagnostics,
    emissionDiagnostics,
    analysisDiagnostics,
    blocked: countErrors(emissionDiagnostics) > 0,
  };
}

/** How many of `diagnostics` are errors. */
export function countErrors(diagnostics: readonly Diagnostic[]): number {
  let errors = 0;
  for (const diagnostic of diagnostics) if (diagnostic.severity === "error") errors += 1;
  return errors;
}
