import { prisma } from "@/lib/prisma";
import { buildIssueWhereFromQuery, parseIssueQuery } from "@/lib/search";
import { createApiHandler, fail } from "@/lib/server/api";
import { requireUser, requireWorkspaceMembership } from "@/lib/server/access";

export const runtime = "nodejs";

export const GET = createApiHandler(
  async (ctx) => {
    const workspaceId = ctx.query.workspaceId;
    if (!workspaceId) {
      return fail("workspaceId is required", 400);
    }

    const parsed = parseIssueQuery(ctx.query.q || "");
    const where = buildIssueWhereFromQuery(parsed, ctx.state.user.id);
    where.workspaceId = workspaceId;

    if (ctx.query.projectId) {
      where.projectId = ctx.query.projectId;
    }

    const issues = await prisma.issue.findMany({
      where,
      include: {
        project: true,
        assignee: true,
      },
      take: 100,
      orderBy: [{ updatedAt: "desc" }],
    });

    return { issues };
  },
  [requireUser, requireWorkspaceMembership()],
);
