#!/usr/bin/env node
/*
 * tools/build-playground.mjs — bundles the compiler for the browser playground.
 *
 * The playground page (docs/playground.html) loads docs/site/playground.js, an esbuild bundle of
 * docs/site/playground-entry.ts: the front end (src/build/pipeline.ts) and the JavaScript backend
 * (src/backend/js/emit.ts). Both are free of Node built-ins, so they run in a browser as they are.
 *
 *   node tools/build-playground.mjs        # rebuild docs/site/playground.js
 *
 * esbuild is not a dependency of the package: the script uses a local `esbuild` when one is on
 * PATH, otherwise `npx --yes esbuild@0.28.2`. The bundle is committed, so the site build itself
 * needs neither.
 */
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ENTRY = path.join(ROOT, 'docs', 'site', 'playground-entry.ts');
const OUT = path.join(ROOT, 'docs', 'site', 'playground.js');

const args = [
  ENTRY,
  '--bundle',
  '--format=iife',
  '--global-name=SetuPlayground',
  '--minify',
  '--target=es2020',
  `--outfile=${OUT}`,
];

function run(cmd, cmdArgs) {
  execFileSync(cmd, cmdArgs, { cwd: ROOT, stdio: 'inherit' });
}

const local = path.join(ROOT, 'node_modules', '.bin', 'esbuild');
try {
  if (existsSync(local)) run(local, args);
  else run('npx', ['--yes', 'esbuild@0.28.2', ...args]);
} catch (e) {
  console.error(`build-playground: esbuild failed: ${e.message}`);
  process.exit(1);
}
console.log(`wrote ${path.relative(ROOT, OUT)}`);
