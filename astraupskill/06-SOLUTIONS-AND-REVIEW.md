# 6. Solutions and review

Exercise 0: the valid title is collected in local `updates`, but the later array-valued `assigneeId` fails the relation-ID shape check. The response is 400, `$transaction` is never entered, and there are no issue, activity, notification, or broadcast writes.

Exercise 1: the PATCH path starts with `createApiHandler`, then access middleware, then the issue read and project comparison. Field parsing and relation scope checks precede `$transaction`. The transaction writes the issue, activity records, and assignment notification through `tx`. The broadcast follows the transaction. The route itself returns `{ issue }` with status 200.

Exercise 2: `storyPoints: -1` is invalid input; `assigneeId: null` is a valid clear; `assigneeId: ""` is invalid rather than a clear; `sprintId: "foreign"` is a scoped-reference failure; and a missing `issueId` or missing record is 400 or 404 depending on whether the field is absent or the record cannot be found. None of the invalid or not-found cases reaches an issue write.

Exercise 3: `activityData` contains plain values, so validation can finish without creating history. `client: tx` routes each activity insert through the same transaction client as `tx.issue.update`; using the imported default Prisma client would escape the transaction. `publish` follows the transaction so subscribers are not notified before commit. `parseOptionalSafeInt("0", "storyPoints")` returns 0, and `boundedInsertAt(99, 2)` returns 2.

Exercise 4: a route-level test must invoke the exported PATCH with a real Request and inspect the mocked `$transaction` counter. A helper-only test can prove `{}` is rejected by a parser but cannot prove the route stopped before its database update. The route test already includes malformed JSON, null and array bodies, invalid description, relation shapes, and negative points.

