# Code reading drill: issue tracker write routes

Six drills for a screen-share round. Answer before opening the `<details>`. Drills 3 and 6 contain code that has been deliberately altered; the rest is copied from this repository at the lines given.

## Drill 1: explain this handler wrapper

From `src/lib/server/api.js:43-61`.

```js
    try {
      for (const middleware of middlewares) {
        const result = await middleware(ctx);
        if (result) {
          return result;
        }
      }

      const output = await handler(ctx);
      if (output instanceof Response) {
        return output;
      }

      return json(output ?? {});
    } catch (error) {
      const status = Number.isInteger(error?.status) && error.status >= 400 && error.status <= 499 ? error.status : 500;
      const message = status === 500 ? "Request failed" : (error?.message || "Request failed");
      return fail(message, status);
    }
```

Say what the middleware return convention is, and why the status range is 400 to 499 rather than "any status the error carries".

<details>
<summary>Answer</summary>

The convention is falsy to continue, a `Response` to stop. `requireProjectAccess` returns `null` on success and `fail(...)` on refusal (`src/lib/server/access.js:93` and `103`), so the chain reads as a series of gates and the handler only runs when every gate passed.

The status range exists because a 4xx is a decision the application made, usually by throwing `ClientError` (`src/lib/server/api.js:11`) or one of the input helpers' errors, which carry `status: 400` (`src/lib/server/issue-input.js:1`). Anything else on a thrown object is untrusted: a driver error, a library that sets `status` for its own reasons, or a 3xx that would tell the client to follow a redirect that does not exist. For those the message is discarded too, on the line above, because database errors carry schema names and sometimes row values. "actual API handler trusts only client error statuses and sanitizes unknown statuses" (`tests/issue-routes.test.mjs:195`) tests a thrown 422 passing through and a thrown 302 becoming a flat 500.

Note what is outside the `try`: the body parsing on lines 23-32 returns its own 400s directly, so a malformed body never reaches a middleware.
</details>

## Drill 2: explain this loop

From `src/app/api/issues/route.js:209-228`.

```js
        updates[field] = nextValue;

        const prevValue = existing[field] ?? null;
        const comparablePrev = prevValue instanceof Date ? prevValue.toISOString() : prevValue;
        const comparableNext = nextValue instanceof Date ? nextValue.toISOString() : nextValue;

        if (comparablePrev !== comparableNext) {
          activityData.push({
              issueId: existing.id,
              userId: ctx.state.user.id,
              type:
                field === "status" ? ActivityType.STATUS_CHANGED : ActivityType.UPDATED,
              field,
              oldValue: comparablePrev === null || comparablePrev === undefined ? null : String(comparablePrev),
              newValue: comparableNext === null || comparableNext === undefined ? null : String(comparableNext),
              message: `${ctx.state.user.name} changed ${field}`,
          });
        } else {
          delete updates[field];
        }
```

Three questions: why `??` and not `||` on the `prevValue` line, why dates are compared as ISO strings, and what the `else` branch buys.

<details>
<summary>Answer</summary>

`??` only falls through on null and undefined. `||` would replace a stored `0`, `""` or `false` with `null`, which would make a no-op patch on a zero-valued field look like a change and would write a wrong `oldValue` into the audit row. The project's glossary in `astraupskill/02-CONCEPTS.md` has an entry for exactly this, and the practice chapter's reversible-bug list ends by noting that every bug in it is a version of `!value`.

Dates are compared as ISO strings because two `Date` objects are never `!==`-equal even for the same instant, so a raw comparison would report a change on every patch that included `dueDate`. The normalization also means an offset-carrying instant equal to the stored one is correctly seen as unchanged, which "actual PATCH rejects missing and foreign relations and preserves an unchanged date" (`tests/issue-routes.test.mjs:208`) covers.

The `else` branch is what makes a no-op free: the field is removed from `updates`, and when `updates` ends up empty the route returns the existing issue at line 247 without opening a transaction, writing an activity row or publishing an event.
</details>

## Drill 3: spot the bug

This is **not** the code in the repository. One line differs from `src/app/api/issues/route.js:249-263`. Find it and say what a user would observe.

```js
    const issue = await prisma.$transaction(async (tx) => {
      const changed = await tx.issue.update({ where: { id: existing.id }, data: updates, include: issueInclude });
      for (const activity of activityData) await createIssueActivity({ ...activity });
      if (Object.prototype.hasOwnProperty.call(updates, "assigneeId") && updates.assigneeId && updates.assigneeId !== ctx.state.user.id) {
        await tx.notification.create({ data: {
          workspaceId: ctx.state.project.workspaceId,
          userId: updates.assigneeId,
          type: NotificationType.ASSIGNED,
          title: `Assigned to ${changed.key}`,
          body: `${ctx.state.user.name} assigned you to ${changed.title}`,
          metadata: { issueId: changed.id },
        }});
      }
      return changed;
    });
```

<details>
<summary>Answer</summary>

`createIssueActivity({ ...activity })` has lost `client: tx`. The helper defaults to `client = prisma` (`src/lib/server/activity.js:13`), so the audit rows are written on the ordinary connection, outside the transaction that is writing the issue.

