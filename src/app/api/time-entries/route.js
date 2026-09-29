import { ActivityType } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { createApiHandler, fail } from "@/lib/server/api";
import { createIssueActivity } from "@/lib/server/activity";
import { requireProjectAccess, requireUser } from "@/lib/server/access";

export const runtime = "nodejs";

function startOfWeek(date) {
  const copy = new Date(date);
  const day = copy.getDay();
  const diff = copy.getDate() - day + (day === 0 ? -6 : 1);
  copy.setDate(diff);
  copy.setHours(0, 0, 0, 0);
  return copy;
}

export const GET = createApiHandler(
  async (ctx) => {
    const now = new Date();
    const start = ctx.query.start ? new Date(ctx.query.start) : startOfWeek(now);
    const end = ctx.query.end
      ? new Date(ctx.query.end)
      : new Date(start.getTime() + 7 * 24 * 60 * 60 * 1000);

    const entries = await prisma.timeEntry.findMany({
      where: {
        workspaceId: ctx.state.project.workspaceId,
        issue: {
          projectId: ctx.state.project.id,
        },
        entryDate: {
          gte: start,
          lt: end,
        },
      },
      include: {
        issue: true,
        user: true,
      },
      orderBy: [{ entryDate: "desc" }],
    });

    const byUser = entries.reduce((acc, entry) => {
      const key = entry.user.name;
      acc[key] = (acc[key] || 0) + entry.minutes;
      return acc;
    }, {});

    return {
      entries,
      totalsByUser: byUser,
      totalMinutes: entries.reduce((sum, entry) => sum + entry.minutes, 0),
    };
  },
  [requireUser, requireProjectAccess()],
);

export const POST = createApiHandler(
  async (ctx) => {
    if (ctx.state.membership.role === "VIEWER") {
      return fail("Viewers cannot log time", 403);
    }

    const { issueId, minutes } = ctx.body;
    if (!issueId || !minutes) {
      return fail("issueId and minutes are required", 400);
    }

    const issue = await prisma.issue.findUnique({
      where: { id: issueId },
    });
    if (!issue || issue.projectId !== ctx.state.project.id) {
      return fail("Issue not found", 404);
    }

    const entry = await prisma.timeEntry.create({
      data: {
        workspaceId: issue.workspaceId,
        issueId: issue.id,
        userId: ctx.state.user.id,
        minutes: Number(minutes),
        entryDate: ctx.body.entryDate ? new Date(ctx.body.entryDate) : new Date(),
        description: ctx.body.description || "",
      },
      include: {
        issue: true,
        user: true,
      },
    });

    await createIssueActivity({
      issueId: issue.id,
      userId: ctx.state.user.id,
      type: ActivityType.TIME_LOGGED,
      field: "minutes",
      oldValue: null,
      newValue: String(minutes),
      message: `${ctx.state.user.name} logged ${minutes} minutes`,
    });

    return { entry };
  },
  [requireUser, requireProjectAccess(["OWNER", "ADMIN", "MEMBER"])],
);
