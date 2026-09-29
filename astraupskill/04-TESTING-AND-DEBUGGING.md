# 4. Test actual route behavior

The executable helper tests are in [`tests/issue-input.test.mjs`](../tests/issue-input.test.mjs). They import the real `boundedInsertAt`, `parseOptionalDate`, and `parseOptionalSafeInt` functions. The route behavior tests are in [`tests/issue-routes.test.mjs`](../tests/issue-routes.test.mjs). That file uses `vm.SourceTextModule` to load the actual modules under `src/app/api`, rather than copying route logic into a test-only function.

The loader resolves `@/` to the project `src` folder and supplies synthetic modules for `@/lib/prisma`, `@prisma/client`, `next/server`, access middleware, events, includes, search, and Slack. It keeps a real mutable `prisma` object so the imported route sees the same mock used by assertions. The synthetic Next response is a real `Response` containing JSON. A route call therefore passes a real `Request` through `createApiHandler`, body parsing, middleware, and the exported handler.

The fixture's core shape is:

```js
const context = vm.createContext({ console, Request, Response, URL, Date, setTimeout, clearTimeout });
const prisma = {};
const published = [];
const overrides = new Map([
  ["@/lib/prisma", { prisma }],
  ["@/lib/server/events", { publish: (channel, payload) => published.push({ channel, payload }) }],
  ["@/lib/server/access", {
    requireUser: async (ctx) => { ctx.state.user = { id: "actor", name: "Ada" }; return null; },
    requireProjectAccess: () => async (ctx) => {
      ctx.state.project = { id: "p1", workspaceId: "w1" };
      ctx.state.membership = { role: "MEMBER" };
      return null;
    },
  }],
]);
```

`configurePrisma` gives both root and transaction clients `issue`, `issueActivity`, `notification`, `workspaceMember`, `sprint`, `board`, and `boardColumn` methods. It records transaction count, issue updates, activities, notifications, and reads. The real route modules are loaded as `issueRoute`, `moveRoute`, and `planRoute`; calls use `issueRoute.namespace.PATCH(request(body))` and the corresponding `POST` exports.

The initial seven tests prove: malformed JSON and null/array/primitive or field-shape rejection before writes; PATCH omission and same-value no-op with zero activity; explicit null clearing; valid title plus assignee update with two activities and one notification inside the transaction; late invalid relation with no writes; safe 500 sanitization after a simulated persistence failure; missing issue and foreign column 404s; mixed sprint IDs 404 before activity; and API status trust where 422 is preserved while 302 becomes sanitized 500. The helper tests additionally prove null clearing, zero acceptance, negative rejection, unsafe values, clamping, and direct rejection of null, boolean, array, and blank position inputs.

The complete route fixture includes assertions such as:

```js
const result = await responseBody(await issueRoute.namespace.PATCH(
  request({ issueId: "i1", title: "New title", assigneeId: "u2" }),
));
assert.equal(result.status, 200);
assert.equal(updateCalls.transaction, 1);
assert.equal(updateCalls.activities.length, 2);
assert.equal(updateCalls.notifications.length, 1);
assert.equal(published.length, 1);
```

This is mocked Prisma evidence: it verifies call order and arguments but cannot establish a real database rollback, isolation, or foreign-key behavior. Run the exact project-local test command in [`VERIFICATION.md`](VERIFICATION.md).

**Exercise 4.** Extend the malformed-field test with a valid title followed by `description: {}` and prove `$transaction` was never called. Explain why a direct helper test would not prove the route performed no writes.

## What final review added

The final suite contains eleven tests, including a positive move that places an issue after two siblings, a successful bulk plan that updates only the one changed row, a same-sized foreign batch that rejects before writes, and missing/foreign PATCH relation checks. A no-op due date uses equivalent UTC and offset strings; the VM receives the host Date constructor so a host-built fixture date has the same instanceof semantics as a production Date. These positive controls make an implementation that rejects every request fail the suite.

The transaction callback is a mock seam. Capturing an activity on the transaction client proves the handler uses that client; it cannot prove SQLite rolls it back. The move activity still runs after its transaction. A SQL-backed follow-up should inject a failure after the first successful write and inspect the same tables from a separate connection, using a disposable database. Never interpret the current mutable fixture as a database isolation test.

## Start in easy mode

The VM harness above is the interesting test file and the wrong place to start. Before you write anything that loads a route through `vm.SourceTextModule`, open [`tests/issue-input.test.mjs`](../tests/issue-input.test.mjs). It has six lines of preamble:

```js
import assert from "node:assert/strict";
import test from "node:test";
import { boundedInsertAt, parseOptionalDate, parseOptionalSafeInt } from "../src/lib/server/issue-input.js";
```

That is the whole setup. No module cache, no synthetic modules, no Prisma double, no framework stubs - the helpers are pure functions of their arguments, so a direct import is enough. **Copy this file as your template.** The rule of thumb: if a behaviour can be proved against an exported helper, prove it there; reach for the route harness only when the thing you are asserting is about the *route* - the status code, whether a transaction was opened, which writes happened, whether an event was published.

The third case in that file, `boundedInsertAt is the single position boundary the move route relies on`, is written as a worked example of the style: one assertion per documented behaviour (omission is the default, numeric strings convert, a large position clamps rather than failing), a loop over every value JavaScript would silently coerce, and a final `try/catch` checking that the thrown error carries `status: 400` and the message `"Invalid position"` - because that error object *is* the route's 400 response, now that the route has no position check of its own.

Run just that file while you iterate:

```bash
node --test tests/issue-input.test.mjs
```

No `--experimental-vm-modules` flag needed, and it finishes in milliseconds. `npm test` runs both files together.
