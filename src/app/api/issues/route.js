import { ActivityType, NotificationType } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { parseIssueQuery, buildIssueWhereFromQuery } from "@/lib/search";
import { ClientError, createApiHandler, fail } from "@/lib/server/api";
import { createIssueActivity } from "@/lib/server/activity";
import { requireProjectAccess, requireUser } from "@/lib/server/access";
import { publish } from "@/lib/server/events";
import { issueInclude } from "@/lib/server/includes";
import { sendSlackMessage } from "@/lib/server/slack";
import { parseOptionalDate, parseOptionalSafeInt } from "@/lib/server/issue-input";

export const runtime = "nodejs";

function toIntOrNull(value) {
  if (value === null || value === undefined || value === "") {
    return null;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

const ISSUE_STATUSES = new Set(["BACKLOG", "TODO", "IN_PROGRESS", "IN_REVIEW", "DONE"]);
const ISSUE_PRIORITIES = new Set(["LOW", "MEDIUM", "HIGH", "URGENT"]);

export const GET = createApiHandler(
  async (ctx) => {
    const parsed = parseIssueQuery(ctx.query.q || "");
    const where = buildIssueWhereFromQuery(parsed, ctx.state.user.id);
    where.projectId = ctx.state.project.id;

    const issues = await prisma.issue.findMany({
      where,
      include: issueInclude,
      orderBy: [{ updatedAt: "desc" }],
    });

    return { issues };
  },
  [requireUser, requireProjectAccess()],
);

export const POST = createApiHandler(
  async (ctx) => {
    if (ctx.state.membership.role === "VIEWER") {
      return fail("Viewers cannot create issues", 403);
    }

    const { title } = ctx.body;
    if (!title?.trim()) {
      return fail("title is required", 400);
    }

    const priority = (ctx.body.priority || "MEDIUM").toUpperCase();
    const status = (ctx.body.status || "BACKLOG").toUpperCase();
    const assigneeId = ctx.body.assigneeId || null;

    const issue = await prisma.$transaction(async (tx) => {
      const project = await tx.project.update({
        where: { id: ctx.state.project.id },
        data: { issueCounter: { increment: 1 } },
      });

      const board = await tx.board.findUnique({
        where: { projectId: ctx.state.project.id },
        include: { columns: true },
      });

      const targetColumn =
        board?.columns.find((column) => column.status === status) ||
        board?.columns.sort((a, b) => a.position - b.position)[0] ||
        null;

      const created = await tx.issue.create({
        data: {
          workspaceId: ctx.state.project.workspaceId,
          projectId: ctx.state.project.id,
          sprintId: ctx.body.sprintId || null,
          reporterId: ctx.state.user.id,
          assigneeId,
          columnId: targetColumn?.id || null,
          number: project.issueCounter,
          key: `${project.key}-${project.issueCounter}`,
          title: title.trim(),
          description: ctx.body.description || "",
          status,
          priority,
          storyPoints: toIntOrNull(ctx.body.storyPoints),
          dueDate: ctx.body.dueDate ? new Date(ctx.body.dueDate) : null,
          estimateMin: toIntOrNull(ctx.body.estimateMin),
          position: Number.isFinite(Number(ctx.body.position))
            ? Number(ctx.body.position)
            : Date.now(),
          attachments: Array.isArray(ctx.body.attachments) ? ctx.body.attachments : [],
        },
        include: issueInclude,
      });

      if (Array.isArray(ctx.body.labelIds) && ctx.body.labelIds.length) {
        await tx.issueLabel.createMany({
          data: ctx.body.labelIds.map((labelId) => ({
            issueId: created.id,
            labelId,
          })),
          skipDuplicates: true,
        });
      }

      return created;
    });

    await createIssueActivity({
      issueId: issue.id,
      userId: ctx.state.user.id,
      type: ActivityType.CREATED,
      message: `${issue.key} created`,
    });

    if (assigneeId && assigneeId !== ctx.state.user.id) {
      await prisma.notification.create({
        data: {
          workspaceId: ctx.state.project.workspaceId,
          userId: assigneeId,
          type: NotificationType.ASSIGNED,
          title: `Assigned to ${issue.key}`,
          body: `${ctx.state.user.name} assigned you to ${issue.title}`,
          metadata: { issueId: issue.id },
        },
      });
    }

    publish(`project:${ctx.state.project.id}`, {
      type: "issue.created",
      issueId: issue.id,
    });

    sendSlackMessage(
      ctx.state.project.workspaceId,
      `Issue created: ${issue.key} - ${issue.title}`,
    );

    return { issue };
  },
  [requireUser, requireProjectAccess(["OWNER", "ADMIN", "MEMBER"])],
);

export const PATCH = createApiHandler(
  async (ctx) => {
    if (ctx.state.membership.role === "VIEWER") {
      return fail("Viewers cannot update issues", 403);
    }

    const issueId = ctx.body.issueId;
    if (typeof issueId !== "string" || !issueId.trim()) {
      return fail("issueId is required", 400);
    }

    const existing = await prisma.issue.findUnique({
      where: { id: issueId },
      include: {
        assignee: true,
      },
    });

    if (!existing || existing.projectId !== ctx.state.project.id) {
      return fail("Issue not found", 404);
    }

    const updates = {};
    const activityData = [];

    const writableFields = [
      "title",
      "description",
      "status",
      "priority",
      "assigneeId",
      "dueDate",
      "storyPoints",
      "estimateMin",
      "sprintId",
    ];

    for (const field of writableFields) {
      if (Object.prototype.hasOwnProperty.call(ctx.body, field)) {
        let nextValue = ctx.body[field];
        if (field === "title" && (typeof nextValue !== "string" || !nextValue.trim())) throw new ClientError("title cannot be blank");
        if (field === "description") {
          if (nextValue !== null && typeof nextValue !== "string") throw new ClientError("description must be a string or null");
          if (typeof nextValue === "string") nextValue = nextValue.trim();
        }
        if (["storyPoints", "estimateMin"].includes(field)) {
          nextValue = parseOptionalSafeInt(nextValue, field);
        }
        if (field === "dueDate") {
          nextValue = parseOptionalDate(nextValue);
        }
        if (field === "status" || field === "priority") {
          nextValue = String(nextValue ?? "").toUpperCase();
          const allowed = field === "status" ? ISSUE_STATUSES : ISSUE_PRIORITIES;
          if (!allowed.has(nextValue)) throw new ClientError(`Invalid ${field}`);
        }
        if (field === "title") nextValue = String(nextValue).trim();
        if (["assigneeId", "sprintId"].includes(field)) {
          if (nextValue !== null && (typeof nextValue !== "string" || !nextValue.trim())) {
            throw new ClientError(`${field} must be null or a non-empty id`);
          }
          if (typeof nextValue === "string") nextValue = nextValue.trim();
        }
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
      }
    }

    if (Object.prototype.hasOwnProperty.call(ctx.body, "assigneeId") && updates.assigneeId) {
      const assignee = await prisma.workspaceMember.findFirst({ where: { userId: updates.assigneeId, workspaceId: ctx.state.project.workspaceId } });
      if (!assignee) throw new ClientError("Assignee not found");
    }
    if (Object.prototype.hasOwnProperty.call(ctx.body, "sprintId") && updates.sprintId) {
      const sprint = await prisma.sprint.findUnique({ where: { id: updates.sprintId } });
      if (!sprint || sprint.projectId !== ctx.state.project.id) throw new ClientError("Sprint not found");
    }

    if (updates.status) {
      const board = await prisma.board.findUnique({ where: { projectId: ctx.state.project.id }, include: { columns: true } });
      const targetColumn = board?.columns.find((column) => column.status === updates.status);
      updates.columnId = targetColumn?.id || null;
    }

    if (Object.keys(updates).length === 0) return { issue: existing };

    const issue = await prisma.$transaction(async (tx) => {
      const changed = await tx.issue.update({ where: { id: existing.id }, data: updates, include: issueInclude });
      for (const activity of activityData) await createIssueActivity({ ...activity, client: tx });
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

    publish(`project:${ctx.state.project.id}`, {
      type: "issue.updated",
      issueId: issue.id,
    });

    return { issue };
  },
  [requireUser, requireProjectAccess(["OWNER", "ADMIN", "MEMBER"])],
);
