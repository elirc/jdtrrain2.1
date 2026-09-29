import { SprintState } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { createApiHandler, fail } from "@/lib/server/api";
import { requireProjectAccess, requireUser } from "@/lib/server/access";

export const runtime = "nodejs";

export const GET = createApiHandler(
  async (ctx) => {
    const sprints = await prisma.sprint.findMany({
      where: {
        projectId: ctx.state.project.id,
      },
      include: {
        issues: {
          include: {
            assignee: true,
            labels: {
              include: {
                label: true,
              },
            },
          },
          orderBy: [{ status: "asc" }, { position: "asc" }],
        },
      },
      orderBy: [{ state: "asc" }, { startDate: "desc" }],
    });

    return { sprints };
  },
  [requireUser, requireProjectAccess()],
);

export const POST = createApiHandler(
  async (ctx) => {
    if (ctx.state.membership.role === "VIEWER") {
      return fail("Viewers cannot create sprints", 403);
    }

    const { name, startDate, endDate } = ctx.body;
    if (!name || !startDate || !endDate) {
      return fail("name, startDate, endDate are required", 400);
    }

    const sprint = await prisma.sprint.create({
      data: {
        projectId: ctx.state.project.id,
        name,
        goal: ctx.body.goal || "",
        state: (ctx.body.state || SprintState.PLANNED).toUpperCase(),
        startDate: new Date(startDate),
        endDate: new Date(endDate),
      },
    });

    return { sprint };
  },
  [requireUser, requireProjectAccess(["OWNER", "ADMIN", "MEMBER"])],
);
