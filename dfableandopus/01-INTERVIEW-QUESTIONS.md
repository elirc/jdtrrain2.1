# Interview questions: issue tracker write routes

26 questions with model answers, marked **junior** or **mid**. Every technical answer points at a real file and line.

## Group A: screening (7)

### A1. What is the data model? **junior**

A workspace contains projects; a project has one board with columns and many sprints; issues belong to a project and optionally to a sprint, a column and a parent issue. `model Issue` (`prisma/schema.prisma:173`) carries `workspaceId`, `projectId`, `sprintId`, `parentId`, `reporterId`, `assigneeId`, `columnId`, plus `number`, a unique `key`, `title`, `description`, `status`, `priority`, `storyPoints`, `dueDate`, `position`, `estimateMin` and `attachments`. Around it sit `IssueComment`, `IssueActivity` (the audit trail), `Notification`, `TimeEntry` and `Label` through the `IssueLabel` join table.

The two things worth calling out: `status` is duplicated as an enum on the issue and as the column the issue sits in, and `position` is an integer the move route rewrites for every sibling.

### A2. Describe the request path. **junior**

Every API file exports `const METHOD = createApiHandler(handler, middlewares)`. `createApiHandler` (`src/lib/server/api.js:18`) parses the URL, and for anything that is not GET or HEAD it parses the JSON body, returning "Malformed JSON body" on a parse failure and "JSON body must be an object" for an array or a non-object (lines 27 and 30). It builds a `ctx` with `request`, `url`, `query`, `body` and an empty `state`, runs each middleware in order, and if a middleware returns a `Response` it short-circuits. Otherwise the handler runs and a plain object return is wrapped with `json(output ?? {})` on line 56.

### A3. Where does authorization happen? **junior**

In the middleware array, before the handler body. `requireUser` (`src/lib/server/access.js:22`) resolves a user from an `x-user-id` header, the body or the query, falling back to the oldest user, and fails 401 if there is none. `requireProjectAccess(allowedRoles)` (line 71) finds the project, loads the caller's `workspaceMember` row for that project's workspace, and fails 403 for a missing membership or an insufficient role (lines 92-98). It puts `project`, `workspaceId` and `membership` on `ctx.state`, which is why the handler can write `ctx.state.project.id` without another lookup.

Say the limit out loud: `requireUser` trusts a header, so this is a development identity stand-in, not authentication.

### A4. VIEWER is in the allowed roles for PATCH but viewers cannot edit. How? **junior**

Two layers. The middleware `requireProjectAccess(["OWNER", "ADMIN", "MEMBER"])` on `src/app/api/issues/route.js:272` already excludes VIEWER, and the handler's first statement checks the role again and returns "Viewers cannot update issues" with 403 (line 148). The duplicate is cheap insurance: the day someone relaxes the middleware list to let viewers read through the same handler, the write branch still refuses.

### A5. What does PATCH do when a field is sent with the value it already has? **mid**

Nothing, deliberately. The loop compares the normalized next value with the existing one, and when they match it deletes the field from `updates` (`src/app/api/issues/route.js:227`). If nothing is left, the route returns the existing issue at line 247 without opening a transaction. That means no write, no activity row and no published event for a no-op patch, which is what "actual PATCH preserves omission, no-op, null clearing, and transactional activity" (`tests/issue-routes.test.mjs:137`) asserts.

### A6. How does the client clear a field? **junior**

By sending an explicit `null`. `parseOptionalSafeInt` and `parseOptionalDate` both start with `if (value === null || value === "") return null;` (`src/lib/server/issue-input.js:12` and `4`), and the assignee and sprint branch accepts `null` or a non-empty trimmed string (`src/app/api/issues/route.js:203-208`). Omitting the key means "do not touch it", because the loop is guarded by `Object.prototype.hasOwnProperty.call(ctx.body, field)` on line 184. Omitted and explicitly null are different requests, and the code keeps them different.

### A7. What is `publish` actually publishing to? **junior**

