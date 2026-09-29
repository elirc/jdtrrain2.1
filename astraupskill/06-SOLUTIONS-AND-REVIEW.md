# 6. Solutions and review

Exercise 0: the valid title is collected in local `updates`, but the later array-valued `assigneeId` fails the relation-ID shape check. The response is 400, `$transaction` is never entered, and there are no issue, activity, notification, or broadcast writes.

Exercise 1: the PATCH path starts with `createApiHandler`, then access middleware, then the issue read and project comparison. Field parsing and relation scope checks precede `$transaction`. The transaction writes the issue, activity records, and assignment notification through `tx`. The broadcast follows the transaction. The route itself returns `{ issue }` with status 200.

Exercise 2: `storyPoints: -1` is invalid input; `assigneeId: null` is a valid clear; `assigneeId: ""` is invalid rather than a clear; `sprintId: "foreign"` is a scoped-reference failure; and a missing `issueId` or missing record is 400 or 404 depending on whether the field is absent or the record cannot be found. None of the invalid or not-found cases reaches an issue write.

Exercise 3: `activityData` contains plain values, so validation can finish without creating history. `client: tx` routes each activity insert through the same transaction client as `tx.issue.update`; using the imported default Prisma client would escape the transaction. `publish` follows the transaction so subscribers are not notified before commit. `parseOptionalSafeInt("0", "storyPoints")` returns 0, and `boundedInsertAt(99, 2)` returns 2.

Exercise 4: a route-level test must invoke the exported PATCH with a real Request and inspect the mocked `$transaction` counter. A helper-only test can prove `{}` is rejected by a parser but cannot prove the route stopped before its database update. The route test already includes malformed JSON, null and array bodies, invalid description, relation shapes, and negative points.

Exercise 5: the valid patch creates activity for title and assignee and exactly one assignment notification when `u2` differs from the actor. A simulated update exception prevents later activity, notification, and publish in the harness. Move maps missing issue and foreign column to 404. Planner validates all IDs before looping, so one foreign or missing ID rejects the whole batch. Position 99 clamps; null, true, arrays, and blank strings throw `Invalid position`.

Exercise 6: `description: null`, `assigneeId: null`, and `sprintId: null` clear existing values and create activity only when the old value differs. Omission means no update. Sending a current title or relation is a no-op with no activity. Numeric zero is retained as a real value because comparisons use nullish semantics, not truthiness.

Exercise 7's trace table starts with parsing (JSON read, no writes), authorization (actor/project reads, no writes), candidate validation (issue and relation reads, no writes), commit (issue/activity/notification writes), and response (broadcast then 200 JSON). An array assignee stops at candidate validation with 400 and no transaction. A null clear reaches the transaction and writes an activity for a changed assignment, without an assignment notification. A same-value patch stops before the transaction and returns the existing record with 200. The 422-versus-302 wrapper example belongs to Exercise 5D, not the request-flow trace.

Exercise 8: a suitable verification note is: Eleven tests passed, with zero failures, using Node VM modules to load the actual API handlers and mock Prisma/framework/identity seams. The production build and lint passed. Positive and rejected requests demonstrate handler contracts, but database rollback and browser behavior require separate checks. Review the remaining limits: This task does not repair POST relation validation or its post-transaction activity/notification timing. It does not prove complete auth policy, database rollback, database concurrency, atomic search or reorder snapshots, Slack delivery, or a durable outbox. The demo actor selection remains unauthenticated. A reviewer should require separate work before describing those as production guarantees.

For final review, inspect actual names rather than prose aliases: `issueId`, `title`, `description`, `status`, `priority`, `assigneeId`, `dueDate`, `storyPoints`, `estimateMin`, `sprintId`, `issueIds`, `columnId`, `toPosition`, and the absence of an expected-version precondition on this PATCH. Verify that an error branch has no misleading success object, that assignment notification is created only for a changed non-self assignee, and that all route examples link to the source files. Use root-handler-tests-02 as the final test evidence label. Earlier runs were intermediate checks, not additional test cases.

**Exercise 6.** Review a proposed patch that converts omitted `assigneeId` into null. Explain which user-visible behavior it breaks, which assertion catches it, and why null clearing must remain distinct from omission.

## Complete route test fixture

The following is the complete current `tests/issue-routes.test.mjs`. It contains imports, VM loading, framework stubs, fixture construction and all nine route/API cases. The two helper cases live in the separately linked issue-input.test.mjs file. These methods already exist in the project; modify them when practicing rather than pasting a second copy beside them. The production algorithms are loaded from their source files, while the fake persistence methods return records and capture writes.

