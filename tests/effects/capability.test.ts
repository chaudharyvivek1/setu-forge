/** WP-034 acceptance test — the capability check (PASS-014, LANG-103).
 *
 * PASS-014 (docs/setu-plan/02-compiler/passes/capability-checker.md) "compares the program's
 * effects with the manifest capabilities"; its checks are "capability not declared" and
 * "over-broad capability", and its invariants are that the pass "never accepts a program it
 * should reject", "is a pure function of its input" and that "diagnostics carry a stable code, a
 * cause and a fix". LANG-103 gives the manifest side: `capabilities = ["net", "fs:read:/data"]`,
 * "the manifest lists the effects the program may use", and "capabilities are least-privilege:
 * fs:read:/data does not allow writes". This file pins those down.
 *
 * Sections:
 *   1. "effects: capability check" — the acceptance test itself: a granted effect passes, an
 *      undeclared capability is E5005, an over-broad grant is E5006;
 *   2. the fixture inventory: every fixture reports the diagnostics its name promises;
 *   3. the diagnostic records: E5005, E5006, E5017 and E5018 are the plan's records verbatim;
 *   4. capability names: parsing, coverage, least-privilege scopes;
 *   5. the manifest: the JSON form, the declaration text, and what is an error;
 *   6. the checks in detail: scopes, per-target grants, the target limits;
 *   7. determinism and purity.
 *
 * The fixtures live in tests/fixtures/effects-capability/: `NN-<what>.setu` is a source file and
 * `NN-<what>.manifest.json` (or `.manifest.toml`) is its manifest. The JSON form is
 * `{ "capabilities": [...], "targets": [...] }` with `{ "capability", "targets" }` entries for a
 * grant limited to some targets; the `.toml` form is the LANG-103 declaration,
 * `capabilities = ["io"]`, `targets = ["js"]` and the dotted `capabilities.js = ["io"]` key of
 * GRAM-015. Both normalize to the same `CapabilityManifest`.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { checkEffectsSource } from "../../src/effects/check.js";
import {
  CAPABILITY_CODES,
  CAPABILITY_DIAGNOSTIC_RECORDS,
  capabilityCovers,
  capabilityDiagnostic,
  capabilityIsBroader,
  checkCapabilities,
  checkCapabilitiesSource,
  compareCapabilityDiagnostics,
  DEFAULT_TARGET_LIMITS,
  MANIFEST_SPAN,
  manifestFromJson,
  normalizeManifest,
  parseCapability,
  parseManifestDeclaration,
  type CapabilityDiagnostic,
  type CapabilityDiagnosticCode,
  type CapabilityManifest,
} from "../../src/effects/capabilities.js";
import { effectSetOf } from "../../src/effects/effects.js";

/** The compiled test runs from dist/tests/effects, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const REPO = join(here, "..", "..", "..");
const FIXTURES = join(REPO, "tests", "fixtures", "effects-capability");
const PLAN_DIAGNOSTICS = join(REPO, "docs", "setu-plan", "02-compiler", "diagnostics");

/** What one fixture must report: the code, and the detail text. */
interface Expected {
  readonly code: CapabilityDiagnosticCode;
  readonly detail: string;
}

/** Every fixture and what it must report. A fixture not listed here must be clean. */
const FIXTURE_DIAGNOSTICS: Readonly<Record<string, readonly Expected[]>> = {
  "01-granted-io.setu": [],
  "02-undeclared-io.setu": [
    {
      code: "E5005",
      detail: "The function `main` performs `io`, which the manifest does not grant on target `js`.",
    },
  ],
  "03-undeclared-net.setu": [
    {
      code: "E5006",
      detail: "The capability `io` is granted, but no function in this program uses `io` on target `js`.",
    },
    {
      code: "E5005",
      detail: "The function `main` performs `net`, which the manifest does not grant on target `js`.",
    },
  ],
  "04-over-broad.setu": [
    {
      code: "E5006",
      detail: "The capability `net` is granted, but no function in this program uses `net` on target `js`.",
    },
  ],
  "05-net-unavailable.setu": [
    {
      code: "E5017",
      detail: "The function `main` performs `net` on target `sql`, which has no network capability.",
    },
  ],
  "06-fs-unavailable.setu": [
    {
      code: "E5018",
      detail: "The function `main` performs `fs` on target `sql`, which has no filesystem.",
    },
  ],
  "07-per-target-ok.setu": [],
  "08-grant-other-target.setu": [
    {
      code: "E5005",
      detail: "The function `main` performs `net`, which the manifest does not grant on target `py`.",
    },
  ],
  "09-scoped-grant.setu": [
    {
      code: "E5005",
      detail: "The function `main` performs `fs`, which the manifest does not grant on target `js`.",
    },
  ],
  "10-declaration.setu": [],
  "11-declaration-per-target.setu": [
    {
      code: "E5005",
      detail: "The function `main` performs `io`, which the manifest does not grant on target `sql`.",
    },
  ],
};

