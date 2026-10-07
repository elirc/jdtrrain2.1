# Issue mutation safety course

This nine-file course follows a real Next API request through `createApiHandler`, project access, Prisma-shaped reads, validation, a transaction, activity and notification writes, and a post-commit event. It is grounded in the project at [`../`](../), whose application is [`../src`](../src). Read chapters 1 through 7 in order, then run [`VERIFICATION.md`](VERIFICATION.md).

The repaired surface has three write paths. [`src/app/api/issues/route.js`](../src/app/api/issues/route.js) handles `PATCH`: it parses every supplied field before opening a write transaction, preserves omission versus explicit `null`, validates title, description, enums, safe nonnegative integers, and scoped assignee or sprint IDs, then updates the issue and creates activity and assignment notification records through the same `tx` client. A no-op patch returns the existing issue without activity. [`src/app/api/issues/move/route.js`](../src/app/api/issues/move/route.js) validates a bounded insertion position and confirms both issue and destination column belong to the authorized project. [`src/app/api/sprints/plan/route.js`](../src/app/api/sprints/plan/route.js) rejects missing, foreign, or mixed issue IDs before any batch update.

Two small helpers define important boundaries. [`src/lib/server/issue-input.js`](../src/lib/server/issue-input.js) turns optional values into `null` or safe integers and rejects negative points or minutes. `boundedInsertAt` accepts only a number or nonblank numeric string, clamps a large position to the sibling count, and rejects `null`, booleans, arrays, blank strings, fractions, and negatives. [`src/lib/server/api.js`](../src/lib/server/api.js) treats only statuses 400 through 499 as trusted client errors. Unknown status values are sanitized to 500 with `Request failed`.

The current suite has **thirteen** Node cases: three helper cases in `tests/issue-input.test.mjs` and ten route/API cases in `tests/issue-routes.test.mjs` (counted with `grep -c "^test(" tests/*.test.mjs`; re-run 13/13 on 2026-10-06 with plain Node 22.16 and no `node_modules`). The archived evidence record [`evidence/root-handler-tests-02.json`](evidence/root-handler-tests-02.json) is metadata for an earlier 2026-09-12 run of eleven cases (command, exit code 0, duration); its `.log` file was not committed. The route suite loads production modules with vm.SourceTextModule and replaces Prisma, identity and framework seams. It checks successful and rejected PATCH, move and bulk-sprint paths, including a same-sized foreign population and an unchanged date represented with a different timezone offset. These checks establish observable handler behavior and database-call grouping. They do not establish real database rollback, concurrency or trusted identity. See [verification](VERIFICATION.md) for the full build and lint evidence.

The checkpoints are:

1. [`01-CODEBASE-MAP.md`](01-CODEBASE-MAP.md): route ownership and write boundaries.
2. [`02-CONCEPTS.md`](02-CONCEPTS.md): validation, authorization, and transaction timing.
3. [`03-WORKED-CHANGE.md`](03-WORKED-CHANGE.md): actual before and after code patterns.
4. [`04-TESTING-AND-DEBUGGING.md`](04-TESTING-AND-DEBUGGING.md): complete test fixture and VM loader placement.
5. [`05-PRACTICE.md`](05-PRACTICE.md): repair exercises using current request shapes.
6. [`06-SOLUTIONS-AND-REVIEW.md`](06-SOLUTIONS-AND-REVIEW.md): answer key for Exercises 0 through 8.
7. [`07-TRACE-LAB.md`](07-TRACE-LAB.md): concrete success, rejection, and rollback traces.
8. [`VERIFICATION.md`](VERIFICATION.md): project-local repeat commands and evidence limits.

**Exercise 0.** Predict the response and write count when a patch has a valid title followed by `assigneeId: []`. Identify the first rejection point and the data that must remain untouched.

## Prerequisites

- JavaScript: `async`/`await`, destructuring, `Object.prototype.hasOwnProperty.call`, and the difference between `??` and `||`. That last one is load-bearing throughout.
- HTTP: methods, status codes, JSON bodies. 400 vs 404 vs 403 is explained where it matters.
- Enough SQL to know what a row and a foreign key are. You will read Prisma calls, not write SQL.
- Node 22 and `pnpm` (see `packageManager` in `package.json`). `npm test` runs the two Node test files; no database is needed for either.

You do not need React, Next.js App Router knowledge or Prisma experience: every route is a plain exported async function, and every Prisma call in the tests is replaced by a hand-written object. New vocabulary is defined in the glossary at the end of [`02-CONCEPTS.md`](02-CONCEPTS.md).

## Chapter times

| # | File | Time |
|---|---|---|
| 1 | [`01-CODEBASE-MAP.md`](01-CODEBASE-MAP.md) | 15 min |
| 2 | [`02-CONCEPTS.md`](02-CONCEPTS.md) — validation, transactions, **glossary** | 30 min |
| 3 | [`03-WORKED-CHANGE.md`](03-WORKED-CHANGE.md) — the repaired boundaries | 35 min |
| 4 | [`04-TESTING-AND-DEBUGGING.md`](04-TESTING-AND-DEBUGGING.md) — easy mode first, then the VM harness | 45 min |
| 5 | [`05-PRACTICE.md`](05-PRACTICE.md) — exercises 5A-5F, each with a runnable **Check** | 2 h |
| 6 | [`06-SOLUTIONS-AND-REVIEW.md`](06-SOLUTIONS-AND-REVIEW.md) — answers, including the ones moved out of chapter 5 | 40 min |
| 7 | [`07-TRACE-LAB.md`](07-TRACE-LAB.md) | 30 min |
| 8 | [`VERIFICATION.md`](VERIFICATION.md) | 20 min |

About five hours.

## Two helper behaviours worth knowing before you meet them

**`parseOptionalSafeInt("")` returns `null`, not an error.** An empty string is treated as a *clear*, exactly like an explicit `null`. This is deliberate: an HTML number input that the user emptied submits `""`, and the intent is "no estimate", not "invalid input". So `{ "storyPoints": "" }` clears `storyPoints`, `{ "storyPoints": 0 }` stores a real zero, and `{ "storyPoints": " " }` — a blank string that is not empty — is a 400. If you add a field with this helper, decide whether "emptied the box" should mean clear for that field too, and write it down.

**`parseOptionalDate` accepts anything `new Date()` can parse.** It rejects a non-string, a blank string and a value that produces an invalid date, and that is all. It is not a calendar grammar: `"2030-13-45"` is rejected only because `Date` cannot parse it, while `"March 3 2030"`, `"2030"` and `"2030-01-01T00:00:00+05:30"` are all accepted and normalised to an instant. Two consequences. A timezone-carrying string and a plain date can represent the same instant, so a "changed" comparison must compare instants, not strings (the route does; there is a test for it). And if you need a strict `YYYY-MM-DD` contract, this helper is not it — add a `/^\d{4}-\d{2}-\d{2}$/` pattern check yourself. Note also that a date-only string such as `"2030"` parses as UTC midnight, while `"March 3 2030"` parses in the server's local timezone, so the same request can store different instants on differently configured servers.
