import { prisma } from "@/lib/prisma";
import { parseIssueQuery, buildIssueWhereFromQuery } from "@/lib/search";
import { createApiHandler } from "@/lib/server/api";
import { requireUser } from "@/lib/server/access";
import { issueInclude } from "@/lib/server/includes";

export const runtime = "nodejs";

export const GET = createApiHandler(
  async (ctx) => {
    const memberships = await prisma.workspaceMember.findMany({
      where: {
        userId: ctx.state.user.id,
      },
      include: {
        workspace: {
          include: {
            projects: {
              orderBy: {
                createdAt: "asc",
              },
            },
            members: {
              include: {
                user: true,
              },
            },
            savedFilters: {
              where: {
                OR: [{ isShared: true }, { userId: ctx.state.user.id }],
              },
            },
            integrations: true,
          },
        },
      },
      orderBy: {
        createdAt: "asc",
      },
    });

    const workspaces = memberships.map((entry) => ({
      ...entry.workspace,
      currentUserRole: entry.role,
    }));

    const selectedWorkspaceId =
      ctx.query.workspaceId || workspaces[0]?.id || null;
    const selectedWorkspace = workspaces.find((entry) => entry.id === selectedWorkspaceId);
    const selectedProjectId =
      ctx.query.projectId || selectedWorkspace?.projects?.[0]?.id || null;

    if (!selectedWorkspaceId || !selectedProjectId) {
      return {
        user: ctx.state.user,
        workspaces,
        selectedWorkspaceId,
        selectedProjectId,
        board: null,
        issues: [],
        labels: [],
        sprints: [],
      };
    }

    const selectedProject = selectedWorkspace.projects.find(
      (project) => project.id === selectedProjectId,
    );

    const parsed = parseIssueQuery(ctx.query.q || "");
    const where = buildIssueWhereFromQuery(parsed, ctx.state.user.id);
    where.projectId = selectedProjectId;

    const [board, issues, labels, sprints, notifications] = await Promise.all([
      prisma.board.findUnique({
        where: { projectId: selectedProjectId },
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
        orderBy: [{ position: "asc" }, { createdAt: "asc" }],
      }),
      prisma.label.findMany({
        where: {
          workspaceId: selectedWorkspaceId,
        },
        orderBy: {
          name: "asc",
        },
      }),
      prisma.sprint.findMany({
        where: {
          projectId: selectedProjectId,
        },
        orderBy: [{ state: "asc" }, { startDate: "desc" }],
      }),
      prisma.notification.findMany({
        where: {
          userId: ctx.state.user.id,
        },
        orderBy: {
          createdAt: "desc",
        },
        take: 30,
      }),
    ]);

    return {
      user: ctx.state.user,
      workspaces,
      selectedWorkspaceId,
      selectedProjectId,
      selectedProject,
      board,
      issues,
      labels,
      sprints,
      notifications,
      unreadCount: notifications.filter((item) => !item.readAt).length,
    };
  },
  [requireUser],
);
