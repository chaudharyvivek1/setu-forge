#!/usr/bin/env node
/*
 * tools/gen-site-samples.mjs — the emitted sample each target page shows.
 *
 * Runs the built compiler (`dist/src/cli.js`) over one small program per target and writes
 * docs/site/samples.json:
 *
 *   { "<target>": { source: "hello.setu", lines: 387, header: "...", tail: ["...", ...] } }
 *
 * `tail` is the last lines of the emitted file — the module itself, after the runtime shim.
 *
 *   npm run build && node tools/gen-site-samples.mjs
 *
 * The site build reads the file; it does not run the compiler itself.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'dist', 'src', 'cli.js');

const HELLO = `fn add(a: int, b: int) -> int {
  return a + b
}

print(add(2, 3))
`;

/** sql emits a schema and queries, not a program, so it gets its own fixture. */
const SPECIAL = {
  sql: 'tests/fixtures/sql/01-schema.setu',
};

const TARGETS = ['js', 'py', 'ts', 'java', 'go', 'rust', 'cs', 'cpp', 'swift', 'kotlin', 'wasm', 'sql', 'php', 'ruby', 'lua', 'dart', 'zig'];
const TAIL = 14;

const dir = mkdtempSync(path.join(tmpdir(), 'setu-samples-'));
const out = {};
for (const t of TARGETS) {
  const source = SPECIAL[t] ?? 'hello.setu';
  const src = SPECIAL[t] ? path.join(ROOT, SPECIAL[t]) : path.join(dir, 'hello.setu');
  if (!SPECIAL[t]) writeFileSync(src, HELLO);
  const file = path.join(dir, `sample.${t}.out`);
  try {
    execFileSync(process.execPath, [CLI, 'build', src, '--target', t, '--out', file], {
      cwd: ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (e) {
    console.error(`emit failed for ${t}: ${String(e.stderr ?? e.message).split('\n')[0]}`);
    process.exitCode = 1;
    continue;
  }
  const text = readFileSync(file, 'utf8');
  const lines = text.split('\n');
  out[t] = {
    source,
    lines: lines.length,
    header: lines[0] ?? '',
    tail: lines.slice(-TAIL).join('\n').replace(/\n+$/, ''),
  };
}
rmSync(dir, { recursive: true, force: true });
writeFileSync(path.join(ROOT, 'docs', 'site', 'samples.json'), `${JSON.stringify(out, null, 2)}\n`);
console.log(`wrote docs/site/samples.json: ${Object.keys(out).length} targets`);
