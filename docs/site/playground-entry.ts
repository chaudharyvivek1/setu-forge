/** Setu Forge — the playground entry, bundled for the browser by tools/build-playground.mjs.
 *
 * The bundle exposes one object on the page: `window.SetuPlayground`, with
 *
 *   check(source) -> { ok, diagnostics: [{code, severity, title, cause, fix, line, column}] }
 *   run(source)   -> { blocked, code, diagnostics }   // code is the JavaScript the JS backend emits
 *
 * It imports only the parts of the compiler that are free of Node built-ins: the front end
 * (`src/build/pipeline.ts`) and the JavaScript backend (`src/backend/js/emit.ts`). The CLI itself
 * is not imported — it reads files and spawns processes.
 *
 * The diagnostics are the compiler's own Diagnostic objects plus a line and column worked out from
 * the UTF-8 byte span, the same way the CLI's text renderer does it.
 */
import { runFrontEnd } from "../../src/build/pipeline.ts";
import { emitJsModule } from "../../src/backend/js/emit.ts";

export interface PlaygroundDiagnostic {
  code: string;
  severity: string;
  title: string;
  cause: string;
  fix: string;
  line: number;
  column: number;
}

function positionOf(source: string, byteOffset: number): { line: number; column: number } {
  const bytes = new TextEncoder().encode(source);
  const limit = Math.max(0, Math.min(byteOffset, bytes.length));
  const text = new TextDecoder().decode(bytes.subarray(0, limit));
  let line = 1;
  let column = 1;
  for (const ch of text) {
    if (ch === "\n") {
      line += 1;
      column = 1;
    } else {
      column += 1;
    }
  }
  return { line, column };
}

function toPlayground(diagnostic: {
  code: string;
  severity: string;
  title: string;
  cause: string;
  fix: string;
  span: { start: number };
}, source: string): PlaygroundDiagnostic {
  const { line, column } = positionOf(source, diagnostic.span.start);
  return {
    code: diagnostic.code,
    severity: diagnostic.severity,
    title: diagnostic.title,
    cause: diagnostic.cause,
    fix: diagnostic.fix,
    line,
    column,
  };
}

/** Check a program: the whole front end, every diagnostic, like `setuc check`. */
export function check(source: string): { ok: boolean; diagnostics: PlaygroundDiagnostic[] } {
  const front = runFrontEnd(source);
  const diagnostics = front.diagnostics.map((d) => toPlayground(d, source));
  return { ok: diagnostics.every((d) => d.severity !== "error"), diagnostics };
}

/** Build a program for the JavaScript target and report whether the build was blocked. */
export function run(source: string): {
  blocked: boolean;
  code: string;
  diagnostics: PlaygroundDiagnostic[];
} {
  const front = runFrontEnd(source);
  const emitted = emitJsModule(front.hir);
  const all = [...front.diagnostics, ...emitted.diagnostics];
  const blocked =
    front.emissionDiagnostics.some((d) => d.severity === "error") ||
    emitted.diagnostics.some((d) => d.severity === "error");
  return {
    blocked,
    code: blocked ? "" : emitted.code,
    diagnostics: all.map((d) => toPlayground(d, source)),
  };
}