```js
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import vm from "node:vm";

const projectRoot = fileURLToPath(new URL("..", import.meta.url));
const context = vm.createContext({ console, Request, Response, URL, Date, setTimeout, clearTimeout });
const moduleCache = new Map();
const prisma = {};
const published = [];

const overrides = new Map([
  ["@prisma/client", { ActivityType: { CREATED: "CREATED", UPDATED: "UPDATED", STATUS_CHANGED: "STATUS_CHANGED", MOVED: "MOVED", SPRINT: "SPRINT" }, NotificationType: { ASSIGNED: "ASSIGNED" } }],
  ["@/lib/prisma", { prisma }],
  ["@/lib/search", { parseIssueQuery: (query) => query, buildIssueWhereFromQuery: () => ({}) }],
  ["@/lib/server/access", {
    requireUser: async (ctx) => { ctx.state.user = { id: "actor", name: "Ada" }; return null; },
    requireProjectAccess: () => async (ctx) => {
      ctx.state.project = { id: "p1", workspaceId: "w1" };
      ctx.state.membership = { role: "MEMBER" };
      return null;
    },
  }],
  ["@/lib/server/events", { publish: (channel, payload) => published.push({ channel, payload }) }],
  ["@/lib/server/includes", { issueInclude: {} }],
  ["@/lib/server/slack", { sendSlackMessage: () => {} }],
  ["next/server", {
    NextResponse: { json(data, { status = 200 } = {}) {
      return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
    } },
  }],
]);

async function synthetic(identifier, values) {
  const loadedModule = new vm.SyntheticModule(Object.keys(values), function () {
    for (const [name, value] of Object.entries(values)) this.setExport(name, value);
  }, { context, identifier });
  await loadedModule.link(() => { throw new Error(`Unexpected synthetic import in ${identifier}`); });
  await loadedModule.evaluate();
  return loadedModule;
}

async function loadModule(specifier, parentIdentifier = path.join(projectRoot, "entry.mjs")) {
  if (overrides.has(specifier)) {
    const key = `synthetic:${specifier}`;
    if (!moduleCache.has(key)) moduleCache.set(key, await synthetic(key, overrides.get(specifier)));
    return moduleCache.get(key);
  }

  const filename = specifier.startsWith("@/")
    ? path.join(projectRoot, "src", specifier.slice(2))
    : path.resolve(path.dirname(parentIdentifier), specifier);
  const identifier = path.normalize(path.extname(filename) ? filename : `${filename}.js`);
  if (moduleCache.has(identifier)) return moduleCache.get(identifier);
  const source = await fs.readFile(identifier, "utf8");
  const loadedModule = new vm.SourceTextModule(source, { context, identifier, initializeImportMeta(meta) { meta.url = `file://${identifier}`; } });
  moduleCache.set(identifier, loadedModule);
  await loadedModule.link((child, parent) => loadModule(child, parent.identifier));
  await loadedModule.evaluate();
  return loadedModule;
}

const issueRoute = await loadModule("./src/app/api/issues/route.js");
const moveRoute = await loadModule("./src/app/api/issues/move/route.js");
const planRoute = await loadModule("./src/app/api/sprints/plan/route.js");
const apiModule = await loadModule("@/lib/server/api");

const baseIssue = () => ({
  id: "i1", projectId: "p1", workspaceId: "w1", key: "P-1", title: "Old title", description: "Old description",
  status: "TODO", priority: "MEDIUM", assigneeId: "u1", sprintId: "s1", columnId: "c1", position: 0,
});

function configurePrisma({ issue = baseIssue(), updateError = null, assignee = { userId: "u2" }, sprint = { id: "s2", projectId: "p1", name: "Sprint 2" }, column = { id: "c2", boardId: "b1", status: "IN_PROGRESS" } } = {}) {
  const calls = { transaction: 0, issueUpdates: [], activities: [], notifications: [], reads: 0 };
  const tx = {
    issue: {
      update: async ({ data }) => {
        calls.issueUpdates.push(data);
        if (updateError) throw updateError;
        return { ...issue, ...data };
      },
      findUnique: async () => issue,
      findMany: async () => [],
    },
    issueActivity: { create: async (args) => { calls.activities.push(args); return args; } },
    notification: { create: async (args) => { calls.notifications.push(args); return args; } },
    boardColumn: { findUnique: async () => column },
    board: { findUnique: async () => ({ id: "b1" }) },
    sprint: { findUnique: async () => sprint },
  };
  Object.assign(prisma, {
    issue: { findUnique: async () => { calls.reads++; return issue; } },
    workspaceMember: { findFirst: async () => assignee },
    sprint: { findUnique: async () => sprint },
    board: { findUnique: async () => ({ id: "b1" }) },
    boardColumn: { findUnique: async () => column },
    $transaction: async (callback) => { calls.transaction++; return callback(tx); },
  });
  published.length = 0;
  return calls;
}

