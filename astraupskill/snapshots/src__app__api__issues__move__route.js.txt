import { ActivityType } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { createApiHandler, fail } from "@/lib/server/api";
import { createIssueActivity } from "@/lib/server/activity";
import { requireProjectAccess, requireUser } from "@/lib/server/access";
import { publish } from "@/lib/server/events";

export const runtime = "nodejs";

export const POST = createApiHandler(
  async (ctx) => {
    if (ctx.state.membership.role === "VIEWER") {
      return fail("Viewers cannot move issues", 403);
    }

    const { issueId, columnId, toPosition } = ctx.body;
    if (!issueId || !columnId) {
      return fail("issueId and columnId are required", 400);
    }

    const movedIssue = await prisma.$transaction(async (tx) => {
      const issue = await tx.issue.findUnique({ where: { id: issueId } });
      if (!issue || issue.projectId !== ctx.state.project.id) {
        throw new Error("Issue not found");
      }

      const targetColumn = await tx.boardColumn.findUnique({ where: { id: columnId } });
      if (!targetColumn) {
        throw new Error("Column not found");
      }

      const siblings = await tx.issue.findMany({
        where: {
          projectId: ctx.state.project.id,
          columnId,
          id: { not: issueId },
        },
        orderBy: {
          position: "asc",
        },
      });

      const insertAt = Math.max(0, Math.min(Number(toPosition) || 0, siblings.length));
      const nextOrder = [...siblings];
      nextOrder.splice(insertAt, 0, issue);

      await Promise.all(
        nextOrder.map((entry, index) =>
          tx.issue.update({
            where: { id: entry.id },
            data: {
              position: index,
              columnId: targetColumn.id,
              status: targetColumn.status,
            },
          }),
        ),
      );

      return tx.issue.findUnique({
        where: { id: issueId },
      });
    });

    if (!movedIssue) {
      return fail("Move failed", 500);
    }

    await createIssueActivity({
      issueId: movedIssue.id,
      userId: ctx.state.user.id,
      type: ActivityType.MOVED,
      field: "status",
      oldValue: null,
      newValue: movedIssue.status,
      message: `${ctx.state.user.name} moved ${movedIssue.key}`,
    });

    publish(`project:${ctx.state.project.id}`, {
      type: "issue.moved",
      issueId: movedIssue.id,
    });

    return { issue: movedIssue };
  },
  [requireUser, requireProjectAccess(["OWNER", "ADMIN", "MEMBER"])],
);