An in-process event hub. `src/lib/server/events.js:27` looks up a `Set` of listeners for a channel on `globalThis.__eventHub` and calls each one synchronously. It is fine for one dev server and it is not a message broker: no persistence, no delivery guarantee, and nothing crosses a process boundary.

## Group B: deep dive (9)

### B1. What did the worked change fix? **mid**

Four things in the PATCH path, all visible by diffing against `astraupskill/snapshots/src__app__api__issues__route.js.txt`. The original ran every field through `toIntOrNull` or a truthiness check and then wrote it, so `storyPoints: -1` and `assigneeId: []` reached the database. It created the audit rows by calling `createIssueActivity(...)` with the default client while building `activityTasks`, so the activity writes started before and outside the issue update. The update itself was a bare `prisma.issue.update`, so the row, its audit rows and the notification were three unrelated writes; because the activity inserts were already in flight, a failed update could still leave audit rows for a change that never happened. And an unchanged field stayed in `updates`, so a same-value patch still issued an `UPDATE` (the repair deletes it and returns early at `src/app/api/issues/route.js:247`). `publish` already ran after the awaited writes in the original; that ordering was not the defect.

### B2. And the fix? **mid**

Validate, then write once. Every field is normalized and checked in the loop before anything is written, so a bad shape throws a `ClientError` and the route never reaches `prisma.$transaction`. The transaction at `src/app/api/issues/route.js:249` now contains the issue update, every activity row created with `client: tx` (line 251), and the assignment notification. `publish` moved below it (line 265) so an event is only emitted for a committed change. The suite asserts the negative directly: the malformed-input case ends with `assert.equal(calls.transaction, 0)` (`tests/issue-routes.test.mjs:117`).

### B3. Why does `createIssueActivity` take a `client` parameter? **mid**

Because the same helper is used inside and outside a transaction. It defaults to `client = prisma` (`src/lib/server/activity.js:13`) and calls `client.issueActivity.create(...)` (line 15). PATCH passes `client: tx` so the audit row commits or rolls back with the issue row. The move route calls it with no client (`src/app/api/issues/move/route.js:74`), so the move's activity row is written after the transaction and is not covered by it. That asymmetry is real and `astraupskill/VERIFICATION.md` names it: move activity remains outside its transaction.

### B4. Walk me through the move route. **mid**

After the role check, it requires a non-empty `issueId` and `columnId` (`src/app/api/issues/move/route.js:18`) and then opens a transaction. Inside: load the issue and confirm it belongs to this project or throw `ClientError("Issue not found", 404)`; load the target column and the project's board and confirm the column belongs to that board, or 404; load the siblings in the destination column ordered by position, excluding the moved issue; clamp the requested position with `boundedInsertAt(toPosition, siblings.length)` on line 47; splice the issue into that array; then write every row's new `position`, `columnId` and `status` in a sequential loop. Activity and `publish` follow after the commit.

### B5. Why is that loop not `Promise.all`? **mid**

The comment on `src/app/api/issues/move/route.js:51-53` gives the reason and it is the right one: an interactive transaction client owns a single connection, so the statements queue on it regardless. `Promise.all` does not make them parallel, it only submits them all before inspecting any result. Three costs follow: submission order stops being your order, a rejection in the middle leaves the other promises in flight against a transaction that is rolling back, and you lose the ability to stop early. `astraupskill/03-WORKED-CHANGE.md` has the full argument under "One connection, one statement at a time".

### B6. Why is `toPosition` validated in `boundedInsertAt` and not in the route? **mid**

Because the rule needs the sibling count. `boundedInsertAt(value, siblingCount)` (`src/lib/server/issue-input.js:18`) returns 0 for an omitted value, rejects anything that is not a number or a non-blank numeric string, rejects non-safe integers and negatives, and then clamps with `Math.min(Number(value), siblingCount)`. The route deliberately has no second copy of that check, and the comment on `src/app/api/issues/move/route.js:21-23` says why: a duplicate is one more place to forget. The honest cost, which `astraupskill/02-CONCEPTS.md` records, is that the rejection now happens a few reads into the transaction. No write has been issued at that point, so the status, the writes and the publishes are unchanged, and `tests/issue-routes.test.mjs:314` asserts exactly that: 400, the exact body, `issueUpdates.length === 0` and `published.length === 0`.

