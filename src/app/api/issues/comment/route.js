import { ActivityType, NotificationType } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { createApiHandler, fail } from "@/lib/server/api";
import { createIssueActivity } from "@/lib/server/activity";
import { requireProjectAccess, requireUser } from "@/lib/server/access";
import { publish } from "@/lib/server/events";
import { extractMentionNames } from "@/lib/server/mentions";

export const runtime = "nodejs";

export const POST = createApiHandler(
  async (ctx) => {
    const { issueId, body } = ctx.body;
    if (!issueId || !body?.trim()) {
      return fail("issueId and body are required", 400);
    }

    const issue = await prisma.issue.findUnique({
      where: { id: issueId },
      include: {
        assignee: true,
      },
    });

    if (!issue || issue.projectId !== ctx.state.project.id) {
      return fail("Issue not found", 404);
    }

    const mentionNames = extractMentionNames(body);
    const mentionOr = mentionNames.flatMap((name) => [
      { name: { contains: name, mode: "insensitive" } },
      { email: { contains: name, mode: "insensitive" } },
    ]);
    const mentionedUsers = mentionOr.length
      ? await prisma.user.findMany({
          where: {
            OR: mentionOr,
          },
        })
      : [];

    const comment = await prisma.issueComment.create({
      data: {
        issueId,
        userId: ctx.state.user.id,
        body: body.trim(),
        mentions: mentionedUsers.map((entry) => entry.id),
      },
      include: {
        user: true,
      },
    });

    await createIssueActivity({
      issueId: issue.id,
      userId: ctx.state.user.id,
      type: ActivityType.COMMENTED,
      message: `${ctx.state.user.name} commented`,
    });

    await Promise.all(
      mentionedUsers
        .filter((entry) => entry.id !== ctx.state.user.id)
        .map((entry) =>
          prisma.notification.create({
            data: {
              workspaceId: issue.workspaceId,
              userId: entry.id,
              type: NotificationType.MENTION,
              title: `Mentioned on ${issue.key}`,
              body: `${ctx.state.user.name} mentioned you in a comment`,
              metadata: {
                issueId: issue.id,
                commentId: comment.id,
              },
            },
          }),
        ),
    );

    publish(`project:${ctx.state.project.id}`, {
      type: "comment.created",
      issueId: issue.id,
    });

    return { comment };
  },
  [requireUser, requireProjectAccess()],
);
