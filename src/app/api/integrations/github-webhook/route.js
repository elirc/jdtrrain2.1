import { ActivityType, NotificationType } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { createApiHandler, fail } from "@/lib/server/api";
import { publish } from "@/lib/server/events";

export const runtime = "nodejs";

function extractIssueKeys(text) {
  const matches = text.match(/[A-Z]{2,10}-\d+/g) || [];
  return Array.from(new Set(matches));
}

export const POST = createApiHandler(async (ctx) => {
  const workspaceId = ctx.query.workspaceId || ctx.body.workspaceId;
  if (!workspaceId) {
    return fail("workspaceId is required", 400);
  }

  const integration = await prisma.integration.findFirst({
    where: {
      workspaceId,
      type: "GITHUB",
      isActive: true,
    },
  });

  if (!integration) {
    return fail("GitHub integration not configured", 404);
  }

  const payload = ctx.body || {};
  const headCommit = payload.head_commit || {};
  const commits = payload.commits || [];
  const pr = payload.pull_request || {};
  const textBlob = [
    headCommit.message,
    ...commits.map((item) => item.message),
    pr.title,
    pr.body,
  ]
    .filter(Boolean)
    .join("\n");

  const issueKeys = extractIssueKeys(textBlob);
  if (!issueKeys.length) {
    return { linkedIssues: [] };
  }

  const botUser = await prisma.user.findFirst({ orderBy: { createdAt: "asc" } });
  if (!botUser) {
    return fail("No bot user available", 500);
  }

  const issues = await prisma.issue.findMany({
    where: {
      workspaceId,
      key: { in: issueKeys },
    },
  });

  for (const issue of issues) {
    await prisma.issueActivity.create({
      data: {
        issueId: issue.id,
        userId: botUser.id,
        type: ActivityType.UPDATED,
        message: `GitHub update linked to ${issue.key}`,
        metadata: payload,
      },
    });

    if (issue.assigneeId && issue.assigneeId !== botUser.id) {
      await prisma.notification.create({
        data: {
          workspaceId,
          userId: issue.assigneeId,
          type: NotificationType.INTEGRATION,
          title: `GitHub activity on ${issue.key}`,
          body: "New commit or PR linked to your issue",
          metadata: {
            issueId: issue.id,
            event: payload.action || "push",
          },
        },
      });
    }

    publish(`project:${issue.projectId}`, {
      type: "integration.github",
      issueId: issue.id,
    });
  }

  return {
    linkedIssues: issues.map((issue) => issue.key),
  };
});
