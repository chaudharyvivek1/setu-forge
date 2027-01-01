# Research — round 003

- WP-007 — picked pending; brief `ops/briefs/WP-007.md`; acceptance test `tests/frontend/cst-to-ast.test.ts` — "cst-to-ast: AST node set and lowering (S-004)" (trivia dropped, pure lowering, malformed node / missing required clause diagnostic).
- WP-008 — picked pending; brief `ops/briefs/WP-008.md`; acceptance test `tests/frontend/import-resolver.test.ts` — "import resolver: module graph and imports (S-005)" (every import links to a module id and public item; E3005, E3006, E3004, E3007).
- WP-009 — picked pending; brief `ops/briefs/WP-009.md`; acceptance test `tests/frontend/name-resolution.test.ts` — "name resolution: scope rules (T-008)" (shadowing, hoisting and visibility cases; E3001, E3002, E3003).
- WP-4.1.1 — picked pending; brief `ops/briefs/WP-4.1.1.md`; acceptance test `tests/stdlib/memory/allocator.test.ts` — "allocator: alloc, free, realloc with a size argument" (10,000 buffers allocated and freed; realloc keeps bytes and honours the new size; live count back to zero).
- WP-4.1.2 — picked pending; brief `ops/briefs/WP-4.1.2.md`; acceptance test `tests/stdlib/memory/arena.test.ts` — "arena: bump allocation and reset" (bump allocations do not overlap; one reset() makes every allocation dead and the memory is reused).
- WP-4.1.3 — picked pending; brief `ops/briefs/WP-4.1.3.md`; acceptance test `tests/stdlib/memory/aligned.test.ts` — "aligned allocation: 32-byte buffers for SIMD" (address is a multiple of 32 for sizes 1/31/32/33/1024; a non-power-of-two alignment is refused).
