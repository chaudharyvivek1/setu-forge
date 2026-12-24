/** WP-029 acceptance test — the Source Map v3 writer (PASS-037).
 *
 * The package is a pure library: a builder, the JSON document with VLQ base64 `mappings`, the
 * decoder that is its inverse, and the "unmapped generated range" check. The JavaScript emitter
 * (`src/backend/js/emit.ts`) returns text and diagnostics only and does not carry generated
 * positions yet, so the full-map case is built from a source-to-generated line table
 * (`tests/fixtures/sourcemap/01-small.lines.json`) over the JavaScript the emitter produces for
 * `01-small.setu` today.
 *
 * Sections of the test:
 *   1. VLQ base64: the known values, the sign bit, negative numbers, long values;
 *   2. the `mappings` field: a hand-computed encoding, decode/encode round-trips with negative
 *      deltas, several lines, name indices and source-less segments;
 *   3. the builder: index deduplication, sorting, the checks it rejects, the document shape;
 *   4. the fixtures: a full map for the emitted JavaScript, every mapping pointing back to the
 *      Setu line it came from, and a line table whose original lines go backwards;
 *   5. determinism: the same input gives byte-identical JSON, and the order mappings are added
 *      in does not change the output;
 *   6. the unmapped generated range warning: the fixture's comments, an empty map, a mid-line
 *      gap, a source-less segment, whitespace and the record's fields.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  BASE64_CHARS,
  buildSourceMap,
  decodeMappings,
  decodeSourceMap,
  decodeVlq,
  E8015_SPEC,
  encodeMappings,
  encodeVlq,
  findUnmappedRanges,
  MAX_VLQ_VALUE,
  SourceMapBuilder,
  UNMAPPED_RANGE_CODE,
  UNMAPPED_RANGE_SPEC,
  unmappedRangeWarnings,
  writeSourceMap,
  type Mapping,
  type SourceMapInput,
  type SourceMapV3,
} from "../../src/sourcemap/sourcemap.js";

/** The compiled test runs from dist/tests/sourcemap, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "sourcemap");

function readFixture(name: string): string {
  return readFileSync(join(FIXTURES, name), "utf8");
}

/** A mapped segment, with the nulls filled in for the fields the caller leaves out. */
function mapped(
  generatedLine: number,
  generatedColumn: number,
  sourceIndex: number,
  originalLine: number,
  originalColumn: number,
  nameIndex: number | null = null,
): Mapping {
  return {
    generatedLine,
    generatedColumn,
    sourceIndex,
    originalLine,
    originalColumn,
    nameIndex,
  };
}

/** A source-less (one-field) segment. */
function unmapped(generatedLine: number, generatedColumn: number): Mapping {
  return {
    generatedLine,
    generatedColumn,
    sourceIndex: null,
    originalLine: null,
    originalColumn: null,
    nameIndex: null,
  };
}

/** A fixture's line table, with the source text read from the fixture directory. */
function fixtureInput(base = "01-small"): SourceMapInput {
  const table = JSON.parse(readFixture(`${base}.lines.json`)) as {
    file: string;
    sources: { path: string; contentFile: string }[];
    mappings: {
      generatedLine: number;
      originalLine: number;
      generatedColumn?: number;
      originalColumn?: number;
      name?: string;
    }[];
  };
  return {
    file: table.file,
    sources: table.sources.map((source) => ({
      path: source.path,
      content: readFixture(source.contentFile),
    })),
    mappings: table.mappings,
  };
}