function fixture(name: string): string {
  return readFileSync(join(FIXTURES, name), "utf8");
}

/** The manifest of a fixture: the JSON form when it has one, the declaration text otherwise. */
function manifestOf(base: string): CapabilityManifest {
  const json = join(FIXTURES, `${base}.manifest.json`);
  if (existsSync(json)) return manifestFromJson(JSON.parse(readFileSync(json, "utf8")) as unknown);
  return parseManifestDeclaration(readFileSync(join(FIXTURES, `${base}.manifest.toml`), "utf8"));
}

function sourceNames(): readonly string[] {
  return readdirSync(FIXTURES)
    .filter((name) => name.endsWith(".setu"))
    .sort();
}

function codesOf(diagnostics: readonly CapabilityDiagnostic[]): readonly string[] {
  return diagnostics.map((diagnostic) => diagnostic.code);
}

// ---- 1. the acceptance test ------------------------------------------------------------------

test("effects: capability check", () => {
  // A granted effect passes: `main` prints, and the manifest grants `io` for `js`.
  const granted = checkCapabilitiesSource(fixture("01-granted-io.setu"), manifestOf("01-granted-io"));
  assert.deepEqual(codesOf(granted.diagnostics), []);
  assert.deepEqual(granted.used, ["io"]);
  assert.deepEqual(granted.granted, ["io"]);
  assert.deepEqual(granted.ungranted, []);
  assert.deepEqual(granted.unused, []);
  assert.deepEqual(granted.targets, ["js"]);

  // An undeclared capability is E5005: the manifest grants nothing, the program prints.
  const undeclared = checkCapabilitiesSource(fixture("02-undeclared-io.setu"), manifestOf("02-undeclared-io"));
  assert.deepEqual(codesOf(undeclared.diagnostics), ["E5005"]);
  const e5005 = undeclared.diagnostics[0];
  assert.ok(e5005 !== undefined);
  assert.equal(e5005.title, "Capability not declared in the manifest");
  assert.equal(e5005.cause, "The code needs an effect the manifest capabilities do not allow.");
  assert.equal(e5005.fix, "Add the capability to setu.toml, or remove the call.");
  assert.equal(e5005.detail, "The function `main` performs `io`, which the manifest does not grant on target `js`.");
  assert.deepEqual(undeclared.ungranted, ["io"]);
  // The span is the site the effect enters the function at — the `print` call — not the whole file.
  const print = fixture("02-undeclared-io.setu").indexOf("print(");
  assert.ok(e5005.span.start > print - 1 && e5005.span.end > e5005.span.start);
  assert.equal(fixture("02-undeclared-io.setu").slice(e5005.span.start, e5005.span.end), 'print("hello")');

  // An over-broad grant is E5006: the program prints and nothing else, and the manifest also
  // grants `net`.
  const broad = checkCapabilitiesSource(fixture("04-over-broad.setu"), manifestOf("04-over-broad"));
  assert.deepEqual(codesOf(broad.diagnostics), ["E5006"]);
  const e5006 = broad.diagnostics[0];
  assert.ok(e5006 !== undefined);
  assert.equal(e5006.title, "Capability is too broad");
  assert.equal(e5006.cause, "A capability grants more than the code uses.");
  assert.equal(e5006.fix, "Narrow it, for example fs:read:/data instead of fs.");
  assert.equal(
    e5006.detail,
    "The capability `net` is granted, but no function in this program uses `net` on target `js`.",
  );
  assert.deepEqual(broad.unused, ["net"]);
  assert.deepEqual(broad.ungranted, []);

  // The report-level entry point gives the same answer as the source-level one.
  const report = checkEffectsSource(fixture("04-over-broad.setu"));
  const fromReport = checkCapabilities(report, manifestOf("04-over-broad"));
  assert.deepEqual(fromReport.diagnostics, broad.diagnostics);
  assert.deepEqual(fromReport.used, broad.used);
  assert.equal(granted.effectReport.functions.length, 1);
});

