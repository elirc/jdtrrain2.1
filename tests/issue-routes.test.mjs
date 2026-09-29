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

test("actual move rejects an invalid toPosition at the single position boundary and writes nothing", async () => {
  // The route no longer repeats the position rule: boundedInsertAt is the only
  // place it lives, so this proves the route still answers 400 without it.
  for (const toPosition of [-1, 1.5, "  ", true, []]) {
    const calls = configurePrisma();
    const result = await responseBody(await moveRoute.namespace.POST(request({ issueId: "i1", columnId: "c2", toPosition }, "POST")));
    assert.equal(result.status, 400);
    assert.equal(result.body.error, "Invalid position");
    assert.equal(calls.issueUpdates.length, 0);
    assert.equal(published.length, 0);
  }

  // An omitted position is legal and means "front of the column".
  const omitted = configurePrisma();
  const result = await responseBody(await moveRoute.namespace.POST(request({ issueId: "i1", columnId: "c2" }, "POST")));
  assert.equal(result.status, 200);
  assert.deepEqual(omitted.issueUpdates.map((entry) => entry.position), [0]);
});
