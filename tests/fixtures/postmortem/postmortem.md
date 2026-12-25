# Postmortem: wrong-file-gate

taskId: long-task-200
step: 41

## What happened

At step 41 the task edited src/frontend/lexer.ts to add a keyword, when the change belonged in src/frontend/parser.ts. The lexer still compiled, so the build stayed green, and the wrong edit was carried into the next three steps before the gate caught it.

## The first wrong step

Step 37 read the keyword table in src/frontend/lexer.ts and recorded the assumption that a keyword is added in the lexer. Step 41 acted on that assumption without re-reading the parser.

## The cause

A stale assumption: the assumption log was not re-checked at the step boundary, and the wrong file looked right because the lexer really does hold a keyword table.

## The rule that would have caught it

Every step that edits a file re-reads the file's role from the progress ledger before the edit, and the patch review gate rejects an edit to a path the ledger does not name for that step.

## The fix

The patch review gate compares the edited paths against the ledger's next step, and tests/gates/review-gate.test.ts pins the rejection with this case.

## The case to add to the corpus

A corpus case that keeps the input the failing step ran — print(1 + 2) — and asserts the fixed compiler prints 3 and exits 0, so a later change that re-breaks the arithmetic path fails the build with the case id pm-wrong-file-gate in the message.
