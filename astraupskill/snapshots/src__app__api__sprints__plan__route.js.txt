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
      return fail("Viewers cannot plan sprints", 403);
    }

    const { issueIds, sprintId } = ctx.body;
    if (!Array.isArray(issueIds) || issueIds.length === 0) {
      return fail("issueIds is required", 400);
    }

    const sprint =
      sprintId === null
        ? null
        : await prisma.sprint.findUnique({
            where: { id: sprintId },
          });

    if (sprintId && (!sprint || sprint.projectId !== ctx.state.project.id)) {
      return fail("Sprint not found", 404);
    }

    await prisma.$transaction(
      issueIds.map((issueId) =>
        prisma.issue.update({
          where: { id: issueId },
          data: {
            sprintId: sprintId || null,
          },
        }),
      ),
    );

    await Promise.all(
      issueIds.map((issueId) =>
        createIssueActivity({
          issueId,
          userId: ctx.state.user.id,
          type: ActivityType.SPRINT,
          field: "sprintId",
          oldValue: null,
          newValue: sprintId || "none",
          message: `${ctx.state.user.name} moved issue to ${sprint?.name || "Backlog"}`,
        }),
      ),
    );

    publish(`project:${ctx.state.project.id}`, {
      type: "sprint.planned",
      sprintId: sprintId || null,
    });

    return { success: true };
  },
  [requireUser, requireProjectAccess(["OWNER", "ADMIN", "MEMBER"])],
);
