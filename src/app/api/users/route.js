import { prisma } from "@/lib/prisma";
import { createApiHandler } from "@/lib/server/api";
import { requireUser } from "@/lib/server/access";

export const runtime = "nodejs";

export const GET = createApiHandler(
  async (ctx) => {
    const users = await prisma.user.findMany({
      orderBy: { name: "asc" },
    });

    return {
      currentUser: ctx.state.user,
      users,
    };
  },
  [requireUser],
);
