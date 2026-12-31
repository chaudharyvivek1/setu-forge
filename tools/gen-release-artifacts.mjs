#!/usr/bin/env node
/** Generate the release artifacts of a version (WP-109, "Release checklist, artifacts and hashes").
 *
 * Plan: `docs/setu-plan/07-engineering/workpackages/WP-109.md` — "Release checklist, artifacts and
 * hashes." `docs/setu-plan/05-agents/release-agent.md` — "Owns the release checklist, version
 * bumps and the artifact hashes." The checklist itself is `process/release/checklist.ts`; this tool
 * is the artifacts and the hashes, and `tests/release/checklist.test.ts` is the acceptance test.
 *
 * What is hashed
 * --------------
 * The release file set, and nothing else:
 *
 *   dist/src/**      the built compiler (`npm run build` writes it)
 *   dist/process/**  the built process code the CLI imports
 *   package.json     the name, the version, the bin, the license, the author
 *   LICENSE
 *   README.md
 *   CHANGELOG.md
 *
 * Every file is hashed with sha256 and listed in one manifest, sorted by path. Three artifacts
 * are written into the output folder:
 *
 *   manifest.json            `{ schemaVersion, name, version, generatedBy, fileCount, totalBytes,
 *                            files: [ { path, size, sha256 } ] }`, files sorted by path
 *   SHA256SUMS               `<sha256>  <path>` per line, the same order — `sha256sum -c` reads it
 *   setuc-<version>.tar.gz   the same files, each at `<name>-<version>/<path>`
 *
 * Determinism
 * -----------
 * Nothing here reads a clock, an environment variable or a directory order:
 *
 *   - the file list is sorted by path with a plain `<` comparison, so the order is the same on
 *     every machine;
 *   - the manifest is `JSON.stringify` of an object whose fields are set in a fixed order, two
 *     spaces of indent, one trailing newline;
 *   - the tarball is a ustar archive this file writes itself: entries in manifest order, mtime 0,
 *     uid and gid 0, no user or group name, mode 0644, gzipped at level 9. Two runs over the same
 *     tree are the same bytes — the test asserts it, and asserts the bytes change when one file
 *     changes.
 *
 * Usage
 * -----
 *   node tools/gen-release-artifacts.mjs                      # write the artifacts of package.json's version
 *   node tools/gen-release-artifacts.mjs --version 0.1.0      # for a version being cut
 *   node tools/gen-release-artifacts.mjs --check              # exit 1 when the artifacts on disk are stale
 *   node tools/gen-release-artifacts.mjs --root <dir> --out <dir>
 *
 * `--root` is the repository to read (default: the repository this tool lives in) and `--out` is
 * the folder the artifacts are written to (default: `<root>/dist/release`). `--check` writes
 * nothing and exits 0 when the three artifacts on disk are byte-for-byte what a write would
 * produce, 1 when one is missing or stale. Exit 2 is a usage or input error — a version that is
 * not `x.y.z`, a missing `dist/src` (`npm run build` first), a missing LICENSE.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

/** The repository root: this file lives in `tools/`. */
const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = resolve(HERE, "..");

/** The folders the build writes — the compiler, and the process code the CLI imports — and the
 *  files that go with them. */
export const COMPILER_DIR = "dist/src";
export const PROCESS_DIR = "dist/process";
const BUILD_DIRS = Object.freeze([COMPILER_DIR, PROCESS_DIR]);
export const RELEASE_ROOT_FILES = Object.freeze(["package.json", "LICENSE", "README.md", "CHANGELOG.md"]);

/** The default output folder, relative to the repository root. */
export const DEFAULT_OUT = "dist/release";

/** The schema version of the manifest. */
export const MANIFEST_SCHEMA_VERSION = 1;

/** A version: three numbers, with an optional pre-release or build suffix. */
const VERSION_PATTERN = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;

/** The usage text. */
const USAGE = `usage: node tools/gen-release-artifacts.mjs [--version <v>] [--root <dir>] [--out <dir>] [--check]

  --version <v>   the version to build artifacts for (default: package.json's version)
  --root <dir>    the repository to read (default: this repository)
  --out <dir>     the folder to write the artifacts to (default: <root>/${DEFAULT_OUT})
  --check         compare the artifacts on disk with what a write would produce; exit 1 when stale`;

/** An error the caller sees as a message and exit code 2, not as a stack trace. */
class UsageError extends Error {}

/** Sort two strings by code unit, the way `Array.prototype.sort` does, said out loud so the
 *  ordering is not left to a locale. */
