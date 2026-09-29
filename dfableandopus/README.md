# Interview pack: issue tracker write routes (jdtrrain2.1)

Job-readiness material for the Next.js issue tracker in this repository. The sibling course `../astraupskill/` explains how the write routes work; this folder turns them into interview answers, drills and a take-home.

## The pitch

I hardened the write path of a Jira-style issue tracker built on Next 16 route handlers, Prisma and SQLite. The PATCH endpoint used to coerce whatever the client sent (`storyPoints: -1` and `assigneeId: []` both reached the database), write its audit rows outside any transaction, and publish a realtime event before the row was committed. I moved every field check in front of the write, put the issue update, its activity rows and the assignment notification inside one `prisma.$transaction` (`src/app/api/issues/route.js:249`), moved `publish` after the commit (line 265), and made the shared handler trust only 4xx statuses on thrown errors, sanitizing everything else to a flat 500 (`src/lib/server/api.js:58`). The regression suite loads the real route modules rather than a re-implementation, and it is at 13 passing cases.

## Target stack

This is the stack most CRUD openings mean: Node, a Next.js App Router API surface, an ORM and a relational database. Answer in it directly. Two framing details are worth rehearsing because interviewers ask about both: these are route handlers (`export const PATCH = ...` with `export const runtime = "nodejs"`), not Express middleware, and the authorization layer is a hand-rolled middleware array passed to `createApiHandler` rather than a framework feature (`src/lib/server/api.js:18`). If the interview is .NET-flavoured, the same story maps onto a minimal API endpoint with a transaction scope and an action filter.

## Two-week use

- Days 1-2: `01-INTERVIEW-QUESTIONS.md` group A, with `src/app/api/issues/route.js` open.
- Days 3-5: group B. Be able to say why `??` and `||` are not interchangeable in this code without looking.
- Days 6-7: `03-CODE-READING-DRILL.md` cold and timed.
- Days 8-9: `02-STORIES-AND-RESUME.md` out loud.
- Days 10-12: `04-TAKE-HOME.md` against `tests/issue-routes.test.mjs`.
- Days 13-14: `05-SYSTEM-DESIGN-FOLLOWUPS.md`, plus `06-FLASHCARDS.md` daily.

## Files

- [01-INTERVIEW-QUESTIONS.md](01-INTERVIEW-QUESTIONS.md)
- [02-STORIES-AND-RESUME.md](02-STORIES-AND-RESUME.md)
- [03-CODE-READING-DRILL.md](03-CODE-READING-DRILL.md)
- [04-TAKE-HOME.md](04-TAKE-HOME.md)
- [05-SYSTEM-DESIGN-FOLLOWUPS.md](05-SYSTEM-DESIGN-FOLLOWUPS.md)
- [06-FLASHCARDS.md](06-FLASHCARDS.md)
