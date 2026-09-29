# Take-home: label editing on PATCH

Time box: 3 to 4 hours. Work in this repository. No new dependencies.

## The brief as a company would write it

Users can attach labels to an issue when they create it: `POST /api/issues` accepts `labelIds` and writes the join rows with `tx.issueLabel.createMany({ ..., skipDuplicates: true })` (`src/app/api/issues/route.js:98-106`). They cannot change them afterwards. `PATCH /api/issues` ignores `labelIds` entirely, because the field is not in `writableFields` (`src/app/api/issues/route.js:171-181`), so the board UI has no way to relabel an issue without deleting and recreating it.

Add label editing to PATCH. The hard part is not the join table, it is making the new field behave like the rest of the endpoint.

## Scope

**1. `labelIds` as a writable field on PATCH.**

The semantics are replacement, not merge: the array the client sends becomes the issue's complete label set. Match the endpoint's existing conventions exactly.

- Omitted means "do not touch". The loop is guarded by `Object.prototype.hasOwnProperty.call(ctx.body, field)` (`src/app/api/issues/route.js:184`), and your field must respect that.
- An empty array means "remove all labels". Decide whether `null` is also accepted and say why in your notes.
- Anything that is not an array of non-empty strings is a 400 before any write, thrown as a `ClientError` (`src/lib/server/api.js:11`) the way the other field checks do.
- A label id that does not exist, or that belongs to another workspace, is a 404 or a 400 with a specific message. Look at how the assignee and sprint checks do it (`src/app/api/issues/route.js:232-239`) and be consistent with them. `Label` is scoped by `workspaceId` and unique on `[workspaceId, name]` in `prisma/schema.prisma`.
- Sending the labels the issue already has, in any order, is a no-op: no write, no activity row, no publish, and no transaction. That is what the existing fields do at line 227 and line 247, and set comparison is your job because the generic comparison on line 215 will not do it for arrays.

**2. Persistence inside the existing transaction.**

The join rows must be written in the same `prisma.$transaction` as the issue update (`src/app/api/issues/route.js:249-263`), using `tx`, not `prisma`. If the issue update fails, the labels must not change. Deleting the removed rows and creating the added ones is fine; replacing all rows every time is also defensible if you say why.

**3. An audit row.**

Produce one `IssueActivity` row for a label change, created through `createIssueActivity` with `client: tx` (`src/lib/server/activity.js:13`). Decide what `oldValue` and `newValue` hold for a set-valued field and defend the choice. Remember the rule the rest of this endpoint follows: an empty value is not null (`src/app/api/issues/route.js:222-223`).

## Acceptance criteria

1. `{ issueId, labelIds: ["l1","l2"] }` on an issue with label `l1` adds `l2`, leaves `l1` alone, writes one activity row and publishes one `issue.updated` event, all after commit.
2. `{ issueId, labelIds: [] }` removes every label and is still a real change: one activity row, one event.
3. `{ issueId, labelIds: ["l2","l1"] }` on an issue already carrying `l1` and `l2` is a no-op with `calls.transaction === 0`.
4. `{ issueId, labelIds: "l1" }`, `{ issueId, labelIds: [42] }` and `{ issueId, labelIds: ["  "] }` each return 400 with no writes.
5. A label id from another workspace is refused with the status you chose, and no labels change.
6. A thrown error from the issue update leaves the labels untouched, mirroring "actual PATCH rejects a late invalid relation and sanitizes unexpected persistence errors" (`tests/issue-routes.test.mjs:161`).
7. All 13 existing cases still pass, unmodified.

## What to submit

- The diff, as a patch or a branch.
- `NOTES.md`, one page at most: your null-versus-empty-array decision, your activity payload decision, what you did not do, and the first thing you would fix with another hour.
- The test output: the `# tests / # pass / # fail` summary.

Run the suite with:

```
npm test
```

which is `node --experimental-vm-modules --test tests/*.test.mjs`. The flag is required because `tests/issue-routes.test.mjs` loads the real route modules through `vm.SourceTextModule`. Add your route cases there, using `configurePrisma(...)` (line 75), which returns a `calls` object with `transaction`, `issueUpdates`, `activities`, `notifications` and `reads`, and gives you a `tx` double; you will need to extend that double with an `issueLabel` stub, and the point of the exercise is partly to see how you do that without disturbing the existing cases. Pure helper tests go in `tests/issue-input.test.mjs`, which needs no flag: `node --test tests/issue-input.test.mjs`.

Do not run `npm run db:reset`. It force-resets and reseeds the database and nothing here needs it.

## Grading rubric

| Criterion | Strong | Weak |
|---|---|---|
| Omitted vs empty vs null | All three are distinct and each has a test | Uses a truthiness check and collapses `[]` into "no change" |
| Validation before writes | A bad `labelIds` returns 400 with `calls.transaction === 0` asserted | Asserts only the status code |
| Transactional integrity | Join rows written with `tx` inside the existing transaction; a failed update leaves labels unchanged | Uses `prisma` inside the callback, or a second transaction |
| No-op detection | Order-insensitive set comparison, proven with a reordered array | Compares arrays with `===` or `JSON.stringify` on unsorted input |
| Scoping | Labels are checked against the issue's workspace, not just for existence | Trusts any id the client sends |
| Consistency with the endpoint | Same `ClientError` vocabulary, same activity shape, publish after commit | A new error style or a second publish call |
| Honesty | `NOTES.md` names what is unproven, for example that the fixtures do not prove rollback | Claims transactional guarantees the test harness cannot show |

## Reviewer's notes

I read your tests first, and the assertion I look for is `calls.transaction`. Every reviewer on this codebase has been burned by a 200 that hid a write, and `astraupskill/05-PRACTICE.md` calls the "tx opened?" column the one people get wrong.

Second, the no-op case. Set semantics are where this exercise separates candidates: `["l2","l1"]` against `["l1","l2"]` must be recognised as unchanged, and the generic comparison at `src/app/api/issues/route.js:215` cannot do it because two arrays are never `!==`-equal. If your solution sorts and joins, say so; if it uses two `Set`s and a size check, say that. What I do not want is a change recorded for every patch that mentions labels.

Third, where the join writes live. `tx` inside the transaction callback is the requirement; using the imported `prisma` there is the exact bug this codebase already fixed once, when audit rows were written outside the transaction that wrote the issue.

Last, `NOTES.md`. The test doubles replace Prisma entirely, so they cannot prove that a rollback actually rolls back; `astraupskill/VERIFICATION.md` says the suite cannot prove database rollback, isolation or row constraints. A candidate who writes that sentence themselves, and names what they would check against a real database, is telling me they know what their green test run means.
