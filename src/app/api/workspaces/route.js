import { prisma } from "@/lib/prisma";
import { createApiHandler } from "@/lib/server/api";
import { requireUser } from "@/lib/server/access";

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
              orderBy: {
                createdAt: "desc",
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

    return {
      workspaces: memberships.map((entry) => ({
        ...entry.workspace,
        currentUserRole: entry.role,
      })),
    };
  },
  [requireUser],
);