// ---- 2. the fixture inventory ----------------------------------------------------------------

test("effects: capability fixture inventory", () => {
  const sources = sourceNames();
  assert.deepEqual(
    sources,
    Object.keys(FIXTURE_DIAGNOSTICS).sort(),
    "every fixture is listed in FIXTURE_DIAGNOSTICS",
  );
  for (const name of sources) {
    const base = name.replace(/\.setu$/, "");
    const result = checkCapabilitiesSource(fixture(name), manifestOf(base));
    const expected = FIXTURE_DIAGNOSTICS[name] ?? [];
    assert.deepEqual(
      result.diagnostics.map((d) => ({ code: d.code, detail: d.detail })),
      expected.map((e) => ({ code: e.code, detail: e.detail })),
      `${name} reports the wrong diagnostics`,
    );
    // The fixture is a valid program and an effect-clean one: the diagnostics under test are the
    // capability check's alone, not a syntax error or an E5001 wearing an E50xx code.
    assert.deepEqual(result.effectReport.frontendDiagnostics, [], `${name} has frontend diagnostics`);
    assert.deepEqual(result.effectReport.diagnostics, [], `${name} has effect diagnostics`);
    for (const diagnostic of result.diagnostics) {
      assert.equal(diagnostic.severity, "error");
      assert.ok(CAPABILITY_CODES.includes(diagnostic.code));
      assert.ok(diagnostic.span.end >= diagnostic.span.start);
    }
  }
});

// ---- 3. the diagnostic records ---------------------------------------------------------------

/** The `Compiler record` JSON block of a plan diagnostic page. */
function planRecord(code: CapabilityDiagnosticCode): unknown {
  const page = readFileSync(join(PLAN_DIAGNOSTICS, `${code}.md`), "utf8");
  const section = page.slice(page.indexOf("## Compiler record"));
  const block = /```json\n([\s\S]*?)```/.exec(section);
  assert.ok(block !== null, `${code}.md carries a Compiler record block`);
  return JSON.parse(block[1] ?? "");
}

test("effects: capability records are the plan's verbatim", () => {
  assert.deepEqual(CAPABILITY_CODES, ["E5005", "E5006", "E5017", "E5018"]);
  for (const code of CAPABILITY_CODES) {
    const record = CAPABILITY_DIAGNOSTIC_RECORDS[code];
    assert.deepEqual({ ...record }, planRecord(code), `${code} is the plan's record`);
    assert.equal(record.code, code);
    assert.equal(record.severity, "error");
  }

  // Every diagnostic the check emits carries the record of its code.
  for (const name of sourceNames()) {
    const base = name.replace(/\.setu$/, "");
    for (const diagnostic of checkCapabilitiesSource(fixture(name), manifestOf(base)).diagnostics) {
      const record = CAPABILITY_DIAGNOSTIC_RECORDS[diagnostic.code];
      assert.equal(diagnostic.title, record.title);
      assert.equal(diagnostic.cause, record.cause);
      assert.equal(diagnostic.fix, record.fix);
      assert.equal(diagnostic.severity, "error");
    }
  }

  // `capabilityDiagnostic` copies the record unchanged.
  const built = capabilityDiagnostic("E5006", { start: 3, end: 4 }, "detail");
  assert.deepEqual(built, { ...CAPABILITY_DIAGNOSTIC_RECORDS.E5006, span: { start: 3, end: 4 }, detail: "detail" });
});

// ---- 4. capability names ---------------------------------------------------------------------

test("effects: capability names and least-privilege coverage", () => {
  assert.deepEqual(parseCapability("net"), { text: "net", effect: "net", scope: [] });
  assert.deepEqual(parseCapability("fs:read:/data"), {
    text: "fs:read:/data",
    effect: "fs",
    scope: ["read", "/data"],
  });

  const fs = parseCapability("fs");
  const readData = parseCapability("fs:read:/data");
  const readEtc = parseCapability("fs:read:/etc");

  // An unqualified grant covers every scope of its effect.
  assert.equal(capabilityCovers(fs, fs), true);
  assert.equal(capabilityCovers(fs, readData), true);
  // LANG-103: "fs:read:/data does not allow writes" — a scoped grant covers nothing wider.
  assert.equal(capabilityCovers(readData, fs), false);
  assert.equal(capabilityCovers(readData, readData), true);
  assert.equal(capabilityCovers(readData, readEtc), false);
  // A different effect is never covered.
  assert.equal(capabilityCovers(parseCapability("net"), fs), false);

  // "Broader" is coverage plus a shorter scope.
  assert.equal(capabilityIsBroader(fs, readData), true);
  assert.equal(capabilityIsBroader(readData, readData), false);
  assert.equal(capabilityIsBroader(readData, fs), false);
  assert.equal(capabilityIsBroader(fs, fs), false);
});