function byPath(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The sha256 of a buffer, as lower-case hex. */
export function sha256(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

/** Every file under `folder` (repo-relative to `root`), recursively, sorted by path. */
function walkFiles(root, folder) {
  const start = join(root, folder);
  const out = [];
  const walk = (rel) => {
    const entries = readdirSync(join(start, rel), { withFileTypes: true });
    for (const entry of entries.sort((a, b) => byPath(a.name, b.name))) {
      const next = rel === "" ? entry.name : `${rel}/${entry.name}`;
      if (entry.isDirectory()) walk(next);
      else if (entry.isFile()) out.push(`${folder}/${next}`);
    }
  };
  walk("");
  return out.sort(byPath);
}

/** The release file set of `root`: the build and the four root files, sorted by path. */
export function collectReleaseFiles(root) {
  const files = [];
  for (const dir of BUILD_DIRS) {
    const built = join(root, dir);
    if (!existsSync(built)) {
      throw new UsageError(`${dir} is not built — run npm run build first (looked in ${built})`);
    }
    const found = walkFiles(root, dir);
    if (found.length === 0) {
      throw new UsageError(`${dir} holds no files — run npm run build first`);
    }
    files.push(...found);
  }
  for (const name of RELEASE_ROOT_FILES) {
    if (!existsSync(join(root, name))) throw new UsageError(`${name} is missing from ${root}`);
    files.push(name);
  }
  return files.sort(byPath);
}

/** The manifest of `root` for `version`: name, version, the file count and the total size, and
 *  one record per file — `{ path, size, sha256 }` — in path order. */
export function buildManifest(root, version) {
  if (typeof version !== "string" || !VERSION_PATTERN.test(version)) {
    throw new UsageError(`not a version: ${String(version)} (expected x.y.z, optionally with a pre-release or build suffix)`);
  }
  const packagePath = join(root, "package.json");
  if (!existsSync(packagePath)) throw new UsageError(`package.json is missing from ${root}`);
  const pkg = JSON.parse(readFileSync(packagePath, "utf8"));
  const name = typeof pkg.name === "string" && pkg.name !== "" ? pkg.name : "setuc";

  const files = collectReleaseFiles(root).map((path) => {
    const bytes = readFileSync(join(root, path));
    return { path, size: bytes.length, sha256: sha256(bytes) };
  });
  return {
    schemaVersion: MANIFEST_SCHEMA_VERSION,
    name,
    version,
    generatedBy: "tools/gen-release-artifacts.mjs",
    fileCount: files.length,
    totalBytes: files.reduce((sum, file) => sum + file.size, 0),
    files,
  };
}

/** The manifest as the bytes written to `manifest.json`: two-space JSON, one trailing newline. */
export function renderManifest(manifest) {
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

/** The `SHA256SUMS` text: `<sha256>  <path>` per line, manifest order, newline-terminated. */
export function renderSha256Sums(manifest) {
  const lines = manifest.files.map((file) => `${file.sha256}  ${file.path}`);
  return `${lines.join("\n")}\n`;
}

/** One ustar header block (512 bytes) for a file of `size` bytes. Everything but the name and
 *  the size is fixed: mode 0644, uid 0, gid 0, mtime 0, no user or group name. */
function tarHeader(name, size) {
  const block = Buffer.alloc(512);
  let header = name;
  let prefix = "";
  if (Buffer.byteLength(header) > 100) {
    // Split the path into the ustar prefix (<= 155 bytes) and name (<= 100 bytes) at a slash,
    // taking the longest prefix that fits both.
    const parts = name.split("/");
    let split = -1;
    for (let index = parts.length - 1; index > 0; index -= 1) {
      const head = parts.slice(0, index).join("/");
      const tail = parts.slice(index).join("/");
      if (Buffer.byteLength(head) <= 155 && Buffer.byteLength(tail) <= 100) {
        split = index;
        break;
      }
    }
    if (split < 0) throw new UsageError(`path too long for a ustar archive: ${name}`);
    prefix = parts.slice(0, split).join("/");
    header = parts.slice(split).join("/");
  }
  block.write(header, 0, 100, "utf8");
  block.write("0000644\0", 100, 8, "ascii"); // mode
  block.write("0000000\0", 108, 8, "ascii"); // uid
  block.write("0000000\0", 116, 8, "ascii"); // gid
  block.write(`${size.toString(8).padStart(11, "0")}\0`, 124, 12, "ascii"); // size
  block.write("00000000000\0", 136, 12, "ascii"); // mtime 0 — no clock
  block.write("        ", 148, 8, "ascii"); // checksum placeholder: eight spaces
  block.write("0", 156, 1, "ascii"); // typeflag: a regular file
  block.write("ustar\0", 257, 6, "ascii"); // magic
  block.write("00", 263, 2, "ascii"); // version
  block.write(prefix, 345, 155, "utf8");
  let checksum = 0;
  for (const byte of block) checksum += byte;
  block.write(`${checksum.toString(8).padStart(6, "0")}\0 `, 148, 8, "ascii");
  return block;
}

/** The ustar archive of the manifest's files, each at `<prefix>/<path>`, in manifest order, with
 *  two zero blocks at the end. Every entry is padded to a 512-byte boundary. */
export function buildTar(root, manifest, prefix) {
  const chunks = [];
  for (const file of manifest.files) {
    const bytes = readFileSync(join(root, file.path));
    chunks.push(tarHeader(`${prefix}/${file.path}`, bytes.length));
    chunks.push(bytes);
    const padding = (512 - (bytes.length % 512)) % 512;
    if (padding > 0) chunks.push(Buffer.alloc(padding));
  }
  chunks.push(Buffer.alloc(1024));
  return Buffer.concat(chunks);
}

/** The name of the tarball for `manifest`: `<name>-<version>.tar.gz`. */
export function tarballName(manifest) {
  return `${manifest.name}-${manifest.version}.tar.gz`;
}

/** The three artifacts of `root` for `version`, as bytes: the manifest, the sums and the tarball. */
export function buildArtifacts(root, version) {
  const manifest = buildManifest(root, version);
  const manifestBytes = Buffer.from(renderManifest(manifest), "utf8");
  const sumsBytes = Buffer.from(renderSha256Sums(manifest), "utf8");
  const prefix = `${manifest.name}-${manifest.version}`;
  const tarGzBytes = gzipSync(buildTar(root, manifest, prefix), { level: 9 });
  return {
    manifest,
    files: [
      { name: "manifest.json", bytes: manifestBytes },
      { name: "SHA256SUMS", bytes: sumsBytes },
      { name: tarballName(manifest), bytes: tarGzBytes },
    ],
  };
}

/** Write the artifacts of `root` for `version` into `outDir`, returning the manifest. */
export function writeArtifacts(root, version, outDir) {
  const built = buildArtifacts(root, version);
  mkdirSync(outDir, { recursive: true });
  for (const artifact of built.files) writeFileSync(join(outDir, artifact.name), artifact.bytes);
  return built.manifest;
}

/** The names of the artifacts that are missing from `outDir` or differ from `built`. */
export function staleArtifacts(outDir, built) {
  const stale = [];
  for (const artifact of built.files) {
    const path = join(outDir, artifact.name);
    if (!existsSync(path) || !readFileSync(path).equals(artifact.bytes)) stale.push(artifact.name);
  }
  return stale;
}

/** Read the arguments. Every value is checked; a bad one is a `UsageError`. */
function parseArgs(argv) {
  const args = { version: undefined, root: undefined, out: undefined, check: false, help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--check") args.check = true;
    else if (arg === "--help" || arg === "-h") args.help = true;
    else if (arg === "--version" || arg === "--root" || arg === "--out") {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith("--")) throw new UsageError(`${arg} needs a value`);
      index += 1;
      args[arg.slice(2)] = value;
    } else throw new UsageError(`unknown argument: ${arg}`);
  }
  return args;
}

/** The version to build for: `--version`, else the `version` of `package.json`. */
function resolveVersion(root, given) {
  if (given !== undefined) return given;
  const packagePath = join(root, "package.json");
  if (!existsSync(packagePath)) throw new UsageError(`package.json is missing from ${root}`);
  const pkg = JSON.parse(readFileSync(packagePath, "utf8"));
  if (typeof pkg.version !== "string" || pkg.version === "") {
    throw new UsageError(`package.json in ${root} has no version — pass --version`);
  }
  return pkg.version;
}

function main(argv) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (error) {
    console.error(`gen-release-artifacts: ${error.message}`);
    console.error(USAGE);
    return 2;
  }
  if (args.help) {
    console.log(USAGE);
    return 0;
  }
  const root = args.root === undefined ? DEFAULT_ROOT : resolve(args.root);
  const outDir = args.out === undefined ? join(root, DEFAULT_OUT) : resolve(args.out);

  try {
    const version = resolveVersion(root, args.version);
    if (!VERSION_PATTERN.test(version)) {
      throw new UsageError(`not a version: ${version} (expected x.y.z, optionally with a pre-release or build suffix)`);
    }
    if (args.check) {
      const built = buildArtifacts(root, version);
      const stale = staleArtifacts(outDir, built);
      if (stale.length > 0) {
        console.error(`gen-release-artifacts: stale or missing in ${relative(process.cwd(), outDir) || "."}: ${stale.join(", ")}`);
        return 1;
      }
      console.log(`gen-release-artifacts: ${built.files.length} artifacts of ${version} are current in ${outDir}`);
      return 0;
    }
    const manifest = writeArtifacts(root, version, outDir);
    console.log(
      `gen-release-artifacts: wrote ${manifest.fileCount} files, ${manifest.totalBytes} bytes, ${manifest.name} ${manifest.version} to ${outDir}`,
    );
    return 0;
  } catch (error) {
    if (error instanceof UsageError) {
      console.error(`gen-release-artifacts: ${error.message}`);
      return 2;
    }
    throw error;
  }
}

// Run only when executed as a script, so the functions above can be imported by a test.
if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main(process.argv.slice(2)));
}
