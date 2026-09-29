# Stories and resume lines: issue tracker write routes

## Story 1: four writes that pretended to be one

**Situation.** The issue PATCH endpoint updated the row, then wrote its audit rows, then created an assignment notification, then published a realtime event. Four independent database operations and one broadcast, with nothing tying them together. If the update failed, the audit rows had already been started; if the notification failed, the event still went out. The UI would show an issue as assigned to someone who had no notification and no history entry.

**Task.** Make a failed change leave no trace, and make a successful change tell the rest of the system exactly once.

**Action.** I put the issue update, every activity row and the assignment notification inside a single `prisma.$transaction` (`src/app/api/issues/route.js:249-263`). The activity helper already accepted a client parameter defaulting to `prisma` (`src/lib/server/activity.js:13`), so passing `client: tx` on line 251 was enough to bring the audit rows into the same unit of work. `publish` moved below the transaction (line 265), so an event now means a committed change rather than an attempted one.

**Result.** "actual PATCH rejects a late invalid relation and sanitizes unexpected persistence errors" (`tests/issue-routes.test.mjs:161`) forces `tx.issue.update` to throw and asserts there is no activity, no notification and no published event, and that the client gets a sanitized 500 rather than the driver's message. The suite stands at 13 passing cases with 0 failures.

## Story 2: the endpoint that believed whatever it was told

**Situation.** The same endpoint coerced instead of validating. `storyPoints: -1` went through `toIntOrNull` and became -1 in the database. `estimateMin: 2147483648` overflowed the column's integer range. `assigneeId: 42` and `description: []` were written as-is. `status` was uppercased and stored without being checked against the enum. Worse, the audit trail used truthiness, so changing a story-point value from `0` recorded the old value as null.

**Task.** Reject bad input at the boundary, and stop the audit trail from lying about zero and empty string.

**Action.** Wrote three small explicit helpers in `src/lib/server/issue-input.js`, each with one rule per line: `parseOptionalDate` treats `null` and `""` as a clear and rejects anything else that is not a parsable date string, `parseOptionalSafeInt` adds a safe-integer range check with an explicit 2147483647 ceiling (line 14), and `boundedInsertAt` owns position input. In the route, `status` and `priority` are checked against `ISSUE_STATUSES` and `ISSUE_PRIORITIES` (`src/app/api/issues/route.js:197-201`), relation ids must be null or a trimmed non-empty string, and the audit comparison uses explicit null checks rather than truthiness (lines 222-223).

**Result.** One test sends eight hostile bodies and asserts 400 for each, then finishes with `assert.equal(calls.transaction, 0)` (`tests/issue-routes.test.mjs:117`). The assertion that matters is the last one: the proof is that the database was never opened, not just that the status code looked right.

## Story 3: one boundary for position, and the cost of moving it

**Situation.** The move endpoint validated `toPosition` inline and then called `boundedInsertAt`, which validated it again with slightly different rules and a different message. Two copies of one rule, and the one a reader finds first is not the one that clamps.

**Task.** Leave exactly one owner of position input without changing anything a client can observe.

**Action.** Deleted the inline check from `src/app/api/issues/move/route.js` and left a comment in its place explaining that `boundedInsertAt` needs the sibling count and a second copy would be one more place to forget (lines 21-23). The helper's error carries `status: 400`, and `createApiHandler` maps a thrown 4xx status and message straight through (`src/lib/server/api.js:58`), so the client still receives `400 {"error":"Invalid position"}`.

**Result.** A new regression case covers `-1`, `1.5`, `"  "`, `true` and `[]` returning 400 with the exact body and zero writes, plus an omitted `toPosition` inserting at position 0 (`tests/issue-routes.test.mjs:314`). The honest cost went into the course rather than into a commit message: the rejection now happens a few reads inside the transaction, and since no write has been issued at that point the status, the writes and the publishes are unchanged.

## Resume bullets

- Consolidated an issue-update endpoint's row write, audit rows and notification into a single Prisma interactive transaction and moved realtime publication after commit, so a failed update no longer leaves partial history or emits an event.
- Replaced coercion-based input handling with explicit boundary helpers that distinguish an omitted field from an explicit null and reject out-of-range integers, unparsable dates and malformed relation ids before any database access.
- Corrected an audit trail that recorded `0` and `""` as null by replacing truthiness tests with explicit nullish checks, so historical values are reproducible.
- Hardened the shared route handler to propagate only client error statuses in the 400-499 range and sanitize every other thrown error to a flat 500, preventing driver and schema details from reaching clients.
- Grew a dependency-free regression suite to 13 cases that load the real Next route modules through `vm.SourceTextModule` with Prisma and event seams replaced by fixtures, asserting transaction counts and write arrays rather than status codes alone.

## 60-second spoken summary

"jdtrrain2.1 is a Jira-style issue tracker on Next 16 with Prisma. I worked on the write routes. The interesting one is PATCH. It used to take whatever the client sent, coerce it and write it, so a negative story-point value or an array in a relation field went straight into the database. Then it wrote the row, the audit entries, and the notification as three separate operations, and published a realtime event whether or not any of them worked. I moved all the field checks in front of the write, so a bad body returns 400 without the transaction ever opening, and the test asserts that count is zero rather than just checking the status. Then I put the row update, the audit rows and the notification in one transaction by passing the transaction client to the activity helper, and moved the publish below it so an event means a committed change. I also fixed an audit bug where a previous value of zero was recorded as null, because the code used truthiness instead of a null check. Thirteen tests, and they load the real route modules rather than a copy of the logic."

## What I would do next

From `astraupskill/05-PRACTICE.md` and the limits in `astraupskill/VERIFICATION.md`:

1. An expected-version check on PATCH. Two editors currently overwrite each other silently and the loser's audit row is written from a stale read.
2. Real authentication. `requireUser` accepts an `x-user-id` header and falls back to the first user in the table (`src/lib/server/access.js:23-31`); the authorization half is already the right shape, the authentication half is a stand-in.
3. Bring the move route's activity row inside its transaction, or accept the gap deliberately and document it. Today it is written after commit (`src/app/api/issues/move/route.js:74`).
4. Replace the in-process event hub (`src/lib/server/events.js:3-9`) with something that survives a second server instance, and decide whether the event needs an outbox row or is allowed to be lost.