function request(body, method = "PATCH") {
  return new Request("http://localhost/api/test", {
    method,
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

async function responseBody(response) {
  return { status: response.status, body: await response.json() };
}

test("actual PATCH rejects malformed JSON and nonsensical field shapes before writes", async () => {
  const calls = configurePrisma();
  assert.equal((await responseBody(await issueRoute.namespace.PATCH(request("{")))).status, 400);
  for (const body of [
    [],
    null,
    { issueId: "i1", description: [] },
    { issueId: "i1", assigneeId: 42 },
    { issueId: "i1", sprintId: {} },
    { issueId: "i1", storyPoints: -1 },
    { issueId: [], title: "New" },
    { issueId: "i1", estimateMin: 2147483648 },
  ]) {
    const result = await responseBody(await issueRoute.namespace.PATCH(request(body)));
    assert.equal(result.status, 400);
  }
  assert.equal(calls.transaction, 0);
  assert.equal(calls.issueUpdates.length, 0);
});

test("actual PATCH preserves omission, no-op, null clearing, and transactional activity", async () => {
  const calls = configurePrisma();
  let result = await responseBody(await issueRoute.namespace.PATCH(request({ issueId: "i1", title: "Old title" })));
  assert.equal(result.status, 200);
  assert.equal(calls.transaction, 0);
  assert.equal(calls.activities.length, 0);

  const clearCalls = configurePrisma();
  result = await responseBody(await issueRoute.namespace.PATCH(request({ issueId: "i1", description: null, assigneeId: null, sprintId: null })));
  assert.equal(result.status, 200);
  assert.equal(JSON.stringify(clearCalls.issueUpdates[0]), JSON.stringify({ description: null, assigneeId: null, sprintId: null }));
  assert.equal(clearCalls.activities.length, 3);
  assert.equal(clearCalls.notifications.length, 0);

  const updateCalls = configurePrisma();
  result = await responseBody(await issueRoute.namespace.PATCH(request({ issueId: "i1", title: "New title", assigneeId: "u2" })));
  assert.equal(result.status, 200);
  assert.equal(updateCalls.transaction, 1);
  assert.equal(JSON.stringify(updateCalls.issueUpdates[0]), JSON.stringify({ title: "New title", assigneeId: "u2" }));
  assert.equal(updateCalls.activities.length, 2);
  assert.equal(updateCalls.notifications.length, 1);
  assert.equal(published.length, 1);
});

test("actual PATCH rejects a late invalid relation and sanitizes unexpected persistence errors", async () => {
  const lateCalls = configurePrisma();
  let result = await responseBody(await issueRoute.namespace.PATCH(request({ issueId: "i1", title: "New", assigneeId: "" })));
  assert.equal(result.status, 400);
  assert.equal(lateCalls.transaction, 0);
  assert.equal(lateCalls.issueUpdates.length, 0);

  const failureCalls = configurePrisma({ updateError: new Error("SQL connection secret") });
  result = await responseBody(await issueRoute.namespace.PATCH(request({ issueId: "i1", title: "New" })));
  assert.equal(result.status, 500);
  assert.equal(result.body.error, "Request failed");
  assert.equal(failureCalls.activities.length, 0);
  assert.equal(published.length, 0);
});

test("actual move and sprint plan return 404 for missing or foreign records before writes", async () => {
  const missingMove = configurePrisma({ issue: null });
  let result = await responseBody(await moveRoute.namespace.POST(request({ issueId: "missing", columnId: "c2", toPosition: 0 }, "POST")));
  assert.equal(result.status, 404);
  assert.equal(missingMove.issueUpdates.length, 0);

  const foreignColumn = configurePrisma({ column: { id: "c2", boardId: "foreign", status: "IN_PROGRESS" } });
  result = await responseBody(await moveRoute.namespace.POST(request({ issueId: "i1", columnId: "c2", toPosition: 0 }, "POST")));
  assert.equal(result.status, 404);
  assert.equal(foreignColumn.issueUpdates.length, 0);

  const mixedPlan = configurePrisma();
  const txIssue = { findMany: async () => [{ id: "i1", projectId: "p1", sprintId: null }] };
  prisma.$transaction = async (callback) => { mixedPlan.transaction++; return callback({ issue: txIssue, issueActivity: { create: async () => mixedPlan.activities.push({}) } }); };
  result = await responseBody(await planRoute.namespace.POST(request({ issueIds: ["i1", "foreign"], sprintId: "s2" }, "POST")));
  assert.equal(result.status, 404);
  assert.equal(mixedPlan.activities.length, 0);
});

test("actual API handler trusts only client error statuses and sanitizes unknown statuses", async () => {
  const handler = apiModule.namespace.createApiHandler(async ({ body }) => {
    if (body.kind === "client") throw Object.assign(new Error("useful client detail"), { status: 422 });
    throw Object.assign(new Error("database secret"), { status: 302 });
  });
  let result = await responseBody(await handler(request({ kind: "client" })));
  assert.equal(result.status, 422);
  assert.equal(result.body.error, "useful client detail");
  result = await responseBody(await handler(request({ kind: "unexpected" })));
  assert.equal(result.status, 500);
  assert.equal(result.body.error, "Request failed");
});

test("actual PATCH rejects missing and foreign relations and preserves an unchanged date", async () => {
  for (const options of [
    { issue: null },
    { issue: { ...baseIssue(), projectId: "foreign" } },
    { assignee: null },
    { sprint: { id: "s2", projectId: "foreign" } },
  ]) {
    const calls = configurePrisma(options);
    const body = options.assignee === null ? { assigneeId: "u2" }
      : options.sprint ? { sprintId: "s2" } : { title: "Changed" };
    const result = await responseBody(await issueRoute.namespace.PATCH(request({ issueId: "i1", ...body })));
    assert.equal(result.status, options.issue !== undefined ? 404 : 400);
    assert.equal(calls.issueUpdates.length, 0);
    assert.equal(calls.activities.length, 0);
    assert.equal(calls.notifications.length, 0);
    assert.equal(published.length, 0);
  }
  const calls = configurePrisma({ issue: { ...baseIssue(), dueDate: new Date("2030-01-01T00:00:00Z") } });
  const result = await responseBody(await issueRoute.namespace.PATCH(request({ issueId: "i1", dueDate: "2030-01-01T01:00:00+01:00" })));
  assert.equal(result.status, 200);
  assert.equal(calls.transaction, 0);
  assert.equal(published.length, 0);
});

test("actual move clamps a large insertion and writes the target ordering", async () => {
  configurePrisma();
  const moved = baseIssue();
  const siblings = [
    { ...baseIssue(), id: "i2", position: 0, columnId: "c2" },
    { ...baseIssue(), id: "i3", position: 1, columnId: "c2" },
  ];
  const updates = [];
  const activities = [];
  prisma.issueActivity = { create: async (args) => { activities.push(args); return args; } };
  prisma.$transaction = async (callback) => callback({
    issue: {
      findUnique: async () => moved,
      findMany: async (args) => {
        assert.equal(args.where.projectId, "p1");
        assert.equal(args.where.columnId, "c2");
        assert.equal(args.where.id.not, "i1");
        return siblings;
      },
      update: async ({ where, data }) => {
        updates.push({ id: where.id, ...data });
        if (where.id === moved.id) Object.assign(moved, data);
        return { ...data, id: where.id };
      },
    },
    board: { findUnique: async () => ({ id: "b1" }) },
    boardColumn: { findUnique: async () => ({ id: "c2", boardId: "b1", status: "IN_PROGRESS" }) },
  });
  const result = await responseBody(await moveRoute.namespace.POST(request({ issueId: "i1", columnId: "c2", toPosition: 999 }, "POST")));
  assert.equal(result.status, 200);
  assert.deepEqual(updates.map((entry) => [entry.id, entry.position, entry.columnId, entry.status]), [
    ["i2", 0, "c2", "IN_PROGRESS"], ["i3", 1, "c2", "IN_PROGRESS"], ["i1", 2, "c2", "IN_PROGRESS"],
  ]);
  assert.equal(result.body.issue.position, 2);
  assert.equal(activities.length, 1);
  assert.equal(published.length, 1);
});

test("actual sprint planning updates changed rows only and audits through the transaction", async () => {
  configurePrisma();
  const updates = [];
  const activities = [];
  prisma.$transaction = async (callback) => callback({
    issue: {
      findMany: async () => [
        { id: "i1", projectId: "p1", sprintId: null },
        { id: "i2", projectId: "p1", sprintId: "s2" },
      ],
      update: async ({ where, data }) => { updates.push({ id: where.id, ...data }); },
    },
    issueActivity: { create: async (args) => { activities.push(args); return args; } },
  });
  const result = await responseBody(await planRoute.namespace.POST(request({ issueIds: ["i1", "i2"], sprintId: "s2" }, "POST")));
  assert.equal(result.status, 200);
  assert.equal(result.body.changed, 1);
  assert.deepEqual(updates, [{ id: "i1", sprintId: "s2" }]);
  assert.equal(activities.length, 1);
  assert.equal(activities[0].data.issueId, "i1");
  assert.equal(activities[0].data.oldValue, "none");
  assert.equal(activities[0].data.newValue, "s2");
  assert.equal(published.length, 1);
});

test("actual sprint planning rejects a same-sized foreign population before mutation", async () => {
  configurePrisma();
  let writes = 0;
  prisma.$transaction = async (callback) => callback({
    issue: {
      findMany: async () => [
        { id: "i1", projectId: "p1", sprintId: null },
        { id: "i2", projectId: "foreign", sprintId: null },
      ],
      update: async () => { writes++; },
    },
    issueActivity: { create: async () => { writes++; } },
  });
  const result = await responseBody(await planRoute.namespace.POST(request({ issueIds: ["i1", "i2"], sprintId: "s2" }, "POST")));
  assert.equal(result.status, 404);
  assert.equal(writes, 0);
  assert.equal(published.length, 0);
});
```

## Worked answers to chapter 5

These four paragraphs used to sit inline in `05-PRACTICE.md`, directly under their own prompts, where they answered the exercise before the reader had a chance to. They are the same answers, moved.

### Exercise 5A - PATCH shape and scope

The solution is to validate the type and meaning while building `updates`. A nullable relation allows only null or a trimmed nonempty string; an empty string is invalid. A description allows a string or null. The parser turns integer strings into numbers and rejects negative values. Compare normalized old and new values before adding activity data. Keep `hasOwnProperty` checks so omission is distinct from explicit null. Relation lookups happen only for non-null IDs and must confirm workspace or project scope before the transaction.

Check your answer against `actual PATCH rejects malformed JSON and nonsensical field shapes before writes` in `tests/issue-routes.test.mjs`: it walks eight bad bodies and finishes with `assert.equal(calls.transaction, 0)`. That last line is the exercise. A 400 that still opened a transaction would pass a status-only assertion and be wrong.

### Exercise 5B - transactional side effects

The solution keeps `activityData` as inert objects until `$transaction`. It calls `createIssueActivity({ ...activity, client: tx })`, so activity is part of the transaction. Assignment notification is also `tx.notification.create`. The post-transaction `publish` is a cache or UI signal, not a durable delivery record. Do not call Slack in this exercise.

The assertion that makes this real is `assert.equal(published.length, 0)` in the failure branch of `actual PATCH rejects a late invalid relation and sanitizes unexpected persistence errors`. Publishing before the transaction resolves is the classic version of this bug: subscribers hear about a change that the database then rolls back, and nothing in the happy-path test would notice.

### Exercise 5C - move and sprint batch

The solution maps expected not-found cases to `ClientError` status 404 inside the transaction. Prisma would roll back a real transaction when that error is thrown, while the harness proves only that no mocked writes were called. The planner validates the complete ID set before its update loop. The reorder algorithm is designed for this small implementation; a production query needs an explicit consistency strategy.

Since the repair, the route no longer repeats the position rule at its top: `boundedInsertAt` is the only place it lives (see chapter 3). The regression test `actual move rejects an invalid toPosition at the single position boundary and writes nothing` sends `-1`, `1.5`, `"  "`, `true` and `[]` and asserts a 400 whose body is exactly `{"error":"Invalid position"}`, with `issueUpdates.length === 0` and `published.length === 0` each time, then sends no `toPosition` at all and expects a 200 inserting at position 0.

### Exercise 5D - safe API errors

Exercise 5D never had an inline answer to move: its prompt already states the expected outcomes, which is the right shape for a prompt. The rule lives in one line of `src/lib/server/api.js:58`: `Number.isInteger(error?.status) && error.status >= 400 && error.status <= 499 ? error.status : 500`. A 302 is an integer and a valid HTTP status, which is exactly why the check is a *range* and not a truthiness test - an error object that carries a redirect status is far more likely to be an internal library's than a deliberate client answer.
