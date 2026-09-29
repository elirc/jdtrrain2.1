import { prisma } from "@/lib/prisma";
import { createApiHandler } from "@/lib/server/api";
import { requireUser } from "@/lib/server/access";

export const runtime = "nodejs";

export const GET = createApiHandler(
  async (ctx) => {
    const notifications = await prisma.notification.findMany({
      where: {
        userId: ctx.state.user.id,
      },
      orderBy: {
        createdAt: "desc",
      },
      take: 100,
    });

    return {
      notifications,
      unreadCount: notifications.filter((item) => !item.readAt).length,
    };
  },
  [requireUser],
);

export const PATCH = createApiHandler(
  async (ctx) => {
    const ids = Array.isArray(ctx.body.ids) ? ctx.body.ids : null;
    await prisma.notification.updateMany({
      where: {
        userId: ctx.state.user.id,
        ...(ids ? { id: { in: ids } } : {}),
      },
      data: {
        readAt: new Date(),
      },
    });

    return { success: true };
  },
  [requireUser],
);
