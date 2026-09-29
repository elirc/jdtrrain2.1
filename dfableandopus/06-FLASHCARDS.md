# Flashcards: issue tracker write routes

36 cards. Cover the right column, answer aloud, then check.

| Question | Answer |
|---|---|
| What wraps every route export? | `createApiHandler(handler, middlewares)` (`src/lib/server/api.js:18`) |
| What does a middleware return to let the request through? | A falsy value; a `Response` short-circuits (`src/lib/server/api.js:46`) |
| What status and message does unparsable JSON get? | 400, "Malformed JSON body" (`src/lib/server/api.js:27`) |
| What about a JSON array as the body? | 400, "JSON body must be an object" (line 30) |
| Which thrown statuses are trusted? | Integers from 400 to 499; everything else becomes 500 (line 58) |
| What message does a 500 return? | "Request failed", the original is discarded (line 59) |
| Which class exists to throw a 4xx? | `ClientError`, default status 400 (`src/lib/server/api.js:11`) |
| Where does the caller's identity come from? | `x-user-id` header, then body, then query, else the oldest user (`src/lib/server/access.js:23-31`) |
| What does a missing membership return? | 403 "Project access denied" (`src/lib/server/access.js:93`) |
| What does an insufficient role return? | 403 "Insufficient project role" (line 97) |
| Which roles may write issues? | OWNER, ADMIN, MEMBER (`src/app/api/issues/route.js:272`) |
| What does a VIEWER get from PATCH? | 403 "Viewers cannot update issues" (line 148) |
| How does PATCH know a field was sent? | `Object.prototype.hasOwnProperty.call(ctx.body, field)` (line 184) |
| How does a client clear an optional field? | An explicit `null`; omission means "do not touch" |
| What does `parseOptionalSafeInt("")` return? | `null`, an emptied form input means clear (`src/lib/server/issue-input.js:12`) |
| What does `parseOptionalSafeInt(" ")` do? | Throws `Invalid <field>` with status 400 (line 13) |
| What is the integer ceiling? | 2147483647, plus a safe-integer and non-negative check (line 14) |
| What does `parseOptionalDate` accept? | Any string `Date` can parse, not a strict `YYYY-MM-DD` grammar (`src/lib/server/issue-input.js:3-9`) |
| What does `boundedInsertAt(undefined, n)` return? | `0` (line 19) |
| What does `boundedInsertAt(99, 2)` return? | `2`, via `Math.min(Number(value), siblingCount)` (line 21) |
| Which values does `boundedInsertAt` reject? | `-1`, `1.5`, `"  "`, `true`, `[]`, and anything not a number or numeric string (line 20) |
| Why is there no `toPosition` check in the move route? | One boundary; the clamp needs the sibling count (`src/app/api/issues/move/route.js:21-23`) |
| Why `??` rather than `||` on `existing[field]`? | `||` would turn a stored `0` or `""` into null and fake a change (`src/app/api/issues/route.js:211`) |
| What happens to a field whose value is unchanged? | Deleted from `updates` (line 227) |
| What happens when `updates` ends up empty? | Returns the existing issue with no transaction (line 247) |
| What is inside PATCH's transaction? | The issue update, every activity row with `client: tx`, the assignment notification (lines 249-263) |
| Where does `publish` run? | After the transaction resolves (line 265) |
| What does `createIssueActivity` default its client to? | `prisma`, so omitting `client` writes outside the transaction (`src/lib/server/activity.js:13`) |
| Which route writes its activity outside the transaction? | The move route (`src/app/api/issues/move/route.js:74`), a known gap |
| Why is the move's position loop sequential? | One connection per interactive transaction; `Promise.all` only changes submission timing and orphans promises on rejection (lines 51-53) |
| What is `publish` backed by? | An in-process `Set` per channel on `globalThis.__eventHub` (`src/lib/server/events.js:3-9`) |
| Which two status sets does PATCH validate against? | `ISSUE_STATUSES` and `ISSUE_PRIORITIES` (`src/app/api/issues/route.js:22-23`) |
| How many tests are in the suite? | 13, from `tests/issue-routes.test.mjs` and `tests/issue-input.test.mjs` |
| Which assertion proves no write happened? | `assert.equal(calls.transaction, 0)` (`tests/issue-routes.test.mjs:117`) |
| How do the route tests load real modules? | `vm.SourceTextModule` with Prisma, access, events and Slack replaced by fixtures (`tests/issue-routes.test.mjs:14-34`) |
| Which concurrency control does PATCH have? | None. No expected-version check, so concurrent editors overwrite each other |
