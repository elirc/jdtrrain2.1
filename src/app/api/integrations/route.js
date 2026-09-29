import { IntegrationType } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { createApiHandler, fail } from "@/lib/server/api";
import { requireUser, requireWorkspaceMembership } from "@/lib/server/access";

export const runtime = "nodejs";

export const GET = createApiHandler(
  async (ctx) => {
    const integrations = await prisma.integration.findMany({
      where: {
        workspaceId: ctx.state.workspaceId,
      },
      orderBy: {
        createdAt: "asc",
      },
    });

    return { integrations };
  },
  [requireUser, requireWorkspaceMembership()],
);

export const POST = createApiHandler(
  async (ctx) => {
    const { type, name, config, isActive = true } = ctx.body;
    if (!type || !Object.values(IntegrationType).includes(String(type).toUpperCase())) {
      return fail("Valid integration type is required", 400);
    }

    const integration = await prisma.integration.create({
      data: {
        workspaceId: ctx.state.workspaceId,
        type: String(type).toUpperCase(),
        name: name || String(type).toUpperCase(),
        config: config || {},
        isActive,
      },
    });

    return { integration };
  },
  [requireUser, requireWorkspaceMembership(["OWNER", "ADMIN"])],
);
