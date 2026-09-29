import { ActivityType } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { ClientError, createApiHandler, fail } from "@/lib/server/api";
import { createIssueActivity } from "@/lib/server/activity";
import { requireProjectAccess, requireUser } from "@/lib/server/access";
import { publish } from "@/lib/server/events";
import { boundedInsertAt } from "@/lib/server/issue-input";

export const runtime = "nodejs";

export const POST = createApiHandler(
  async (ctx) => {
    if (ctx.state.membership.role === "VIEWER") {
      return fail("Viewers cannot move issues", 403);
    }

    const { issueId, columnId, toPosition } = ctx.body;
    if (typeof issueId !== "string" || !issueId.trim() || typeof columnId !== "string" || !columnId.trim()) {
      return fail("issueId and columnId are required", 400);
    }
    // toPosition is validated by boundedInsertAt below, which is the single
    // boundary for position input: it needs the sibling count to clamp, and a
    // second copy of the rule here would be one more place to forget to change.
    const movedIssue = await prisma.$transaction(async (tx) => {
      const issue = await tx.issue.findUnique({ where: { id: issueId } });
      if (!issue || issue.projectId !== ctx.state.project.id) {
        throw new ClientError("Issue not found", 404);
      }

      const targetColumn = await tx.boardColumn.findUnique({ where: { id: columnId } });
      const board = await tx.board.findUnique({ where: { projectId: ctx.state.project.id } });
      if (!targetColumn || !board || targetColumn.boardId !== board.id) {
        throw new ClientError("Column not found", 404);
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

      const insertAt = boundedInsertAt(toPosition, siblings.length);
      const nextOrder = [...siblings];
      nextOrder.splice(insertAt, 0, issue);

      // Sequential, not Promise.all: an interactive transaction client owns one
      // connection, so parallel writes on it are serialised anyway and a rejection
      // in the middle of the batch leaves the other promises unhandled.
      for (const [index, entry] of nextOrder.entries()) {
        await tx.issue.update({
          where: { id: entry.id },
          data: {
            position: index,
            columnId: targetColumn.id,
            status: targetColumn.status,
          },
        });
      }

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