Exercise 5 (chapter 5's exercises) is answered in its own section below.

Exercise 6 (prompt repeated at the end of this list): converting an omitted `assigneeId` into `null` turns every unrelated PATCH into an unassignment. A title-only edit would clear the assignee, write an `assigneeId` activity row the user never asked for, and open a transaction for a request that should have been a no-op. In the shipped suite it is caught twice (verified by injecting the conversion before the loop at `route.js:183`): case 137 fails at `assert.equal(calls.transaction, 0)` for the same-title no-op, and case 208 fails at the same kind of assertion for the unchanged-date request. Omission and `null` must stay distinct because PATCH is partial by contract: absent means "I did not touch this field", `null` means "I cleared it". `Object.prototype.hasOwnProperty.call(ctx.body, field)` at `route.js:184` is the line that keeps them apart.

Exercise 7's trace table starts with parsing (JSON read, no writes), authorization (actor/project reads, no writes), candidate validation (issue and relation reads, no writes), commit (issue/activity/notification writes), and response (broadcast then 200 JSON). An array assignee stops at candidate validation with 400 and no transaction. A null clear reaches the transaction and writes an activity for a changed assignment, without an assignment notification. A same-value patch stops before the transaction and returns the existing record with 200. The 422-versus-302 wrapper behaviour belongs to the API-handler test (`tests/issue-routes.test.mjs:195`), not the request-flow trace.

Exercise 8: a suitable verification note is: thirteen tests (three helper, ten route/API) passed with zero failures on Node 22.16 using Node VM modules to load the actual handlers with Prisma, framework and identity seams replaced; the archived 2026-09-12 record covers an earlier eleven-test run plus a passing production build and lint. Positive and rejected requests demonstrate handler contracts, but database rollback and browser behavior require separate checks. Remaining limits: POST relation validation and its post-transaction activity/notification timing are not repaired; the suite does not prove auth policy, database rollback, concurrency, reorder consistency, Slack delivery or a durable outbox; the demo actor selection remains unauthenticated.

For final review, inspect actual names rather than prose aliases: `issueId`, `title`, `description`, `status`, `priority`, `assigneeId`, `dueDate`, `storyPoints`, `estimateMin`, `sprintId`, `issueIds`, `columnId`, `toPosition`, and the absence of an expected-version precondition on this PATCH. Verify that an error branch has no misleading success object, that assignment notification is created only for a changed non-self assignee, and that all route examples link to the source files.

**Exercise 6.** Review a proposed patch that converts omitted `assigneeId` into null. Explain which user-visible behavior it breaks, which assertion catches it, and why null clearing must remain distinct from omission.

## The route test fixture

Read [`tests/issue-routes.test.mjs`](../tests/issue-routes.test.mjs) directly; chapter 4 tabulates its ten cases by line. (An earlier revision of this chapter pasted the whole file here; that copy had drifted to nine cases and is removed.) The parts worth understanding before you modify it:

- `overrides` (lines 14-34) replaces `@prisma/client`, `@/lib/prisma`, access, events, includes, search, Slack and `next/server`. Everything else, including `src/lib/server/api.js` and `issue-input.js`, is the real module.
- `configurePrisma` (lines 75-103) builds a root client and a separate `tx` client. Because they are different objects, a write that escapes the transaction lands on the root mock, which usually lacks the method and throws. That is why several mutations in 5E/5F show up as a 500 rather than as a wrong count.
- The root mock deliberately has no `issue.update`, `issueActivity` or `notification`. Tests that need them (lines 232 and 270) overwrite `prisma.$transaction` with a bespoke `tx`.

## Worked answers to chapter 5

### 5A - helper contract

Both tests pass against current code. The first kills the `issue-input.js:4` mutant because `parseOptionalDate(0)` must throw at line 5 (`typeof value !== "string"`); with `!value` it returns `null` first. The second documents that `parseOptionalSafeInt` delegates to `Number()`, so `"1e3"`, `"0x10"`, `"0b11"` and `" 5 "` are valid story points. Whether that is acceptable is a product decision; if not, add `/^\d+$/` for strings at line 13 and flip those asserts to `assert.throws`.

### 5B - late bad shapes

All four bodies fail inside the field loop (`route.js:186-208` or the helpers) before any relation lookup, so `calls.transaction` stays 0. The point of the exercise is the mutation: without line 200, `"SHIPPED"` reaches the board lookup at line 242 and the harness's board has no `columns`, giving a 500. Against a real database it would reach `tx.issue.update` and fail on the enum. Either way the client gets the wrong status, and before your test nothing noticed.

### 5C - self-assignment

`updates.assigneeId === "actor"` equals `ctx.state.user.id`, so line 252 skips the notification while the activity loop at line 251 still records the change. One activity, one transaction, zero notifications.

### 5D - POST repair

A minimal guard after line 55: `if (!ISSUE_PRIORITIES.has(priority) || !ISSUE_STATUSES.has(status)) return fail("Invalid priority or status", 400);` turns the red case green and keeps all thirteen shipped cases passing (verified). A complete repair validates the raw types first (so `priority: 5` is a 400, not a `TypeError` 500), scopes `assigneeId`, `sprintId` and `labelIds` the way PATCH does, and moves the activity and notification writes (lines 111-129) inside the transaction.

### 5E and 5F

The tables in chapter 5 are the answers; each row was run. The lesson of 5E is that a snapshot can fail for a reason unrelated to the behaviour you meant to observe: restoring the old `api.js` breaks module linking, not the status rule, so it tells you nothing about case 195. The lesson of 5F is the two rows marked "nothing fails" or covered only by your new tests: a green suite is evidence about the cases it contains and silent about the rest.

## Senior review: verified findings outside the repair

Each item was read in the cited source on 2026-10-06. Severity is for a deployed multi-user version of this app; as a local demo, most are documented limits.

1. **Identity is caller-supplied (high).** `requireUser` (`src/lib/server/access.js:22-31`) takes the user id from the `x-user-id` header, then `body.userId`, then `query.userId`, and otherwise falls back to the oldest user. Any client can act as any user, so every role check downstream is advisory. Line 28 also runs the fallback query on every request, even when an id was supplied. Fix: resolve identity from a verified session before the middleware chain and ignore body/query ids.
2. **The handler VIEWER checks are unreachable (low, misleading).** PATCH (`issues/route.js:148`), POST (`:44`), move (`move/route.js:13`) and plan (`sprints/plan/route.js:12`) all re-check `role === "VIEWER"`, but each passes `["OWNER", "ADMIN", "MEMBER"]` to `requireProjectAccess` (`issues/route.js:272`, `:143`; `move/route.js:91`; `plan/route.js:65`), which already returns `403 "Insufficient project role"`. The test harness hides this because its access override always sets `role: "MEMBER"`. Pick one place for the rule.
3. **POST bypasses everything the PATCH repair added (medium).** `issues/route.js:53-55` accepts any `priority`/`status` string and any `assigneeId`; line 77 takes any `sprintId`; line 88 turns any truthy `dueDate` into `new Date(...)` without an `Invalid Date` check; lines 98-105 insert caller-supplied `labelIds` without checking they belong to the project; and lines 111-129 write activity and notification after the transaction through the root client. Line 92 defaults `position` to `Date.now()` (about 1.76e12), far beyond the 2,147,483,647 cap the repaired helpers enforce for `Int` fields; confirm against a real database before relying on a POST without `position`.
4. **PATCH scope checks run outside the transaction (low).** The assignee and sprint lookups (`issues/route.js:232-239`) and the status-to-column lookup (`:241-245`) use the root `prisma`, then the write happens in `$transaction` at line 249. A membership removed between the two is not noticed. Moving those reads onto `tx` narrows the window; only a constraint or re-check in the write closes it.
5. **A PATCH status change leaves the board order stale (medium, user-visible).** Lines 241-245 set `columnId` but not `position`, so the issue keeps its old position number in the new column, and when no column matches the status `columnId` becomes `null` and the issue drops off the board. The move route renormalizes positions (`move/route.js:54-63`); PATCH does not.
6. **Move audit is outside the transaction and loses the old value (low).** `move/route.js:74-82` writes the MOVED activity after the transaction through the root client and hard-codes `oldValue: null`, so the history cannot say where the card came from.
7. **Two encodings for "no sprint" in one audit table (low).** Sprint planning writes `"none"` (`sprints/plan/route.js:141-142`); PATCH writes `null` for the same field (`issues/route.js:222-223`). Any report over `IssueActivity` must handle both.
8. **No expected-version check on PATCH (medium under concurrency).** The `where` at line 250 matches on `id` only, so two editors both succeed and the later one silently wins, with old values in its activity rows taken from a stale read at line 157.