// ---- 5. the manifest -------------------------------------------------------------------------

test("effects: the manifest in JSON and as a declaration", () => {
  // JSON: the capability entries are strings or objects.
  const json = manifestFromJson({
    capabilities: ["io", { capability: "net", targets: ["js"] }],
    targets: ["js", "py"],
  });
  assert.deepEqual(json.targets, ["js", "py"]);
  assert.deepEqual(
    json.capabilities.map((grant) => ({ capability: grant.capability, targets: grant.targets })),
    [
      { capability: "io", targets: [] },
      { capability: "net", targets: ["js"] },
    ],
  );
  assert.ok(json.capabilities.every((grant) => grant.span === null));

  // The declaration text of LANG-103 and GRAM-015.
  const declared = parseManifestDeclaration(
    [
      "# the capability declaration",
      'capabilities = ["io", "fs:read:/data"] # inline comment',
      'capabilities.sql = ["io"]',
      'targets = ["js", "sql"]',
      "",
    ].join("\n"),
  );
  assert.deepEqual(declared.targets, ["js", "sql"]);
  assert.deepEqual(
    declared.capabilities.map((grant) => ({ capability: grant.capability, targets: grant.targets })),
    [
      { capability: "io", targets: [] },
      { capability: "fs:read:/data", targets: [] },
      { capability: "io", targets: ["sql"] },
    ],
  );
  // Each grant carries the span of its value list, so a manifest diagnostic points at its line.
  const text = 'capabilities = ["io"]\ntargets = ["js"]\n';
  const withSpan = parseManifestDeclaration(text);
  const grant = withSpan.capabilities[0];
  assert.ok(grant !== undefined);
  assert.ok(grant.span !== null);
  assert.equal(text.slice(grant.span.start, grant.span.end), '["io"]');

  // The two spellings normalize to the same grants.
  assert.deepEqual(
    normalizeManifest({ capabilities: ["io"], targets: ["js"] }),
    normalizeManifest({ capabilities: [{ capability: "io" }], targets: ["js"] }),
  );
  // A grant repeated with the same targets is one grant; the same capability for another target
  // is a second one.
  const repeated = normalizeManifest({
    capabilities: ["io", "io", { capability: "io", targets: ["js"] }],
  });
  assert.equal(repeated.capabilities.length, 2);

  // An unknown key in the manifest is an error (GRAM-015), and so is a wrong type.
  assert.throws(() => manifestFromJson({ capabilities: [], capabilities_typo: [] }), TypeError);
  assert.throws(() => manifestFromJson({ capabilities: "io" }), TypeError);
  assert.throws(() => manifestFromJson({ capabilities: [42] }), TypeError);
  assert.throws(() => manifestFromJson({ capabilities: [{ capability: 1 }] }), TypeError);
  assert.throws(() => manifestFromJson({ capabilities: [{ capability: "io", target: ["js"] }] }), TypeError);
  assert.throws(() => manifestFromJson({ targets: [1] }), TypeError);
  assert.throws(() => manifestFromJson([]), TypeError);
  assert.throws(() => parseManifestDeclaration('capabilitie = ["io"]\n'), TypeError);
  assert.throws(() => parseManifestDeclaration('capabilities = "io"\n'), TypeError);
  assert.throws(() => parseManifestDeclaration("capabilities\n"), TypeError);
  assert.throws(() => parseManifestDeclaration('capabilities = ["io", 3]\n'), TypeError);
});

// ---- 6. the checks in detail -----------------------------------------------------------------

