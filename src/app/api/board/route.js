import { prisma } from "@/lib/prisma";
import { parseIssueQuery, buildIssueWhereFromQuery } from "@/lib/search";
import { createApiHandler } from "@/lib/server/api";
import { requireProjectAccess, requireUser } from "@/lib/server/access";
import { issueInclude } from "@/lib/server/includes";

export const runtime = "nodejs";

export const GET = createApiHandler(
  async (ctx) => {
    const { project } = ctx.state;
    const search = ctx.query.q || "";
    const parsed = parseIssueQuery(search);
    const where = buildIssueWhereFromQuery(parsed, ctx.state.user.id);
    where.projectId = project.id;

    const [board, issues, sprints, labels] = await Promise.all([
      prisma.board.findUnique({
        where: { projectId: project.id },
        include: {
          columns: {
            orderBy: {
              position: "asc",
            },
          },
        },
      }),
      prisma.issue.findMany({
        where,
        include: issueInclude,
        orderBy: [
          { position: "asc" },
          { createdAt: "asc" },
        ],
      }),
      prisma.sprint.findMany({
        where: { projectId: project.id },
        orderBy: [{ state: "asc" }, { startDate: "desc" }],
      }),
      prisma.label.findMany({
        where: { workspaceId: project.workspaceId },
        orderBy: { name: "asc" },
      }),
    ]);

    return {
      project,
      board,
      sprints,
      labels,
      issues,
    };
  },
  [requireUser, requireProjectAccess()],
);