test("sourcemap: writer", async (t) => {
  await t.test("VLQ base64: the known values", () => {
    // The format's examples: 0 -> A, 1 -> C, -1 -> D, 16 -> gB, 123 -> 2H... checked below.
    assert.equal(encodeVlq(0), "A");
    assert.equal(encodeVlq(1), "C");
    assert.equal(encodeVlq(2), "E");
    assert.equal(encodeVlq(-1), "D");
    assert.equal(encodeVlq(-2), "F");
    assert.equal(encodeVlq(15), "e");
    assert.equal(encodeVlq(16), "gB");
    assert.equal(encodeVlq(-16), "hB");
    // One value per base64 digit: 0..15 are one character, 16 needs a second digit.
    for (let value = 0; value <= 15; value += 1) {
      assert.equal(encodeVlq(value).length, 1);
      assert.equal(decodeVlq(encodeVlq(value))[0], value);
    }
    assert.equal(encodeVlq(31), "+B");
    assert.equal(BASE64_CHARS.length, 64);
    assert.equal(BASE64_CHARS.charAt(30), "e");
  });

  await t.test("VLQ base64: decode is the inverse of encode", () => {
    const values = [
      0, 1, -1, 15, -15, 16, -16, 17, 100, -100, 511, -511, 512, 1000, -1000, 123456,
      -123456, 2 ** 31 - 1, -(2 ** 31), MAX_VLQ_VALUE, -MAX_VLQ_VALUE,
    ];
    for (const value of values) {
      const encoded = encodeVlq(value);
      assert.deepEqual(decodeVlq(encoded), [value], `value ${value} encodes as ${encoded}`);
    }
    // A run of values decodes back to the run.
    const run = [0, -1, 5, -5, 16, 300, -300];
    assert.deepEqual(decodeVlq(run.map(encodeVlq).join("")), run);
  });

  await t.test("VLQ base64: bad input is rejected", () => {
    assert.throws(() => encodeVlq(1.5), /not a safe integer/);
    assert.throws(() => encodeVlq(Number.NaN), /not a safe integer/);
    assert.throws(() => encodeVlq(Number.POSITIVE_INFINITY), /not a safe integer/);
    // A magnitude past 2^52 - 1 cannot carry the sign bit without losing precision.
    assert.throws(() => encodeVlq(MAX_VLQ_VALUE + 1), /outside the encodable range/);
    assert.throws(() => encodeVlq(Number.MAX_SAFE_INTEGER), /outside the encodable range/);
    // 'g' has the continuation bit set, so the value never ends.
    assert.throws(() => decodeVlq("g"), /truncated VLQ/);
    // '*' is not in the base64 alphabet.
    assert.throws(() => decodeVlq("*"), /not a base64 VLQ character/);
  });

  await t.test("mappings: a hand-computed encoding", () => {
    // One segment at generated 1:0 -> source 0, original 1:0: four zero deltas.
    assert.equal(encodeMappings([mapped(1, 0, 0, 1, 0)]), "AAAA");
    // A second segment on the same line, 10 columns on, same original position.
    assert.equal(encodeMappings([mapped(1, 0, 0, 1,0), mapped(1, 10, 0, 1, 0)]), "AAAA,UAAA");
    // The same segment on generated line 3 instead: two empty lines, the column reset, and the
    // original position 2:1 written as the deltas (original line 2 - 1 = 1, column 1).
    assert.equal(encodeMappings([mapped(3, 4, 0, 2, 1)]), ";;IACC");
    // A name index: the fifth field, relative to the previous name index.
    assert.equal(encodeMappings([mapped(1, 0, 0, 1, 0, 0)]), "AAAAA");
    assert.equal(
      encodeMappings([mapped(1, 0, 0, 1, 0, 0), mapped(1, 5, 0, 1, 4, 1)]),
      "AAAAA,KAAIC",
    );
    // A source-less segment is the one-field form.
    assert.equal(encodeMappings([unmapped(1, 7)]), "O");
  });

  await t.test("mappings: round-trip with negative deltas and several lines", () => {
    // The original position goes backwards across lines (line 10 -> line 2, a negative delta),
    // the source index changes, the generated column moves back to 0 on a new line, and one
    // segment carries a name while the next does not.
    const mappings: Mapping[] = [
      mapped(1, 0, 0, 1, 0, 0),
      mapped(1, 12, 0, 1, 8, 1),
      mapped(2, 0, 0, 10, 2, null),
      mapped(2, 4, 1, 2, 0, 0),
      unmapped(2, 9),
      mapped(4, 6, 1, 2, 3, 2),
      mapped(4, 20, 0, 30, 0, null),
    ];
    const encoded = encodeMappings(mappings);
    assert.deepEqual(decodeMappings(encoded), mappings, `encoded as ${encoded}`);

    // The encoded deltas really are negative somewhere: the original line goes 1 -> 10 -> 2.
    const decoded = decodeMappings(encoded);
    const lines = decoded.map((m) => m.originalLine);
    assert.deepEqual(lines, [1, 1, 10, 2, null, 2, 30]);
    assert.ok(encoded.includes("D"), "a negative delta is encoded with the sign bit");
  });

  await t.test("mappings: the decoder rejects malformed input", () => {
    // A segment with two fields is not a Source Map v3 segment.
    assert.throws(() => decodeMappings("AA"), /has 2 fields/);
    // Three fields: also not.
    assert.throws(() => decodeMappings("AAA"), /has 3 fields/);
    // Six fields: not either.
    assert.throws(() => decodeMappings("AAAAAA"), /has 6 fields/);
    // Empty segments and empty lines are skipped, which is how a sparse map is written.
    assert.deepEqual(decodeMappings(";;"), []);
    assert.deepEqual(decodeMappings(""), []);
  });

  await t.test("builder: sources and names keep their first index", () => {
    const builder = new SourceMapBuilder({ file: "out.js" });
    const first = builder.addSource("a.setu", "fn a() {}\n");
    const second = builder.addSource("b.setu");
    assert.equal(first, 0);
    assert.equal(second, 1);
    assert.equal(builder.addSource("a.setu"), 0);
    // Content supplied on the second mention fills in a source that had none.
    assert.equal(builder.addSource("b.setu", "fn b() {}\n"), 1);
    assert.equal(builder.addName("alpha"), 0);
    assert.equal(builder.addName("beta"), 1);
    assert.equal(builder.addName("alpha"), 0);

    const json = builder.toJSON();
    assert.deepEqual(json.sources, ["a.setu", "b.setu"]);
    assert.deepEqual(json.sourcesContent, ["fn a() {}\n", "fn b() {}\n"]);
    assert.deepEqual(json.names, ["alpha", "beta"]);
  });

  await t.test("builder: segments are sorted by generated position", () => {
    const builder = new SourceMapBuilder({ file: "out.js" });
    builder.addSource("a.setu", "x\n");
    builder.addMapping(3, 0, 0, 3, 0);
    builder.addMapping(1, 8, 0, 1, 4);
    builder.addMapping(1, 0, 0, 1, 0);
    builder.addMapping(2, 2, 0, 2, 1);
    assert.deepEqual(builder.mappings(), [
      mapped(1, 0, 0, 1, 0),
      mapped(1, 8, 0, 1, 4),
      mapped(2, 2, 0, 2, 1),
      mapped(3, 0, 0, 3, 0),
    ]);
    assert.equal(builder.encodedMappings(), encodeMappings(builder.mappings()));
    assert.deepEqual(decodeMappings(builder.encodedMappings()), builder.mappings());
  });

  await t.test("builder: the checks it rejects", () => {
    const builder = new SourceMapBuilder({ file: "out.js" });
    builder.addSource("a.setu");
    builder.addMapping(1, 0, 0, 1, 0);
    builder.addMapping(1, 0, 0, 1, 0);
    assert.throws(() => builder.mappings(), /is already mapped/);

    const outOfRange = new SourceMapBuilder({ file: "out.js" });
    outOfRange.addSource("a.setu");
    outOfRange.addMapping(1, 0, 3, 1, 0);
    assert.throws(() => outOfRange.mappings(), /source index 3 is not in sources/);

    const badName = new SourceMapBuilder({ file: "out.js" });
    badName.addSource("a.setu");
    badName.addMapping(1, 0, 0, 1, 0, 2);
    assert.throws(() => badName.mappings(), /name index 2 is not in names/);

    // A segment whose line is 0 is not a position: generated lines count from 1.
    const zeroLine = new SourceMapBuilder({ file: "out.js" });
    zeroLine.addSource("a.setu");
    zeroLine.addMapping(0, 0, 0, 1, 0);
    assert.throws(() => zeroLine.mappings(), /generatedLine: 0 is not an integer >= 1/);

    // encodeMappings rejects an unsorted list rather than writing a wrong map.
    assert.throws(
      () => encodeMappings([mapped(2, 0, 0, 1, 0), mapped(1, 0, 0, 1, 0)]),
      /out of generated order/,
    );
    // A segment with a source needs an original position.
    assert.throws(
      () =>
        encodeMappings([
          {
            generatedLine: 1,
            generatedColumn: 0,
            sourceIndex: 0,
            originalLine: null,
            originalColumn: null,
            nameIndex: null,
          },
        ]),
      /needs an original line and column/,
    );
  });

  await t.test("builder: the document shape", () => {
    const builder = new SourceMapBuilder({ file: "out.js", sourceRoot: "/src" });
    builder.addSource("a.setu", "fn a() {}\n");
    builder.addMapping(1, 0, 0, 1, 0);
    const json = builder.toJSON();
    assert.deepEqual(Object.keys(json), [
      "version",
      "file",
      "sourceRoot",
      "sources",
      "sourcesContent",
      "names",
      "mappings",
    ]);
    assert.equal(json.version, 3);
    assert.equal(json.file, "out.js");
    assert.equal(json.sourceRoot, "/src");
    assert.deepEqual(json.sources, ["a.setu"]);
    assert.deepEqual(json.sourcesContent, ["fn a() {}\n"]);
    assert.deepEqual(json.names, []);
    assert.equal(json.mappings, "AAAA");

    // sourcesContent: false leaves the field out altogether.
    const bare = new SourceMapBuilder({ file: "out.js", sourcesContent: false });
    bare.addSource("a.setu", "fn a() {}\n");
    bare.addMapping(1, 0, 0, 1, 0);
    assert.deepEqual(Object.keys(bare.toJSON()), [
      "version",
      "file",
      "sources",
      "names",
      "mappings",
    ]);
    // A source with no content is null in sourcesContent, which keeps the indices aligned.
    const partial = new SourceMapBuilder({ file: "out.js" });
    partial.addSource("a.setu");
    partial.addSource("b.setu", "fn b() {}\n");
    assert.deepEqual(partial.toJSON().sourcesContent, [null, "fn b() {}\n"]);
  });

  await t.test("decodeSourceMap: version and index checks", () => {
    const map: SourceMapV3 = {
      version: 3,
      file: "out.js",
      sources: ["a.setu"],
      sourcesContent: ["x\n"],
      names: [],
      mappings: "AAAA",
    };
    const decoded = decodeSourceMap(map);
    assert.deepEqual(decoded.mappings, [mapped(1, 0, 0, 1, 0)]);
    assert.equal(decoded.file, "out.js");
    assert.deepEqual(decoded.sources, ["a.setu"]);

    // A map with no sourcesContent decodes to nulls, one per source.
    const withoutContent: SourceMapV3 = {
      version: 3,
      file: "out.js",
      sources: ["a.setu", "b.setu"],
      names: [],
      mappings: "",
    };
    assert.deepEqual(decodeSourceMap(withoutContent).sourcesContent, [null, null]);

    // A segment that points past the tables is a broken document, not a quiet wrong answer.
    assert.throws(
      () => decodeSourceMap({ ...map, sources: [] }),
      /refers to source 0, but the document lists 0/,
    );
    assert.throws(
      () =>
        decodeSourceMap({
          version: 3,
          file: "out.js",
          sources: ["a.setu"],
          names: [],
          mappings: "AAAAA",
        }),
      /refers to name 0, but the document lists 0/,
    );
    assert.throws(
      () => decodeSourceMap({ ...map, version: 2 as unknown as 3 }),
      /is not a Source Map v3/,
    );
  });

  await t.test("the fixture: a full map for the emitted JavaScript", () => {
    const generated = readFixture("01-small.js");
    const input = fixtureInput();
    const result = writeSourceMap(input, generated);
    const expected = JSON.parse(readFixture("01-small.js.map")) as SourceMapV3;

    assert.deepEqual(result.map, expected);
    assert.equal(JSON.stringify(result.map, null, 2), readFixture("01-small.js.map"));
    assert.equal(result.map.version, 3);
    assert.equal(result.map.file, "01-small.js");
    assert.deepEqual(result.map.sources, ["01-small.setu"]);
    // The map carries the Setu source it was built from.
    assert.equal(result.map.sourcesContent?.[0], readFixture("01-small.setu"));
    assert.deepEqual(result.map.names, ["double", "greet", "answer"]);
    assert.equal(result.map.mappings, ";;;AACAA;AACA;AAAA;AAGAC;AACA;AAAA;;;AAGAC;AACA;AACA");

    // Every mapping points back at the Setu line the JavaScript line was lowered from.
    const setuLines = readFixture("01-small.setu").split("\n");
    const generatedLines = generated.split("\n");
    const sourceLines = result.mappings.map((m) => m.originalLine);
    assert.deepEqual(sourceLines, [2, 3, 3, 6, 7, 7, 10, 11, 12]);
    const generatedLineNumbers = result.mappings.map((m) => m.generatedLine);
    assert.deepEqual(generatedLineNumbers, [4, 5, 6, 7, 8, 9, 12, 13, 14]);

    // The declaration and the initialiser lines really are those Setu lines.
    const lineOf = (generatedLine: number): string =>
      (generatedLines[generatedLine - 1] ?? "").trim();
    const setuLineOf = (generatedLine: number): string => {
      const mapping = result.mappings.find((m) => m.generatedLine === generatedLine);
      assert.ok(mapping !== undefined, `generated line ${generatedLine} is mapped`);
      assert.ok(mapping.originalLine !== null);
      return (setuLines[mapping.originalLine - 1] ?? "").trim();
    };
    assert.equal(lineOf(4), "function double(n) {");
    assert.equal(setuLineOf(4), "fn double(n: int) -> int {");
    assert.equal(lineOf(5), "return n * 2;");
    assert.equal(setuLineOf(5), "return n * 2");
    assert.equal(lineOf(7), "function greet(name) {");
    assert.equal(setuLineOf(7), "fn greet(name: Text) -> Text {");
    assert.equal(lineOf(12), "const answer = double(21);");
    assert.equal(setuLineOf(12), "let answer = double(21)");
    assert.equal(lineOf(14), "print(answer);");
    assert.equal(setuLineOf(14), "print(answer)");

    // The names the map records sit on the generated line that declares them.
    const nameOf = (generatedLine: number): string | null => {
      const mapping = result.mappings.find((m) => m.generatedLine === generatedLine);
      assert.ok(mapping !== undefined);
      return mapping.nameIndex === null ? null : (result.map.names[mapping.nameIndex] ?? null);
    };
    assert.equal(nameOf(4), "double");
    assert.equal(nameOf(7), "greet");
    assert.equal(nameOf(12), "answer");
    assert.equal(nameOf(5), null);
  });

  await t.test("the fixture: a line table whose original lines go backwards", () => {
    const generated = readFixture("02-negative-deltas.js");
    const result = writeSourceMap(fixtureInput("02-negative-deltas"), generated);
    const expected = JSON.parse(readFixture("02-negative-deltas.js.map")) as SourceMapV3;

    assert.deepEqual(result.map, expected);
    assert.equal(result.map.mappings, ";;AAMAA;AACAC;AALAC;AACA;AAAA");
    assert.deepEqual(result.map.names, ["total", "label", "sum"]);

    // The generated lines 3..7 come from Setu lines 7, 8, 3, 4, 4: the original line drops
    // from 8 to 3, so the encoded segment carries a negative delta and the decoder restores it.
    assert.deepEqual(
      result.mappings.map((m) => [m.generatedLine, m.originalLine]),
      [
        [3, 7],
        [4, 8],
        [5, 3],
        [6, 4],
        [7, 4],
      ],
    );
    assert.deepEqual(decodeMappings(result.map.mappings), result.mappings);
    // The delta of the segment on generated line 5 is negative: the decoder's running original
    // line goes back down, which a writer that reset the state per line could not produce.
    const line5 = result.map.mappings.split(";")[4] ?? "";
    assert.ok(line5.length > 0);
    const fields = decodeVlq(line5);
    assert.equal(fields.length, 5);
    assert.ok((fields[2] ?? 0) < 0, `original-line delta of line 5 is negative (${line5})`);

    // Only the two comment lines of the generated file are unmapped.
    assert.deepEqual(
      result.warnings.map((w) => w.location.line),
      [1, 2],
    );
    for (const warning of result.warnings) {
      assert.equal(warning.code, UNMAPPED_RANGE_CODE);
      assert.equal(warning.location.file, "02-negative-deltas.js");
    }
  });

  await t.test("the fixture: the unmapped generated range warning", () => {
    const generated = readFixture("01-small.js");
    const result = writeSourceMap(fixtureInput(), generated);
    const generatedLines = generated.split("\n");

    // The emitter's three comment lines are the generated text no Setu line produced.
    assert.deepEqual(
      result.warnings.map((w) => w.location.line),
      [1, 3, 11],
    );
    assert.deepEqual(
      result.warnings.map((w) => w.location.column),
      [1, 1, 1],
    );
    for (const warning of result.warnings) {
      assert.equal(warning.code, UNMAPPED_RANGE_CODE);
      assert.equal(warning.severity, "warning");
      assert.equal(warning.title, "Source map position has no mapping");
      assert.equal(warning.location.file, "01-small.js");
      assert.ok(warning.cause.startsWith("A generated position has no Setu source position."));
      assert.ok(warning.fix.length > 0);
    }
    assert.ok(result.warnings[0]?.cause.includes("'// Generated by the Setu JS backend"));
    assert.ok(result.warnings[1]?.cause.includes("'// ---- declarations ----'"));
    assert.ok(result.warnings[2]?.cause.includes("'// ---- module initialiser ----'"));

    // Every warning names a generated line the map does not cover at all.
    const mappedLines = new Set(result.mappings.map((m) => m.generatedLine));
    for (const warning of result.warnings) {
      assert.ok(!mappedLines.has(warning.location.line));
    }
    // And the three lines the warning names are exactly the non-blank unmapped lines.
    const blankLines = generatedLines
      .map((line, index) => (line.trim().length === 0 ? index + 1 : 0))
      .filter((line) => line > 0);
    const unmappedNonBlank = generatedLines
      .map((line, index) => (line.trim().length > 0 ? index + 1 : 0))
      .filter((line) => line > 0)
      .filter((line) => !mappedLines.has(line));
    assert.deepEqual(
      result.warnings.map((w) => w.location.line),
      unmappedNonBlank,
    );
    assert.ok(blankLines.length > 0, "the fixture has blank lines, which raise no warning");
  });

  await t.test("determinism: the same input gives the same bytes", () => {
    const generated = readFixture("01-small.js");
    const input = fixtureInput();
    const first = writeSourceMap(input, generated);
    const second = writeSourceMap(input, generated);
    assert.equal(JSON.stringify(first.map, null, 2), JSON.stringify(second.map, null, 2));
    assert.deepEqual(first.warnings, second.warnings);

    // The builder's text is the same too, and equals the document.
    const builder = new SourceMapBuilder({ file: "out.js" });
    builder.addSource("a.setu", "fn a() {}\n");
    builder.addMapping(2, 0, 0, 2, 0);
    builder.addMapping(1, 0, 0, 1, 0);
    assert.equal(builder.toString(), JSON.stringify(builder.toJSON(), null, 2));
    assert.equal(builder.toString(), builder.toString());

    // Adding the same mappings in a different order gives the same document.
    const shuffled = new SourceMapBuilder({ file: "out.js" });
    shuffled.addSource("a.setu", "fn a() {}\n");
    shuffled.addMapping(1, 0, 0, 1, 0);
    shuffled.addMapping(2, 0, 0, 2, 0);
    assert.equal(shuffled.toString(), builder.toString());

    // buildSourceMap is a pure function of its input.
    assert.deepEqual(buildSourceMap(input), buildSourceMap(input));
    assert.deepEqual(
      buildSourceMap(input),
      buildSourceMap({ ...input, mappings: [...input.mappings] }),
    );
  });

  await t.test("unmapped ranges: an empty map leaves every non-blank line uncovered", () => {
    const generated = "function a() {\n  return 1;\n}\n\nprint(a());\n";
    const ranges = findUnmappedRanges(generated, []);
    assert.deepEqual(ranges, [
      { generatedLine: 1, startColumn: 0, endColumn: 14, text: "function a() {" },
      { generatedLine: 2, startColumn: 2, endColumn: 11, text: "return 1;" },
      { generatedLine: 3, startColumn: 0, endColumn: 1, text: "}" },
      { generatedLine: 5, startColumn: 0, endColumn: 11, text: "print(a());" },
    ]);
    const warnings = unmappedRangeWarnings(ranges, "out.js");
    assert.equal(warnings.length, 4);
    assert.deepEqual(
      warnings.map((w) => [w.location.line, w.location.column]),
      [
        [1, 1],
        [2, 3],
        [3, 1],
        [5, 1],
      ],
    );
  });

  await t.test("unmapped ranges: the gap before the first segment and a source-less segment", () => {
    // Line 1 is mapped from column 4 on, so the indent is uncovered; line 2 has a mapped head
    // and then a source-less segment, which marks the tail as deliberately unmapped.
    const generated = "    let x = 1;\nlet y = 2; // no source\n";
    const mappings = [mapped(1, 4, 0, 1, 4), mapped(2, 0, 0, 2, 0), unmapped(2, 10)];
    const ranges = findUnmappedRanges(generated, mappings);
    assert.deepEqual(ranges, [
      { generatedLine: 2, startColumn: 11, endColumn: 23, text: "// no source" },
    ]);
    // Without the whitespace trimming the indent of line 1 and the space before the comment
    // are reported too.
    assert.deepEqual(findUnmappedRanges(generated, mappings, { ignoreWhitespace: false }), [
      { generatedLine: 1, startColumn: 0, endColumn: 4, text: "    " },
      { generatedLine: 2, startColumn: 10, endColumn: 23, text: " // no source" },
    ]);
  });

  await t.test("unmapped ranges: a covered line raises nothing", () => {
    const generated = "a\nb\n";
    const mappings = [mapped(1, 0, 0, 1, 0), mapped(2, 0, 0, 2, 0)];
    assert.deepEqual(findUnmappedRanges(generated, mappings), []);
    // A CRLF file counts the same columns as an LF file, and a trailing CR is not text.
    const crlf = "a\r\nb\r\n";
    assert.deepEqual(findUnmappedRanges(crlf, mappings), []);
    assert.deepEqual(findUnmappedRanges(crlf, []), [
      { generatedLine: 1, startColumn: 0, endColumn: 1, text: "a" },
      { generatedLine: 2, startColumn: 0, endColumn: 1, text: "b" },
    ]);
    // An empty generated file has nothing to report.
    assert.deepEqual(findUnmappedRanges("", []), []);
  });

  await t.test("unmapped ranges: the record follows the plan's E8015", () => {
    assert.equal(UNMAPPED_RANGE_CODE, "E8015");
    assert.equal(UNMAPPED_RANGE_SPEC.code, E8015_SPEC.code);
    assert.equal(UNMAPPED_RANGE_SPEC.title, E8015_SPEC.title);
    assert.equal(UNMAPPED_RANGE_SPEC.cause, E8015_SPEC.cause);
    assert.equal(UNMAPPED_RANGE_SPEC.fix, E8015_SPEC.fix);
    // PASS-037 names the check a warning; the diagnostic page gives E8015 as an error.
    assert.equal(UNMAPPED_RANGE_SPEC.severity, "warning");
    assert.equal(E8015_SPEC.severity, "error");

    const range = { generatedLine: 2, startColumn: 4, endColumn: 10, text: "abc();" };
    const warnings = unmappedRangeWarnings([range], "out.js");
    assert.equal(warnings.length, 1);
    const warning = warnings[0];
    assert.ok(warning !== undefined);
    assert.deepEqual(warning, {
      code: "E8015",
      severity: "warning",
      title: "Source map position has no mapping",
      cause:
        "A generated position has no Setu source position. " +
        "Generated line 2, columns 4..10: 'abc();'.",
      fix: "Report as a compiler bug with the source map.",
      location: { file: "out.js", line: 2, column: 5 },
    });
  });
});