### B7. What does `createApiHandler` do with a thrown error, and why that range? **mid**

`src/lib/server/api.js:58` keeps the thrown `status` only when it is an integer between 400 and 499; anything else becomes 500. Line 59 then discards the message for a 500 and returns "Request failed". The reason is that a 4xx status is a statement the application made deliberately, usually through `ClientError` (line 11), while a 500 is whatever the database or the runtime threw, and those messages leak schema names, file paths and sometimes data. A thrown 302 is not a redirect a client should follow, it is a bug, so it is sanitized too; "actual API handler trusts only client error statuses and sanitizes unknown statuses" (`tests/issue-routes.test.mjs:195`) pins both halves.

### B8. `parseOptionalSafeInt("")` returns `null` but `parseOptionalSafeInt(" ")` throws. Defend that. **mid**

An emptied number input in a browser form arrives as `""`, and the user means "clear this". A string of spaces is not a cleared field, it is nonsense, so line 13 rejects it. `0` is a real value and survives, because the guard is `value === null || value === ""` rather than a falsy check. That distinction is the whole reason the helper exists: the original code used `toIntOrNull`, which is still in the file at `src/app/api/issues/route.js:14` for the POST path and treats `""` and `null` alike without rejecting anything.

### B9. What breaks if `oldValue: comparablePrev === null || comparablePrev === undefined ? null : String(comparablePrev)` becomes `comparablePrev ? String(comparablePrev) : null`? **mid**

The audit trail starts lying about zero and empty string. That truthy form is what the original code had, and it records "storyPoints changed from null to 3" when the previous value was actually `0`. The current form at `src/app/api/issues/route.js:222-223` only maps genuine null and undefined to null. This is the project's recurring lesson: `astraupskill/02-CONCEPTS.md` has a glossary entry for nullish versus truthy, and chapter 5's reversible-edit drill ends by pointing out that every bug in its list is a version of `!value`.

## Group C: behavioral, STAR (5)

### C1. Tell me about making a write path safe. **mid**

*Situation:* the PATCH endpoint updated an issue, then wrote audit rows, then created a notification, then published an event, as four independent operations with no transaction. *Task:* make a failed update leave nothing behind. *Action:* moved the issue update, the activity rows (passing `client: tx`) and the notification into one `prisma.$transaction` (`src/app/api/issues/route.js:249-263`) and moved `publish` after it. *Result:* the failure case is a test, not a hope: "actual PATCH rejects a late invalid relation and sanitizes unexpected persistence errors" (`tests/issue-routes.test.mjs:161`) makes the update throw and asserts no activity, no notification and no publish, with a sanitized 500 on the wire.

### C2. Tell me about a validation bug that only shows up in production data. **mid**

*Situation:* the field loop coerced instead of checking, so `storyPoints: -1`, `estimateMin: 2147483648` and `assigneeId: 42` all became database writes. *Task:* reject them at the boundary without inventing a second schema language. *Action:* wrote `parseOptionalSafeInt` and `parseOptionalDate` as small explicit helpers (`src/lib/server/issue-input.js:3-16`) and made the relation fields require null or a trimmed non-empty string. *Result:* eight hostile bodies in one test now return 400 with `calls.transaction === 0` (`tests/issue-routes.test.mjs:117`), so the proof is that the database was never reached, not just that the status was right.

### C3. Tell me about removing duplicated code that was actually load-bearing. **mid**

*Situation:* the move route validated `toPosition` inline and `boundedInsertAt` validated it again with slightly different wording. *Task:* keep one boundary without changing the observable contract. *Action:* deleted the inline check and left `boundedInsertAt` as the single owner; because the helper's error carries `status: 400`, `createApiHandler` still returns `400 {"error":"Invalid position"}`. *Result:* a new regression case covers `-1`, `1.5`, `"  "`, `true` and `[]` returning 400 with no writes, and an omitted `toPosition` inserting at position 0 (`tests/issue-routes.test.mjs:314`). The cost, written into `astraupskill/02-CONCEPTS.md` rather than hidden, is that the rejection moved a few reads inside the transaction.