test("effects: capability scopes narrow a grant", () => {
  const source = fixture("09-scoped-grant.setu");

  // `fs:read:/data` does not cover an unqualified `fs` use (LANG-103, least-privilege).
  const scoped = checkCapabilitiesSource(source, { capabilities: ["fs:read:/data"] });
  assert.deepEqual(codesOf(scoped.diagnostics), ["E5005"]);

  // An unqualified `fs` grant covers the use, but is broader than the `fs:read:/data` the caller
  // says the program needs.
  const broad = checkCapabilitiesSource(
    source,
    { capabilities: ["fs"] },
    { needs: ["fs:read:/data"] },
  );
  assert.deepEqual(codesOf(broad.diagnostics), ["E5006"]);
  const e5006 = broad.diagnostics[0];
  assert.ok(e5006 !== undefined);
  assert.equal(
    e5006.detail,
    "The capability `fs` is broader than `fs:read:/data`, which is all the program needs.",
  );

  // With the need left unscoped — the default, because the effect checker reports effect names
  // and not scopes — the unqualified `fs` grant is exactly what the program needs: clean.
  const unscoped = checkCapabilitiesSource(source, { capabilities: ["fs"] });
  assert.deepEqual(codesOf(unscoped.diagnostics), []);

  // A narrower need than the grant is what makes the grant too broad, whatever the effect
  // checker could see: `fs` granted, `fs:read:/data` needed.
  const report = checkEffectsSource(source);
  const broadFromReport = checkCapabilities(report, { capabilities: ["fs"] }, { needs: ["fs:read:/data"] });
  assert.deepEqual(codesOf(broadFromReport.diagnostics), ["E5006"]);

  // A scoped grant with a scoped need of the same scope still does not cover the unqualified
  // effect the report names (the effect checker reports `fs`): the use is not granted.
  const aligned = checkCapabilities(
    { functions: [{ ...report.functions[0]!, inferred: effectSetOf(["fs"]) }] },
    { capabilities: ["fs:read:/data"] },
    { needs: ["fs:read:/data"] },
  );
  assert.deepEqual(codesOf(aligned.diagnostics), ["E5005"]);
});

test("effects: capability per-target grants and the target limits", () => {
  const netSource = fixture("07-per-target-ok.setu");

  // `net` granted for both targets, both have a network: clean.
  assert.deepEqual(
    codesOf(checkCapabilitiesSource(netSource, { capabilities: ["net"], targets: ["js", "py"] }).diagnostics),
    [],
  );

  // Granted for `js` only: the `py` build is E5005.
  const perTarget = checkCapabilitiesSource(netSource, {
    capabilities: [{ capability: "net", targets: ["js"] }],
    targets: ["js", "py"],
  });
  assert.deepEqual(codesOf(perTarget.diagnostics), ["E5005"]);
  assert.equal(perTarget.diagnostics[0]?.detail, "The function `main` performs `net`, which the manifest does not grant on target `py`.");

  // A manifest that declares no targets uses the selected target, when the caller gives one.
  const selected = checkCapabilitiesSource(netSource, { capabilities: ["net"] }, { target: "js" });
  assert.deepEqual(codesOf(selected.diagnostics), []);
  assert.deepEqual(selected.targets, ["js"]);
  // With no target at all, the target checks are skipped and every grant applies.
  const noTarget = checkCapabilitiesSource(netSource, { capabilities: ["net"] });
  assert.deepEqual(codesOf(noTarget.diagnostics), []);
  assert.deepEqual(noTarget.targets, []);

  // `sql` has no network: E5017. `sql` has no filesystem: E5018.
  assert.deepEqual(
    codesOf(checkCapabilitiesSource(netSource, { capabilities: ["net"], targets: ["sql"] }).diagnostics),
    ["E5017"],
  );
  assert.deepEqual(
    codesOf(checkCapabilitiesSource(fixture("06-fs-unavailable.setu"), { capabilities: ["fs"], targets: ["sql"] }).diagnostics),
    ["E5018"],
  );

  // E5017 and E5018 replace E5005 for the effect the target cannot perform: the fix is the
  // target, not the manifest, so the manifest is not blamed for it too.
  const unavailableAndUngranted = checkCapabilitiesSource(netSource, {
    capabilities: [],
    targets: ["sql"],
  });
  assert.deepEqual(codesOf(unavailableAndUngranted.diagnostics), ["E5017"]);
  assert.deepEqual(unavailableAndUngranted.ungranted, []);

  // The target limits are data: a caller with another source replaces them, and an effect with
  // no target code falls back to the ordinary capability check.
  const limits = { js: ["net"], py: ["io"] };
  assert.deepEqual(
    codesOf(
      checkCapabilitiesSource(netSource, { capabilities: ["net"], targets: ["js"] }, { targetLimits: limits })
        .diagnostics,
    ),
    ["E5017"],
  );
  assert.deepEqual(
    codesOf(
      checkCapabilitiesSource(netSource, { capabilities: ["net"], targets: ["py"] }, { targetLimits: limits })
        .diagnostics,
    ),
    [],
  );
  // `io` has no E50xx target code, so an unavailable `io` is reported as the capability check:
  // the manifest grant is what fails.
  const ioLimited = checkCapabilitiesSource(
    fixture("01-granted-io.setu"),
    { capabilities: ["io"], targets: ["py"] },
    { targetLimits: { py: ["io"] } },
  );
  assert.deepEqual(codesOf(ioLimited.diagnostics), []);

  // The default table is the one the backend pages give.
  assert.deepEqual([...(DEFAULT_TARGET_LIMITS["sql"] ?? [])].sort(), ["fs", "net"]);
  assert.deepEqual([...(DEFAULT_TARGET_LIMITS["swiftui"] ?? [])], ["fs"]);
  assert.equal(DEFAULT_TARGET_LIMITS["js"], undefined);
});

