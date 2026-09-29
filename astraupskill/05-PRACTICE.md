# 5. Practice: repair the write routes

Worked answers to every exercise below are in [chapter 6](06-SOLUTIONS-AND-REVIEW.md). Write yours first, including the expected-observation checklist under each exercise - what status, which writes, which activity rows - and only then read the answer.

Use the actual endpoints and JSON shapes from the source. Do not invent a Fastify request or an in-memory repository. The route entry points are [`src/app/api/issues/route.js`](../src/app/api/issues/route.js), [`src/app/api/issues/move/route.js`](../src/app/api/issues/move/route.js), and [`src/app/api/sprints/plan/route.js`](../src/app/api/sprints/plan/route.js).

**Exercise 5A: PATCH shape and scope.** Start with `{"issueId":"i1","title":"New","assigneeId":[]}`. Make the route return 400 before `$transaction`. Repeat with `description: {}`, `storyPoints: -1`, and `sprintId: 0`. Then send `assigneeId: null`, `sprintId: null`, and `description: null` against an issue with values to clear. Finally omit all writable fields or send the existing title and prove there is no update and no activity.

**Exercise 5B: transactional side effects.** Submit `{"issueId":"i1","title":"New title","assigneeId":"u2"}` with a current issue. Assert `tx.issue.update` receives exactly those changes, `createIssueActivity` receives a title activity and an assignee activity through the same transaction client, `tx.notification.create` targets `u2`, and `publish` runs only after the transaction resolves. Make `tx.issue.update` throw and prove there is no activity, notification, or publish and the client receives a sanitized 500.

**Exercise 5C: move and sprint batch.** Call move with a missing issue, then a column whose board belongs to another project. Call planning with `issueIds: ["i1", "foreign"]` and once with a missing ID. All must return 404 and produce no updates or activities. For a valid move, test `toPosition: 99` and verify it clamps to the sibling count; test null, true, [], and `"  "` directly against `boundedInsertAt` and expect rejection.

**Exercise 5D: safe API errors.** Create a handler that throws status 422 and one that throws status 302. The first should preserve its client message and status. The second should become `{ error: "Request failed" }` with 500. A raw SQL or connection message must never reach the response.

## Expected-observation checklist

For each exercise, before you run anything, fill in one row per request:

```text
request                                   | status | tx opened? | issue writes | activity rows | notification | publish
------------------------------------------+--------+------------+--------------+---------------+--------------+--------
5A {issueId, title, assigneeId: []}       |        |            |              |               |              |
5B {issueId, title, assigneeId: "u2"}     |        |            |              |               |              |
5C move {issueId: "missing", ...}         |        |            |              |               |              |
5C move {toPosition: 99} with 2 siblings  |        |            |              |               |              |
5D handler throwing status 302            |        |            |              |               |              |
```

"Tx opened?" is the column people get wrong. A request that fails validation should never reach `prisma.$transaction`, and the route tests assert exactly that with `assert.equal(calls.transaction, 0)`.

## Exercise 5E: red first, against the original code

Every snapshot in [`snapshots/`](snapshots) is a byte copy of a file as it was before the repair. Use them to watch the suite fail, which is the only way to know the suite is testing the repair rather than agreeing with it.

1. Copy `snapshots/src__app__api__issues__route.js.txt` over `src/app/api/issues/route.js`.
2. Run `npm test`. Write down every failing case name and its first assertion message. Predict them first: which of the original behaviours - no field validation before the transaction, activity written outside `tx`, notification for a self-assignment, `publish` before commit - does each failure correspond to?
3. Restore the repaired file and confirm `# pass 13 / # fail 0`.
4. Repeat with `snapshots/src__lib__server__api.js.txt` and the case `actual API handler trusts only client error statuses and sanitizes unknown statuses`.

Then do the reversible version, which is faster to iterate on. Each of these is a one-line edit to the current code:

| Edit | Expected failure |
|---|---|
| In `src/app/api/issues/route.js`, change `createIssueActivity({ ...activity, client: tx })` to `createIssueActivity({ ...activity })` | the transactional-activity case: activity is written through the singleton, so a failing `tx.issue.update` no longer prevents it |
| Move `publish(...)` above the `await prisma.$transaction(...)` | the sanitized-500 case: `published.length` is 1 where 0 is expected |
| In `src/lib/server/api.js:58`, change the status range check to `error?.status ? error.status : 500` | the 302 case: an internal error's redirect status escapes to the client |
| In `src/lib/server/issue-input.js`, change `if (value === null || value === "") return null;` to `if (!value) return null;` | the safe-zero case: `parseOptionalSafeInt(0)` now returns `null`, silently discarding a real zero |

That last row is the one to dwell on. `!value` is true for `0`, `""`, `null`, `undefined`, `NaN` and `false`. Every bug in this chapter's list is some version of it.
