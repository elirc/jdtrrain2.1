# 5. Practice: prove and repair the write routes

Worked answers are in [chapter 6](06-SOLUTIONS-AND-REVIEW.md). Write yours first, including the expected-observation row for each request, and only then read the answer.

Use the actual endpoints and JSON shapes from the source; do not invent a Fastify request or an in-memory repository. The entry points are [`src/app/api/issues/route.js`](../src/app/api/issues/route.js), [`src/app/api/issues/move/route.js`](../src/app/api/issues/move/route.js), and [`src/app/api/sprints/plan/route.js`](../src/app/api/sprints/plan/route.js).

Every **Check** below needs only Node 22: no `pnpm install`, no database, no dev server. The route harness needs `--experimental-vm-modules`; the helper file does not. Baseline before you start:

```bash
node --experimental-vm-modules --test tests/*.test.mjs   # expect: # pass 13, # fail 0
```

Revert every source edit you make in 5A-5F with `git checkout -- src` before moving on, and delete your practice tests (or keep them on a branch) when you finish.

## Expected-observation checklist

Before running anything, fill in one row per request:

```text
request                                   | status | tx opened? | issue writes | activity rows | notification | publish
------------------------------------------+--------+------------+--------------+---------------+--------------+--------
{issueId, title, assigneeId: []}          |        |            |              |               |              |
{issueId, title, assigneeId: "u2"}        |        |            |              |               |              |
{issueId, assigneeId: "actor"} (self)     |        |            |              |               |              |
move {issueId: "missing", ...}            |        |            |              |               |              |
move {toPosition: 99} with 2 siblings     |        |            |              |               |              |
POST {title, priority: "bogus"}           |        |            |              |               |              |
```

"Tx opened?" is the column people get wrong. A request that fails validation should never reach `prisma.$transaction`, and the route tests assert exactly that with `assert.equal(calls.transaction, 0)`.

## Exercise 5A: pin the helper contract (easy mode)

**Goal.** Line 4 of `src/lib/server/issue-input.js` (`parseOptionalDate`) and line 12 (`parseOptionalSafeInt`) both read `if (value === null || value === "") return null;`. Changing line 12 to `if (!value)` is caught by the shipped suite. Changing line 4 to `if (!value)` is **not**: all 13 tests still pass, yet `dueDate: 0` and `dueDate: false` would silently clear the due date instead of returning 400. Write a test that kills that surviving mutant, and pin the numeric-string behaviour of `parseOptionalSafeInt` so nobody changes it by accident.

Create `tests/practice-input.test.mjs`:

```js
import assert from "node:assert/strict";
import test from "node:test";
import { parseOptionalDate, parseOptionalSafeInt } from "../src/lib/server/issue-input.js";

test("practice 5A: parseOptionalDate rejects falsy non-strings instead of clearing", () => {
  for (const value of [0, false]) {
    assert.throws(() => parseOptionalDate(value), /Invalid dueDate/);
  }
  assert.equal(parseOptionalDate(""), null);
});

test("practice 5A: numeric strings go through Number(), so these are accepted today", () => {
  assert.equal(parseOptionalSafeInt("1e3", "storyPoints"), 1000);
  assert.equal(parseOptionalSafeInt("0x10", "storyPoints"), 16);
  assert.equal(parseOptionalSafeInt(" 5 ", "storyPoints"), 5);
});
```

**Check.** `node --test tests/practice-input.test.mjs` gives `# pass 2`. Then change line 4 to `if (!value) return null;` and run it again: the first case fails, while the two shipped files still report 13/13. Revert line 4.

The second test is a characterization, not an endorsement: `"1e3"`, `"0x10"` and `" 5 "` are accepted because `Number()` accepts them. Decide whether story points should accept hex before you "fix" it.

## Exercise 5B: late bad shapes never open a transaction

**Goal.** The shipped malformed-body test (`tests/issue-routes.test.mjs:117`) never sends an invalid `status` or `dueDate`. Delete the throw at `src/app/api/issues/route.js:200` (`if (!allowed.has(nextValue)) throw ...`) and all 13 shipped tests still pass. Close that gap. Append to `tests/issue-routes.test.mjs` (it must live there to reuse `configurePrisma`, `request` and `issueRoute`):

```js
test("practice 5B: PATCH rejects late bad shapes before any transaction", async () => {
  for (const body of [
    { issueId: "i1", title: "New", description: {} },
    { issueId: "i1", title: "New", sprintId: 0 },
    { issueId: "i1", title: "New", status: "SHIPPED" },
    { issueId: "i1", title: "New", dueDate: "not a date" },
  ]) {
    const calls = configurePrisma();
    const result = await responseBody(await issueRoute.namespace.PATCH(request(body)));
    assert.equal(result.status, 400, JSON.stringify(body));
    assert.equal(calls.transaction, 0);
    assert.equal(published.length, 0);
  }
});
```

**Check.** `node --experimental-vm-modules --test tests/issue-routes.test.mjs`: the new case passes. Replace line 200 with a comment and re-run: `practice 5B` fails with `expected: 400, actual: 500` (the unknown status reaches the board-column lookup). Revert.

## Exercise 5C: self-assignment audits but does not notify

**Goal.** Line 252 sends an assignment notification only when `updates.assigneeId !== ctx.state.user.id`. No shipped test assigns the actor to themself, so removing that clause survives the suite. Append:

