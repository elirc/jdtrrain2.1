import { prisma } from "@/lib/prisma";
import { createApiHandler } from "@/lib/server/api";
import { requireProjectAccess, requireUser } from "@/lib/server/access";

export const runtime = "nodejs";

function daysBetween(start, end) {
  const ms = end.getTime() - start.getTime();
  return Math.max(0, Math.round(ms / (1000 * 60 * 60 * 24)));
}

export const GET = createApiHandler(
  async (ctx) => {
    const [issues, sprints] = await Promise.all([
      prisma.issue.findMany({
        where: {
          projectId: ctx.state.project.id,
        },
        include: {
          assignee: true,
          labels: {
            include: {
              label: true,
            },
          },
          sprint: true,
        },
      }),
      prisma.sprint.findMany({
        where: {
          projectId: ctx.state.project.id,
        },
        include: {
          issues: true,
        },
        orderBy: {
          startDate: "asc",
        },
      }),
    ]);

    const velocity = sprints.map((sprint) => ({
      sprint: sprint.name,
      points: sprint.issues
        .filter((issue) => issue.status === "DONE")
        .reduce((sum, issue) => sum + (issue.storyPoints || 0), 0),
    }));

    const assigneeDistribution = Object.entries(
      issues.reduce((acc, issue) => {
        const key = issue.assignee?.name || "Unassigned";
        acc[key] = (acc[key] || 0) + 1;
        return acc;
      }, {}),
    ).map(([name, count]) => ({ name, count }));

    const priorityDistribution = Object.entries(
      issues.reduce((acc, issue) => {
        acc[issue.priority] = (acc[issue.priority] || 0) + 1;
        return acc;
      }, {}),
    ).map(([priority, count]) => ({ priority, count }));

    const labelDistribution = Object.entries(
      issues.reduce((acc, issue) => {
        for (const label of issue.labels) {
          acc[label.label.name] = (acc[label.label.name] || 0) + 1;
        }
        return acc;
      }, {}),
    ).map(([label, count]) => ({ label, count }));

    const doneIssues = issues.filter((issue) => issue.status === "DONE");
    const cycleTimeDays = doneIssues.map((issue) => daysBetween(issue.createdAt, issue.updatedAt));
    const avgCycleTime =
      cycleTimeDays.length > 0
        ? Number((cycleTimeDays.reduce((sum, value) => sum + value, 0) / cycleTimeDays.length).toFixed(2))
        : 0;

    const activeSprint = sprints.find((sprint) => sprint.state === "ACTIVE");
    const burndown = activeSprint
      ? (() => {
          const totalPoints = activeSprint.issues.reduce(
            (sum, issue) => sum + (issue.storyPoints || 0),
            0,
          );
          const start = activeSprint.startDate;
          const end = activeSprint.endDate;
          const totalDays = Math.max(1, daysBetween(start, end));
          return Array.from({ length: totalDays + 1 }).map((_, idx) => {
            const date = new Date(start);
            date.setDate(start.getDate() + idx);
            const remaining = Math.max(0, totalPoints - Math.round((totalPoints / totalDays) * idx));
            return {
              day: date.toISOString().slice(0, 10),
              remaining,
            };
          });
        })()
      : [];

    return {
      velocity,
      burndown,
      assigneeDistribution,
      priorityDistribution,
      labelDistribution,
      avgCycleTime,
      totalIssues: issues.length,
      doneIssues: doneIssues.length,
    };
  },
  [requireUser, requireProjectAccess()],
);
