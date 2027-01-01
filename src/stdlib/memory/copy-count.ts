/** Setu Forge — the std.memory copy counter (WP-4.5.4, "Copy-count test").
 *
 * Plan: `ops/ROADMAP-PHASE-4-5.md` — branch 4.5 "Buffer views and lifetime safety", risk high.
 * The package's scope line: "Assert zero copies in the forward pass." Its acceptance line:
 * "Test passes on the 10M model." The branch mission (seed): "Views that borrow a slice of a
 * mapping or an arena and cannot outlive it, so a kernel can read weights with no copy and no
 * unsafe code." `docs/setu-plan/03-stdlib/io.md`: "Reader, Writer, BufferedReader, copy" (Key
 * API) — "copy is O(n)", "Buffered reader is O(1) per read". Work package: WP-4.5.4.
 *
 * What this module is
 * -------------------
 * One process-wide counter the acceptance test (`tests/stdlib/memory/copy-count.test.ts`) reads
 * to assert that a forward pass over views makes zero copies:
 *
 *   recordCopy(site)   count one allocating copy, with the call site that made it
 *   copyCount()        how many copies have been recorded since the last reset
 *   copySites()        the call sites of those copies, in order
 *   resetCopyCount()   zero the counter and clear the sites
 *
 * Who records a copy
 * ------------------
 * The stdlib reads that allocate a new buffer: `Arena.read` (`buffer.slice`) and
 * `HeapAllocator.read` (`buffer.slice`) each call `recordCopy` with their call site. A view
 * read is a `subarray` over the parent's own storage and records nothing — `bufferView(...)
 * .bytes()`, `tensorView(...).bytes()`, `Arena.view` and `HeapAllocator.view`.
 *
 * State
 * -----
 * The counter is module-level state, which is what a counter is; it is the one exception to
 * the "no global state" rule the other stdlib modules keep. It holds no bytes and no pointers:
 * only a number and the site strings. A test resets it before the run it measures.
 *
 * No diagnostic code: the 320-code catalogue has no copy code. A non-zero count is a test
 * failure, not a compiler diagnostic.
 */

/** How many allocating copies have been recorded since the last reset. */
let count = 0;

/** The call sites of those copies, in the order they were recorded. */
const sites: string[] = [];

/** Record one allocating copy made at `site`, e.g. "arena.read(ptr=8, length=4)". */
export function recordCopy(site: string): void {
  count += 1;
  sites.push(site);
}

/** How many allocating copies have been recorded since the last reset. */
export function copyCount(): number {
  return count;
}

/** The call sites of the copies recorded since the last reset, in order. */
export function copySites(): readonly string[] {
  return sites.slice();
}

/** Zero the counter and clear the recorded call sites. */
export function resetCopyCount(): void {
  count = 0;
  sites.length = 0;
}