### C4. Tell me about a test suite you did not trust and what you did about it. **mid**

*Situation:* the route tests load the real modules through `vm.SourceTextModule` with Prisma and the event hub replaced by fixtures, which makes them powerful and makes it easy to write a test that agrees with the code rather than testing it. *Task:* prove the suite fails against the old behaviour. *Action:* kept byte copies of the pre-repair files in `astraupskill/snapshots/` and wrote a red-first exercise that restores one, predicts which named cases fail and why, then restores the repair. *Result:* a learner can watch `# pass 13 / # fail 0` become a specific set of failures, and each failure maps to one named original defect.

### C5. Tell me about something you could not verify and how you reported it. **junior**

*Situation:* the project ships without `node_modules`, and the copied dependency tree used for verification lost a transitive package, so `npm run lint` could not run. *Task:* decide what to claim. *Action:* ran `npm test` and reported `13 / 13 / 0`, then stated plainly that lint was not observed, named the exact missing package and why the offered install path could not run non-interactively, and noted that the edits were three lines in one route file plus two test additions. *Result:* the record distinguishes what was observed from what was reasoned, which is the only version of a verification note worth reading.

## Group D: the follow-ups (5)

### D1. "You said validation happens before the transaction. Is that true for every route?" **mid**

No, and I would not claim it is. It is true for PATCH. In the move route the identity checks happen inside the transaction because the position clamp needs a read (`src/app/api/issues/move/route.js:47`), and in POST the position default is `Number.isFinite(Number(ctx.body.position)) ? Number(...) : Date.now()` (line 90 of `src/app/api/issues/route.js`), which accepts values PATCH would refuse. `astraupskill/VERIFICATION.md` says POST retains earlier relation and side-effect gaps. The property that does hold everywhere is that no write is issued before the checks that guard it.

### D2. "Two people edit the same issue. What happens?" **mid**

The second write wins silently, and its audit row records an old value read before the first write landed. There is no expected-version check on PATCH; `astraupskill/VERIFICATION.md` states it and `astraupskill/02-CONCEPTS.md` lists optimistic concurrency in its glossary specifically as the thing this project does not have. The fix is a version column on `Issue`, an `If-Match`-style expected version in the body, and an update whose `where` includes that version, returning 409 when it matches no row.

### D3. "Your identity comes from a header. What would you actually ship?" **junior**

A session. `requireUser` accepts `x-user-id`, then `ctx.body.userId`, then `ctx.query.userId`, and falls back to the first user in the table (`src/lib/server/access.js:23-31`), so anybody can be anybody. In production the user comes from a verified session cookie or bearer token resolved before the middleware chain, and the body's `userId` is ignored entirely. The authorization half of `requireProjectAccess` is already the right shape; only the authentication half is a stand-in.

### D4. "Where does the realtime event belong once you have more than one server?" **mid**

Not in `globalThis`. `src/lib/server/events.js:3-9` stores channels on a global map, so a publish only reaches listeners in the same Node process. With two instances, half your users miss the update. The shape stays the same: keep `publish` after the commit, and make its implementation a Redis pub/sub or a broker topic. The delivery question then becomes real, and if the event must not be lost you need an outbox row written inside the same transaction rather than a call after it.

### D5. "How would you replace these hand-written helpers with a schema library?" **mid**

Zod is already a dependency (`package.json`), so this is a live option rather than a hypothetical. One schema per route body, parsed at the top of the handler, replaces the field loop's type checks and gives structured issues for a 400 body. Two things must survive the migration: omitted and explicit null have to stay distinguishable, which means `.optional()` and `.nullable()` are different modifiers and not decoration, and the no-op comparison that deletes unchanged fields at `src/app/api/issues/route.js:227` is application logic that no schema can do for you. I would migrate PATCH first because it has the most coverage and the failures would be loud.