test("effects: capability diagnostics point at the manifest when it has a location", () => {
  // The declaration text gives each grant the span of its value list.
  const manifest = parseManifestDeclaration('capabilities = ["io", "net"]\ntargets = ["js"]\n');
  const result = checkCapabilitiesSource(fixture("01-granted-io.setu"), manifest);
  assert.deepEqual(codesOf(result.diagnostics), ["E5006"]);
  const diagnostic = result.diagnostics[0];
  assert.ok(diagnostic !== undefined);
  assert.equal(diagnostic.span.start, 'capabilities = '.length);
  assert.equal(diagnostic.span.end, 'capabilities = ["io", "net"]'.length);

  // A manifest read from JSON has no location: the diagnostic carries the zero-width span.
  const fromJson = checkCapabilitiesSource(fixture("01-granted-io.setu"), manifestOf("04-over-broad"));
  assert.deepEqual(fromJson.diagnostics[0]?.span, MANIFEST_SPAN);
  assert.deepEqual(MANIFEST_SPAN, { start: 0, end: 0 });

  // A program that is clean has no diagnostics at all.
  assert.deepEqual(checkCapabilitiesSource(fixture("10-declaration.setu"), manifestOf("10-declaration")).diagnostics, []);
});

// ---- 7. determinism and purity ---------------------------------------------------------------

test("effects: capability determinism and purity", () => {
  for (const name of sourceNames()) {
    const base = name.replace(/\.setu$/, "");
    const manifest = manifestOf(base);
    const before = JSON.stringify(manifest);
    const first = checkCapabilitiesSource(fixture(name), manifest);
    const second = checkCapabilitiesSource(fixture(name), manifest);
    assert.deepEqual(first.diagnostics, second.diagnostics);
    assert.deepEqual(first, second);
    // The manifest the caller passed is not modified.
    assert.equal(JSON.stringify(manifest), before);
    // The diagnostics are in the documented order: span start, span end, code, detail.
    const unsorted = [...first.diagnostics].reverse();
    assert.deepEqual(
      unsorted.sort(compareCapabilityDiagnostics).map((d) => `${d.span.start}:${d.code}:${d.detail}`),
      first.diagnostics.map((d) => `${d.span.start}:${d.code}:${d.detail}`),
    );
  }

  // The effect report the check reads is not modified either.
  const report = checkEffectsSource(fixture("03-undeclared-net.setu"));
  const reportBefore = JSON.stringify(report.functions);
  const first = checkCapabilities(report, manifestOf("03-undeclared-net"));
  const second = checkCapabilities(report, manifestOf("03-undeclared-net"));
  assert.equal(JSON.stringify(report.functions), reportBefore);
  assert.deepEqual(first.diagnostics, second.diagnostics);

  // The same source with two targets gives one diagnostic per target, in manifest order.
  const twoTargets = checkCapabilitiesSource(fixture("02-undeclared-io.setu"), {
    capabilities: [],
    targets: ["js", "py"],
  });
  assert.deepEqual(twoTargets.targets, ["js", "py"]);
  assert.deepEqual(codesOf(twoTargets.diagnostics), ["E5005", "E5005"]);
  assert.deepEqual(
    twoTargets.diagnostics.map((d) => d.detail),
    [
      "The function `main` performs `io`, which the manifest does not grant on target `js`.",
      "The function `main` performs `io`, which the manifest does not grant on target `py`.",
    ],
  );
});
