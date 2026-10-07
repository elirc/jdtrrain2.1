# 3. Read the repaired boundaries

Open [`src/lib/server/issue-input.js`](../src/lib/server/issue-input.js). The critical checks are small but observable:

```js
export function parseOptionalSafeInt(value, field) {
  if (value === null || value === "") return null;
  if ((typeof value !== "number" && typeof value !== "string") || (typeof value === "string" && value.trim() === "")) throw invalid(`Invalid ${field}`);
  if (!Number.isSafeInteger(Number(value)) || Number(value) < 0 || Number(value) > 2147483647) throw invalid(`Invalid ${field}`);
  return Number(value);
}

export function boundedInsertAt(value, siblingCount) {
  if (value === undefined) return 0;
  if ((typeof value !== "number" && typeof value !== "string") || (typeof value === "string" && value.trim() === "") || !Number.isSafeInteger(Number(value)) || Number(value) < 0) throw invalid("Invalid position");
  return Math.min(Number(value), siblingCount);
}
```

The first function distinguishes a clear value from invalid input and rejects negative values after numeric conversion. The second keeps omission as the default while refusing JavaScript coercions such as `Number(null)`, `Number(true)`, and `Number([])`. Its clamp is intentional for insertion at or beyond the end of a sibling list.

In [`src/app/api/issues/route.js`](../src/app/api/issues/route.js), PATCH validates supplied fields before relation lookups and before `$transaction`. Description accepts a string or null; assignee and sprint accept null or a trimmed nonempty string. Existing values are compared with the normalized next values. When they differ, the route creates activity data with correct null and zero handling. Equal values are deleted from `updates`; an all-equal patch returns the existing record with no activity.

The transaction keeps the actual side effects together:

```js
const issue = await prisma.$transaction(async (tx) => {
  const changed = await tx.issue.update({ where: { id: existing.id }, data: updates, include: issueInclude });
  for (const activity of activityData) await createIssueActivity({ ...activity, client: tx });
  if (Object.prototype.hasOwnProperty.call(updates, "assigneeId") && updates.assigneeId && updates.assigneeId !== ctx.state.user.id) {
    await tx.notification.create({ data: { /* assignment fields */ } });
  }
  return changed;
});
publish(`project:${ctx.state.project.id}`, { type: "issue.updated", issueId: issue.id });
```

### One connection, one statement at a time

The move route rewrites every sibling's position. It used to do that with `await Promise.all(nextOrder.map((entry, index) => tx.issue.update(...)))`. It now does it sequentially:

```js
// Sequential, not Promise.all: an interactive transaction client owns one
// connection, so parallel writes on it are serialised anyway and a rejection
// in the middle of the batch leaves the other promises unhandled.
for (const [index, entry] of nextOrder.entries()) {
  await tx.issue.update({
    where: { id: entry.id },
    data: { position: index, columnId: targetColumn.id, status: targetColumn.status },
  });
}
```

`Promise.all` over an interactive transaction client is a habit worth unlearning. An interactive transaction holds **one** database connection for its whole life, so the statements cannot actually run in parallel - they queue on that connection, and the only thing `Promise.all` adds is that every statement is *submitted* before any result is inspected. Three consequences follow. Ordering becomes whatever the driver's queue decides rather than what you wrote, which matters the moment the rows have a uniqueness constraint (positions here do not, today). A failure in the middle rejects `Promise.all` immediately while the remaining updates are still in flight against a transaction that is being rolled back, producing unhandled rejections and confusing errors in the log. And you lose the ability to stop early: a sequential loop that hits a `ClientError` on the second row never sends the third.

The column check changed too. The pre-repair file ([`snapshots/src__app__api__issues__move__route.js.txt`](snapshots/src__app__api__issues__move__route.js.txt)) only asked whether the column existed:

```js
const targetColumn = await tx.boardColumn.findUnique({ where: { id: columnId } });
if (!targetColumn) {
  throw new Error("Column not found");
}
```

Two defects in four lines: any column id from *any* project's board was accepted, so a member of project A could move an A issue onto project B's board; and a plain `Error` has no `status`, so the wrapper turned an expected not-found into a sanitized 500. The repaired route (`src/app/api/issues/move/route.js:30-34`) loads the project's board as a named `const board` and requires `targetColumn.boardId === board.id`, throwing `ClientError("Column not found", 404)`.

The event follows a returned transaction. Unexpected persistence text is sanitized by [`src/lib/server/api.js`](../src/lib/server/api.js); only 400 through 499 error statuses are trusted as client responses. The move and planner routes use `ClientError` for missing or foreign records so those expected failures become 404.

**Exercise 3.** Explain why `activityData` is inert data before the transaction, why `client: tx` matters, and why `publish` must follow `$transaction`. Include the result of `parseOptionalSafeInt("0", "storyPoints")` and `boundedInsertAt(99, 2)`.
