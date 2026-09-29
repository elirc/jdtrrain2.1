# Scaling questions: from one dev server to a real tracker

Seven questions an interviewer asks after you have described the write routes. Each answer starts from what this code does today and names the trade-off.

## Today's write path

```text
  POST /api/issues/move            createApiHandler [1]
        |                                |
        |  parse JSON body -> 400 "Malformed JSON body" on failure
        v
   middleware chain [2]
   requireUser ......... x-user-id header, else body/query, else first user -> 401
   requireProjectAccess  project + workspaceMember row, role gate -> 403/404
        |
        v
   handler: role re-check -> 403 for VIEWER
        |
        v
   prisma.$transaction [3] -- one connection --------------------+
        | read issue  -> 404 if foreign                          |
        | read column + board -> 404 if foreign                  |
        | read siblings (ordered by position)                    |
        | boundedInsertAt(toPosition, siblings.length) -> 400     |
        | for each row: update position/columnId/status (serial) |
        +--------------------------------------------------------+
        |
        v
   createIssueActivity  (default client: OUTSIDE the transaction) [4]
        |
        v
   publish("project:<id>", ...) -> in-process Set of listeners [5]
```

[1] `src/lib/server/api.js:18` [2] `src/lib/server/access.js:22` and `71` [3] `src/app/api/issues/move/route.js:24` [4] `src/app/api/issues/move/route.js:74` [5] `src/lib/server/events.js:27`

## 1. Two people drag the same issue at the same time. What happens?

Both transactions rewrite `position` for every row in the destination column (`src/app/api/issues/move/route.js:54-63`). Under SQLite the second one waits and then applies its ordering on top, so the result is consistent but arbitrary: the loser's drag silently wins or loses depending on timing, and there is no signal to either client. For PATCH it is worse, because there is no version check at all: the second writer overwrites the first and its audit row records an `oldValue` read before the first write landed. `astraupskill/VERIFICATION.md` states that limit explicitly.

The fix for PATCH is an expected version: a `version` column on `Issue`, the client sending the version it read, and the update's `where` including it so a mismatch updates zero rows and becomes a 409. For move, the cheaper answer is usually a fractional or gap-based `position` so a drag writes one row instead of all of them, which removes most of the contention rather than detecting it.

## 2. A project with 50,000 issues. Where does this break first?

`GET /api/issues` does `prisma.issue.findMany({ where, include: issueInclude, orderBy: [{ updatedAt: "desc" }] })` with no `take` (`src/app/api/issues/route.js:31-35`), and `issueInclude` pulls the reporter, the assignee, every label, every comment with its user, the last 20 activities with their users, the sprint and every time entry with its user (`src/lib/server/includes.js`). That is one unbounded query fanning out into several per-row queries. It will exhaust memory long before the database struggles.

Two separate fixes, and conflating them is a common interview mistake. Pagination bounds the row count. A list projection bounds the width: a board does not need comments and time entries, so the list query should select the columns the board renders and let the detail view load the rest.

## 3. How would you paginate it?

`updatedAt` alone is not a total order, so page boundaries are ambiguous the moment two issues share a timestamp. Order by `(updatedAt desc, id desc)` and paginate by keyset: the client returns the last pair it saw and the query asks for rows strictly after it. Prisma's `cursor` plus `skip: 1` expresses that directly.

Offset pagination is easier and degrades in two ways at once: the database still walks the skipped rows, and a concurrent update to an issue changes its `updatedAt` and therefore its page, so a user scrolling can see the same issue twice or miss one. On a board sorted by recency that is not a corner case, it is the normal case. The cost of keyset is that you cannot jump to page 40, which a board does not need.

## 4. Multi-tenant. Is it already?

Structurally yes, enforcement is per route. Every issue carries `workspaceId` and `projectId` (`prisma/schema.prisma:173`), and `requireProjectAccess` proves the caller has a `workspaceMember` row for the project's workspace (`src/lib/server/access.js:83-94`). But the middleware only proves access to the project named in the body, so each handler still has to prove the target row belongs to that project. PATCH does it (`src/app/api/issues/route.js:164`), the move route does it inside the transaction (`src/app/api/issues/move/route.js:26`), and the sprint check does it by comparing `sprint.projectId` (`src/app/api/issues/route.js:238`).

That is a rule enforced by discipline, and discipline does not scale with the number of routes. The structural fix is a scoped accessor: one helper that takes `ctx` and an id and returns the row only when it belongs to the caller's project, so forgetting the check becomes impossible rather than merely discouraged. Say the authentication caveat in the same answer, because an interviewer will: identity comes from an `x-user-id` header today (`src/lib/server/access.js:24`).

## 5. Where do background jobs enter?

The first candidate is already visible: `sendSlackMessage` is called at the end of issue creation without an `await` (`src/app/api/issues/route.js:136`), so a slow or failing Slack call currently cannot delay the response and cannot be retried either. That is a job pretending to be a function call.

Turning it into a real job means deciding what happens when it fails. If the notification may be lost, an unawaited call is an honest design and should be documented as such. If it may not, the dispatch intent belongs in a row written inside the same transaction as the issue, with a worker reading that table. Anything in between is a dual write: the issue commits, the process dies, and nobody is told. The same reasoning applies to the assignment `Notification` rows, which are already transactional (`src/app/api/issues/route.js:253`) and therefore already on the right side of this line.

## 6. Realtime updates across more than one server.

`publish` walks a `Set` of listeners stored on `globalThis.__eventHub` (`src/lib/server/events.js:3-9` and `27-36`). With two instances behind a load balancer, a user connected to instance B never hears about a change made on instance A, and the bug looks like a flaky UI rather than an architecture problem.

Keep the call site exactly where it is, after the commit, and change the implementation: Redis pub/sub or a broker topic, with the SSE endpoint subscribing to it. The trade-off to name is delivery. Pub/sub is at-most-once, which is right for a "something changed, refetch" nudge and wrong for anything the client treats as the source of truth. If the payload ever grows into "here is the new state", you need ordering and replay, and then you need the outbox from the previous answer.

## 7. Observability: what do you instrument first?

Status codes alone will mislead you here, because this API's most interesting outcomes are 400s that are correct and 200s that did nothing. I would emit one structured event per request carrying route, status, whether a transaction was opened, and how many rows were written, which is the same shape the test suite already asserts on through `calls.transaction` and `calls.issueUpdates`.

Then two specific counters. Sanitized 500s, because `src/lib/server/api.js:59` deliberately discards the message before it reaches the client, so unless it is logged server-side with the original error the information is simply gone. And no-op patches, the ones that return at `src/app/api/issues/route.js:247`: a high rate means the client is sending full-object saves on every keystroke, which is a UI bug that looks like healthy traffic from the outside.