What a user observes: when the transaction rolls back, the issue keeps its old values and the history tab shows a change that never happened. It is the hardest class of bug to notice, because the happy path is identical and the divergence only appears on failure. Worse, writing to a second connection while an interactive transaction holds the first is a good way to deadlock on a database that locks the rows involved; SQLite in particular is unforgiving here.

`astraupskill/05-PRACTICE.md` lists removing `client: tx` as one of its four reversible one-line edits precisely because the failing test is specific: the persistence-error case at `tests/issue-routes.test.mjs:161` asserts no activity survives a failed update.
</details>

## Drill 4: predict the response

`POST /api/issues/move` with body `{"projectId":"p1","issueId":"i1","columnId":"c2","toPosition":"  "}` against a project where the issue and column both exist and the destination column has two other issues. What is the status, the body, and how many `tx.issue.update` calls happen?

<details>
<summary>Answer</summary>

400, `{"error":"Invalid position"}`, and zero updates.

The route passes the value to `boundedInsertAt` on `src/app/api/issues/move/route.js:47`. A string whose `trim()` is empty is rejected by the second clause of `src/lib/server/issue-input.js:20`, which throws an error carrying `status: 400`. That propagates out of the transaction callback, `prisma.$transaction` rolls back, and `createApiHandler` maps the 4xx straight through with its message (`src/lib/server/api.js:58`). Nothing after line 47 runs, so no positions are written, no activity row is created and nothing is published.

Two follow-ups an interviewer will add. With `toPosition` omitted entirely, `boundedInsertAt` returns 0 and the issue lands at the top of the column. With `toPosition: 99` and two siblings, the clamp returns 2 and the issue lands at the end; that is "actual move clamps a large insertion and writes the target ordering" (`tests/issue-routes.test.mjs:232`). Both behaviours are in the same regression case as the rejections (line 314).
</details>

## Drill 5: predict the side effects

`PATCH /api/issues` with body `{"projectId":"p1","issueId":"i1","title":"Old title","description":null}` where the issue's title is already `Old title` and its description is already `null`. Fill in the checklist: status, transaction opened, issue writes, activity rows, notification, publish.

<details>
<summary>Answer</summary>

200, no transaction, no writes, no activity, no notification, no publish. The body returned is the existing issue.

Both fields are present in the body, so both enter the loop. `title` normalizes to the same string and `description` to the same null, so both comparisons are equal and both are deleted from `updates` (`src/app/api/issues/route.js:227`). `Object.keys(updates).length === 0` on line 247 returns `{ issue: existing }` before `prisma.$transaction` is ever called.

The reason this drill exists: `astraupskill/05-PRACTICE.md` says the "tx opened?" column is the one people get wrong, and the suite asserts it with `assert.equal(calls.transaction, 0)` rather than trusting the status code. A 200 with a hidden write is still a bug.
</details>

## Drill 6: review this diff

A teammate adds an endpoint for archiving an issue. Find three defects.

```diff
--- a/src/app/api/issues/archive/route.js
+++ b/src/app/api/issues/archive/route.js
@@
+export const POST = createApiHandler(
+  async (ctx) => {
+    const { issueId } = ctx.body;
+    const issue = await prisma.issue.findUnique({ where: { id: issueId } });
+    if (!issue) return fail("Issue not found", 404);
+
+    const updated = await prisma.issue.update({
+      where: { id: issueId },
+      data: { status: "ARCHIVED", columnId: null },
+    });
+    publish(`project:${ctx.state.project.id}`, { type: "issue.archived", issueId });
+    await createIssueActivity({
+      issueId,
+      userId: ctx.state.user.id,
+      type: ActivityType.UPDATED,
+      message: `${ctx.state.user.name} archived ${updated.key}`,
+    });
+    return { issue: updated };
+  },
+  [requireUser, requireProjectAccess()],
+);
```

<details>
<summary>Answer</summary>

1. No project scoping on the lookup. Every other route checks that the row belongs to the caller's project: `if (!issue || issue.projectId !== ctx.state.project.id)` in PATCH (`src/app/api/issues/route.js:164`) and the same check inside the move transaction (`src/app/api/issues/move/route.js:26`). Without it, a member of any project can archive any issue in the database by id, and the middleware cannot help because it only proves access to the project named in the body.
2. `requireProjectAccess()` with no roles, and no VIEWER check in the handler. Compare the write routes, which pass `["OWNER", "ADMIN", "MEMBER"]` and then refuse VIEWER again in the first statement (`src/app/api/issues/route.js:148` and `272`). As written, a viewer can archive issues.
3. `publish` runs before the audit row is written, and neither is in a transaction with the update. The project's rule is the opposite order and one unit of work: write everything inside `prisma.$transaction`, publish after it commits (`src/app/api/issues/route.js:249-265`).

One more thing to raise in the review even though it is not a defect in the diff: `"ARCHIVED"` is not a member of `IssueStatus` in `prisma/schema.prisma`, and the route does not check it against `ISSUE_STATUSES` the way PATCH does (`src/app/api/issues/route.js:197-201`). This write fails at the database, which is the good outcome, but the 500 it produces is sanitized to "Request failed" (`src/lib/server/api.js:59`) and the caller learns nothing.
</details>
