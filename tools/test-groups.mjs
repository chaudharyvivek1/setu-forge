#!/usr/bin/env node
/**
 * tools/test-groups.mjs — run one group of the test suite instead of all of it.
 *
 * The suite is ~2,300 tests in ~60 folders under `tests/`. Each folder is a group; the test
 * files directly under `tests/` are the `root` group. Groups are read from the directory, so a
 * new folder under `tests/` is a group the moment it has a `*.test.ts` file.
 *
 *   node tools/test-groups.mjs --list          # every group, its files and its test count
 *   node tools/test-groups.mjs --list --json   # the same as JSON
 *   node tools/test-groups.mjs typecheck       # run one group  (node --test dist/tests/typecheck)
 *   node tools/test-groups.mjs typecheck cli   # run several groups
 *   node tools/test-groups.mjs --all           # the whole suite (same as npm test)
 *
 * Needs `npm run build` first: the tests run from `dist/tests/`. Exit code is the test run's.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TESTS = join(ROOT, 'tests');

/** Every `*.test.ts` under a folder, recursively. */
function testFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const abs = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...testFiles(abs));
    else if (entry.isFile() && entry.name.endsWith('.test.ts')) out.push(abs);
  }
  return out;
}

/** The groups: one per top-level folder of tests/ that holds a test file, plus `root`. */
export function readGroups(testsDir = TESTS) {
  const groups = [];
  const rootFiles = readdirSync(testsDir, { withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith('.test.ts'))
    .map((e) => join(testsDir, e.name));
  if (rootFiles.length > 0) groups.push({ name: 'root', files: rootFiles });
  for (const entry of readdirSync(testsDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory()) continue;
    const abs = join(testsDir, entry.name);
    if (!statSync(abs).isDirectory()) continue;
    const files = testFiles(abs);
    if (files.length > 0) groups.push({ name: entry.name, files });
  }
  return groups;
}

/** How many `test(` / `t.test(` calls a file has — a fast count for the listing, not a runner. */
function declaredTests(file) {
  let count = 0;
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (/(^|\s)(t\.)?test\s*\(/.test(line)) count += 1;
  }
  return count;
}

export function groupSummary(groups) {
  return groups.map((g) => ({
    name: g.name,
    files: g.files.length,
    declaredTests: g.files.reduce((sum, f) => sum + declaredTests(f), 0),
    run: `node tools/test-groups.mjs ${g.name}`,
    dist: relative(ROOT, join(ROOT, 'dist', 'tests', g.name)).split('\\').join('/'),
  }));
}

function printTable(rows) {
  const w = Math.max(6, ...rows.map((r) => r.name.length));
  console.log(`${'group'.padEnd(w)}  ${'files'.padStart(5)}  ${'tests'.padStart(5)}  run`);
  for (const r of rows) {
    console.log(`${r.name.padEnd(w)}  ${String(r.files).padStart(5)}  ${String(r.declaredTests).padStart(5)}  ${r.run}`);
  }
  const total = rows.reduce((s, r) => s + r.declaredTests, 0);
  const files = rows.reduce((s, r) => s + r.files, 0);
  console.log(`\n${rows.length} groups, ${files} test files, ~${total} tests`);
}

function runGroups(names, groups) {
  const byName = new Map(groups.map((g) => [g.name, g]));
  const unknown = names.filter((n) => !byName.has(n));
  if (unknown.length > 0) {
    console.error(`test-groups: unknown group(s): ${unknown.join(', ')}`);
    console.error(`known: ${groups.map((g) => g.name).join(', ')}`);
    return 2;
  }
  let code = 0;
  for (const name of names) {
    const dir = join(ROOT, 'dist', 'tests', name === 'root' ? '' : name);
    console.log(`\n== group ${name}: node --test ${relative(ROOT, dir) || 'dist/tests'} ==`);
    const r = spawnSync(process.execPath, ['--test', dir], { stdio: 'inherit' });
    if (r.status !== 0) code = r.status ?? 1;
  }
  return code;
}

function main(argv) {
  const groups = readGroups();
  const args = argv.filter((a) => a !== '--');
  if (args.includes('--help') || args.includes('-h') || args.length === 0) {
    console.log(
      'usage: node tools/test-groups.mjs --list [--json] | <group> [<group>...] | --all\n' +
        `groups: ${groups.map((g) => g.name).join(', ')}`,
    );
    return 0;
  }
  if (args.includes('--list')) {
    const rows = groupSummary(groups);
    if (args.includes('--json')) console.log(JSON.stringify(rows, null, 2));
    else printTable(rows);
    return 0;
  }
  if (args.includes('--all')) return runGroups(groups.map((g) => g.name), groups);
  return runGroups(args, groups);
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) {
  process.exit(main(process.argv.slice(2)));
}
