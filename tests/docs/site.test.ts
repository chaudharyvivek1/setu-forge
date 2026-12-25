/** WP-106 acceptance test — `docs: site generator and link check`.
 *
 * Plan: `docs/setu-plan/07-engineering/workpackages/WP-106.md` — "Docs site generator and link
 * check in CI", with the acceptance rule that the change has a test that fails before it and
 * passes after it.
 *
 * The tool under test is `tools/gen-docs-site.mjs` and the gate step it adds is the
 * `docs site` step of `tools/verify.sh`. What this test holds:
 *
 *   1. **the check passes on this repository** — `--check` exits 0 and reports no broken link;
 *   2. **the site is built from the documentation folders** — a build into a scratch directory
 *      writes `index.html`, one page per Markdown file of `docs/guides`, `docs/diagnostics`,
 *      `docs/backends`, `docs/benchmark` and `docs/fleet`, and nothing for `docs/setu-plan`;
 *   3. **the index is the folder table** — one row per folder with that folder's page count and
 *      a working link to its start page; and every page carries the nav;
 *   4. **the links resolve** — the test walks the built HTML itself, resolves every relative
 *      `href`/`src` against the page it is on, and requires the target file to exist. A link to
 *      a plan page leaves the site as a GitHub URL, so it is not a relative link at all;
 *   5. **`--check` is a gate** — in a scratch tree with a link to a page that is not there, the
 *      check exits 1 and names the broken link, while the same tree without it exits 0.
 *
 * The test runs the generator as a child process (as the gate does) and takes under a second:
 * the generator has no dependencies and reads the pages once.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, posix, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

/** The compiled test runs from `dist/tests/docs`, so the repository root is three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(here, "..", "..", "..");
const GENERATOR = join(ROOT, "tools", "gen-docs-site.mjs");

/** The folders the site covers. `docs/setu-plan` is not one of them. */
const FOLDERS = ["guides", "diagnostics", "backends", "benchmark", "fleet"] as const;

/** The result of one run of the generator. */
interface Run {
  status: number;
  stdout: string;
  stderr: string;
}

/** Run the generator with `args` from the repository root. */
function run(args: string[]): Run {
  const result = spawnSync(process.execPath, [GENERATOR, ...args], { cwd: ROOT, encoding: "utf8" });
  return { status: result.status ?? -1, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

/** Every `.html` file under `dir`, as site-relative posix paths. */
function htmlFiles(dir: string, prefix = ""): string[] {
  const found: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name);
    const site = prefix === "" ? name : `${prefix}/${name}`;
    if (statSync(full).isDirectory()) found.push(...htmlFiles(full, site));
    else if (name.endsWith(".html")) found.push(site);
  }
  return found;
}

/** The Markdown files of one documentation folder, as names. */
function markdownOf(folder: string): string[] {
  return readdirSync(join(ROOT, "docs", folder))
    .filter((name) => name.endsWith(".md"))
    .sort();
}