```js
test("practice 5C: self-assignment writes activity but no notification", async () => {
  const calls = configurePrisma({ assignee: { userId: "actor" } });
  const result = await responseBody(await issueRoute.namespace.PATCH(request({ issueId: "i1", assigneeId: "actor" })));
  assert.equal(result.status, 200);
  assert.equal(calls.transaction, 1);
  assert.equal(calls.activities.length, 1);
  assert.equal(calls.notifications.length, 0);
});
```

**Check.** Passes as written. Delete ` && updates.assigneeId !== ctx.state.user.id` from line 252 and re-run: `practice 5C` fails with `expected: 0, actual: 1`. Revert.

## Exercise 5D: red first, then repair POST

**Goal.** POST `/api/issues` (`route.js:42-144`) was outside the repair. It upper-cases `priority` and `status` (lines 53-54) but never checks them against `ISSUE_PRIORITIES` / `ISSUE_STATUSES`. With the real Prisma client the enum mismatch would surface as a sanitized 500 from inside the transaction; the client deserves a 400 before any write. Write the red test first:

```js
test("practice 5D (red until POST is repaired): POST rejects an unknown priority", async () => {
  const created = [];
  configurePrisma();
  prisma.issueActivity = { create: async (args) => args };
  prisma.notification = { create: async (args) => args };
  prisma.$transaction = async (callback) => callback({
    project: { update: async () => ({ key: "P", issueCounter: 7 }) },
    board: { findUnique: async () => ({ columns: [{ id: "c1", status: "BACKLOG", position: 0 }] }) },
    issue: { create: async ({ data }) => { created.push(data); return { id: "new", ...data }; } },
    issueLabel: { createMany: async () => ({ count: 0 }) },
  });
  const result = await responseBody(await issueRoute.namespace.POST(request({ title: "Bad", priority: "bogus" }, "POST")));
  assert.equal(result.status, 400);
  assert.equal(created.length, 0);
});
```

**Check.** Before your repair this case fails with `expected: 400, actual: 200` (the harness's fake `issue.create` accepts anything). Add one guard after line 55 that rejects a priority or status outside the two sets, re-run, and the whole file passes. A complete repair also handles a non-string `priority`: `priority: 5` currently throws `TypeError` on `.toUpperCase()` and becomes a 500.

## Exercise 5E: red first, against the original code

Every file in [`snapshots/`](snapshots) is a byte copy of a route or helper **before** the repair (the `package.json` copy predates the `test` script). Restoring one shows which cases depend on that repair. Copy a snapshot over its source file, run the full suite with the flag, write down the failing case names, then `git checkout -- src`. Predict first. The results below were verified with Node 22.16 on 2026-10-06; cases are named by their line in `tests/issue-routes.test.mjs`:

| Snapshot restored | Failing cases | Why |
|---|---|---|
| `src__app__api__issues__route.js.txt` | 117, 137, 161, 208 (4 of 13) | no field validation and no transaction: bad bodies reach the root `prisma.issue.update`, which the root mock does not define, so they surface as 500 instead of 400; activity uses the default client |
| `src__app__api__issues__move__route.js.txt` | 176, 314 | foreign column accepted and a plain `Error` becomes 500; `Number(toPosition) \|\| 0` accepts `-1`, `true`, `[]` |
| `src__app__api__sprints__plan__route.js.txt` | 176, 270, 295 | no project check on the issue set; every id is updated and audited, changed or not |
| `src__lib__server__activity.js.txt` | 137, 270 | no `client` parameter, so activity goes through the singleton, outside `tx` |
| `src__lib__server__api.js.txt` | the whole route file fails to load | the repaired routes import `ClientError`, which the old `api.js` does not export (`SyntaxError: ... does not provide an export named 'ClientError'`); the three helper cases still pass |

Two predictions people usually get wrong: the original PATCH already skipped self-assignment notifications and already published after its writes. Its defect was that activity inserts were started *before* `prisma.issue.update` and never joined a transaction, so a failed update could still leave audit rows behind.

## Exercise 5F: one-line mutations

Each row is a one-line edit to the current code. Predict the failing case, run, revert.

| Edit | Verified result |
|---|---|
| `route.js:251`: `createIssueActivity({ ...activity, client: tx })` becomes `createIssueActivity({ ...activity })` | case 137 fails, `expected: 200, actual: 500`: the root mock has no `issueActivity`, so the write throws. Against a real database it would succeed outside the transaction, which is the bug |
| Move the `publish(...)` block (`route.js:265-268`) above `const issue = await prisma.$transaction(` in PATCH, using `existing.id` (there is no `issue` yet) | case 161 fails, `expected: 0, actual: 1` on `published.length`: a rolled-back update was announced |
| `api.js:58`: status expression becomes `error?.status ? error.status : 500` | case 195 fails: the 302 escapes to the client |
| `issue-input.js:12` becomes `if (!value) return null;` | helper case 1 fails, `expected: 0, actual: null`: a real zero is discarded |
| `issue-input.js:4` becomes `if (!value) return null;` | **nothing fails** in the shipped suite, which is why 5A exists |
| Insert `if (!Object.prototype.hasOwnProperty.call(ctx.body, "assigneeId")) ctx.body.assigneeId = null;` before the field loop (`route.js:183`) | cases 137 and 208 fail (`expected: 0, actual: 1` transactions): an unrelated edit now unassigns the issue |

`!value` is true for `0`, `""`, `null`, `undefined`, `NaN` and `false`. Most bugs in this chapter are some version of it.
