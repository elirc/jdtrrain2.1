# 1. Map the Next and Prisma path

Begin with [`src/app/api/issues/route.js`](../src/app/api/issues/route.js). The exported `PATCH` is not a bare function; `createApiHandler` parses the Request body, builds `{ request, context, url, query, body, state }`, runs `requireUser` and `requireProjectAccess`, then invokes the route callback. The access middleware populates `ctx.state.user`, `ctx.state.project`, and `ctx.state.membership`. A viewer is rejected by the middleware itself: PATCH passes `requireProjectAccess(["OWNER", "ADMIN", "MEMBER"])` (`src/app/api/issues/route.js:272`), so a VIEWER gets `403 "Insufficient project role"` from `src/lib/server/access.js:96-98` and the handler's own `role === "VIEWER"` check at `route.js:148` never runs. The request body must be a JSON object, so malformed JSON, `null`, arrays, and primitives become 400 responses (`src/lib/server/api.js:45-54`).

Where each step of a PATCH lives:

| Step | Code | Writes? |
|---|---|---|
| Parse body, reject non-objects | `src/lib/server/api.js:45-54` | no |
| Resolve actor (header/body/query, else oldest user) | `src/lib/server/access.js:22-39` | no |
| Project membership and role list | `src/lib/server/access.js:71-104` | no |
| `issueId` shape, issue read, project match | `src/app/api/issues/route.js:152-166` | no |
| Per-field validation and change detection | `route.js:183-230` | no |
| Assignee / sprint scope lookups (root `prisma`, not `tx`) | `route.js:232-239` | no |
| Status → board column | `route.js:241-245` | no |
| No-op early return | `route.js:247` | no |
| Issue update, activity rows, notification via `tx` | `route.js:249-263` | yes |
| In-process `publish` | `route.js:265-268` | no (signal only) |

The repo has 16 API route files under `src/app/api`; this course covers three of them (issues PATCH, move, sprint plan). POST `/api/issues` (`route.js:42-144`) was not part of the repair and is reviewed in chapter 6.

The PATCH callback requires `issueId`, reads the existing issue with `include: { assignee: true }`, and confirms `existing.projectId === ctx.state.project.id`. It loops over the writable fields `title`, `description`, `status`, `priority`, `assigneeId`, `dueDate`, `storyPoints`, `estimateMin`, and `sprintId`. It validates and normalizes each supplied value, computes comparable old and new values, and builds inert `activityData`. Relation checks query workspace membership for an assignee and project ownership for a sprint. A status change resolves a board column in the current project. Only after these checks does `$transaction` call `tx.issue.update`, create activity with `client: tx`, and create an assignment notification with `tx.notification`.

The move route at [`src/app/api/issues/move/route.js`](../src/app/api/issues/move/route.js) checks the issue, the target board column, and the project board inside one transaction. It removes the issue from the sibling query, clamps `toPosition` with `boundedInsertAt`, writes the complete next order, then returns the moved issue. Missing or foreign records throw `ClientError(..., 404)`, so the API wrapper emits a useful client response instead of a generic 500.

The sprint planner at [`src/app/api/sprints/plan/route.js`](../src/app/api/sprints/plan/route.js) validates unique nonempty `issueIds`, validates the target sprint, then loads every requested issue in the transaction. A missing or foreign issue throws before the loop of updates and activity records. `null` means backlog; a string sprint ID means assignment to that project sprint.

**Exercise 1.** Draw the path for a PATCH changing `title` and `assigneeId`, naming each read, validation, transaction write, side effect, and response. Mark which operations must happen before Prisma writes and which event occurs only after commit.
