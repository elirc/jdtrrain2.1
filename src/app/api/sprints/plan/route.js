import { ActivityType } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { ClientError, createApiHandler, fail } from "@/lib/server/api";
import { createIssueActivity } from "@/lib/server/activity";
import { requireProjectAccess, requireUser } from "@/lib/server/access";
import { publish } from "@/lib/server/events";

export const runtime = "nodejs";

export const POST = createApiHandler(
  async (ctx) => {
    if (ctx.state.membership.role === "VIEWER") {
      return fail("Viewers cannot plan sprints", 403);
    }

    const { issueIds, sprintId } = ctx.body;
    if (!Array.isArray(issueIds) || issueIds.length === 0) {
      return fail("issueIds is required", 400);
    }
    if (issueIds.some((id) => typeof id !== "string" || !id) || new Set(issueIds).size !== issueIds.length) {
      return fail("issueIds must contain unique non-empty ids", 400);
    }
    if (sprintId !== null && (typeof sprintId !== "string" || !sprintId)) return fail("sprintId must be null or a non-empty id", 400);

    const sprint =
      sprintId === null
        ? null
        : await prisma.sprint.findUnique({
            where: { id: sprintId },
          });

    if (sprintId && (!sprint || sprint.projectId !== ctx.state.project.id)) {
      return fail("Sprint not found", 404);
    }

    const result = await prisma.$transaction(async (tx) => {
      const issues = await tx.issue.findMany({ where: { id: { in: issueIds } }, select: { id: true, projectId: true, sprintId: true } });
      if (issues.length !== issueIds.length || issues.some((issue) => issue.projectId !== ctx.state.project.id)) {
        throw new ClientError("One or more issues are outside this project", 404);
      }
      const changes = issues.filter((issue) => issue.sprintId !== (sprintId || null));
      for (const issue of changes) {
        await tx.issue.update({ where: { id: issue.id }, data: { sprintId: sprintId || null } });
        await createIssueActivity({
          issueId: issue.id,
          userId: ctx.state.user.id,
          type: ActivityType.SPRINT,
          field: "sprintId",
          oldValue: issue.sprintId || "none",
          newValue: sprintId || "none",
          message: `${ctx.state.user.name} moved issue to ${sprint?.name || "Backlog"}`,
          client: tx,
        });
      }
      return changes.length;
    });

    publish(`project:${ctx.state.project.id}`, {
      type: "sprint.planned",
      sprintId: sprintId || null,
    });

    return { success: true, changed: result };
  },
  [requireUser, requireProjectAccess(["OWNER", "ADMIN", "MEMBER"])],
);