/** A scratch directory, removed when `cleanup` runs. */
function scratch(prefix: string): { dir: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

test("docs: site generator and link check", () => {
  // 1. The check passes on this repository.
  const check = run(["--check"]);
  assert.equal(check.status, 0, `--check failed:\n${check.stderr}`);
  assert.match(check.stdout, /docs site check: \d+ pages, \d+ links, 0 broken/);

  // 2. A build writes the index and one page per Markdown file, and nothing for the plan.
  const site = scratch("setu-docs-site-");
  try {
    const build = run(["--out", site.dir]);
    assert.equal(build.status, 0, `build failed:\n${build.stderr}`);
    assert.ok(existsSync(join(site.dir, "index.html")), "index.html was not written");

    /** The site path each built page must have. */
    const expected: string[] = ["README.html"];
    for (const folder of FOLDERS) {
      const names = markdownOf(folder);
      assert.ok(names.length > 0, `docs/${folder} has no Markdown page`);
      for (const name of names) expected.push(`${folder}/${name.slice(0, -3)}.html`);
    }
    for (const page of expected) {
      assert.ok(existsSync(join(site.dir, ...page.split("/"))), `${page} was not built`);
    }
    const built = htmlFiles(site.dir);
    assert.equal(
      built.length,
      expected.length + 1,
      `the site holds ${built.length} pages; expected ${expected.length} doc pages and the index`,
    );
    assert.ok(!existsSync(join(site.dir, "setu-plan")), "docs/setu-plan must not be built into the site");
    for (const page of built) {
      assert.ok(!page.includes("setu-plan"), `${page} is a plan page; the plan is not part of the site`);
    }

    // 3. The index is the folder table: a row per folder, its page count, its start page.
    const index = readFileSync(join(site.dir, "index.html"), "utf8");
    for (const folder of FOLDERS) {
      const count = markdownOf(folder).length;
      assert.ok(
        index.includes(`<code>docs/${folder}/</code></td><td>${count}</td>`),
        `the index has no row for docs/${folder} with ${count} pages`,
      );
      assert.ok(index.includes(`href="${folder}/README.html"`), `the index does not link the start page of ${folder}`);
    }

    // Every page carries the nav, with a link back to the index.
    for (const page of built) {
      const html = readFileSync(join(site.dir, ...page.split("/")), "utf8");
      const depth = page.split("/").length - 1;
      assert.ok(html.includes('class="site-nav"'), `${page} has no nav`);
      assert.ok(html.includes(`href="${"../".repeat(depth)}index.html"`), `${page} has no link to the index`);
      assert.ok(html.includes('aria-current="page"'), `${page} does not mark itself in the nav`);
    }

    // 4. The links resolve: walk the built HTML, resolve every relative href/src, require the
    //    target file. This is the test's own walk, not the generator's check.
    let checked = 0;
    for (const page of built) {
      const html = readFileSync(join(site.dir, ...page.split("/")), "utf8");
      const scan = html.replace(/<pre[\s\S]*?<\/pre>/g, "");
      for (const match of scan.matchAll(/\s(href|src)="([^"]*)"/g)) {
        const href = (match[2] ?? "").replace(/&amp;/g, "&");
        if (/^(https?:|mailto:|tel:|data:)/i.test(href)) continue;
        if (href.startsWith("#")) continue;
        const pathPart = href.split("#")[0] ?? "";
        if (pathPart === "") continue;
        const target = posix.normalize(posix.join(posix.dirname(page), pathPart));
        assert.ok(!target.startsWith(".."), `${page}: ${href} leaves the site`);
        assert.ok(existsSync(join(site.dir, ...target.split("/"))), `${page}: ${href} does not resolve`);
        checked += 1;
      }
    }
    assert.ok(checked > 100, `only ${checked} relative links were walked`);

    // A link to a plan page leaves the site as a GitHub URL rather than a relative link.
    const pitfalls = readFileSync(join(site.dir, "guides", "pitfalls.html"), "utf8");
    assert.match(
      pitfalls,
      /href="https:\/\/github\.com\/[^"]*\/blob\/[^"]*docs\/setu-plan\/07-engineering\/workpackages\/WP-140\.md"/,
      "the owner link to the plan page is not a GitHub URL",
    );
  } finally {
    site.cleanup();
  }

  // 5. `--check` fails on a broken link in a scratch tree, and passes without it.
  const tree = scratch("setu-docs-tree-");
  try {
    mkdirSync(join(tree.dir, "docs", "guides"), { recursive: true });
    const page = (body: string): string => `# Guides\n\n${body}\n`;
    writeFileSync(join(tree.dir, "docs", "guides", "README.md"), page("Read the [pitfalls](pitfalls.md)."));
    writeFileSync(join(tree.dir, "docs", "guides", "pitfalls.md"), page("Back to the [index](README.md)."));

    const clean = run(["--check", "--root", tree.dir]);
    assert.equal(clean.status, 0, `--check failed on a tree with no broken link:\n${clean.stderr}`);
    assert.match(clean.stdout, /docs site check: \d+ pages, \d+ links, 0 broken/);

    writeFileSync(
      join(tree.dir, "docs", "guides", "README.md"),
      page("Read the [pitfalls](pitfalls.md) and the [missing page](missing.md)."),
    );
    const broken = run(["--check", "--root", tree.dir]);
    assert.equal(broken.status, 1, `--check passed with a broken link:\n${broken.stdout}${broken.stderr}`);
    assert.match(broken.stderr, /broken link: guides\/README\.html -> missing\.html \(no such page\)/);
    assert.match(broken.stderr, /docs site check: \d+ pages, \d+ links, 1 broken/);
    assert.ok(!existsSync(join(tree.dir, "dist-site")), "--check wrote the site");
  } finally {
    tree.cleanup();
  }
});
