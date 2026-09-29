import { prisma } from "@/lib/prisma";
import { fail } from "@/lib/server/api";

function getWorkspaceId(ctx) {
  return (
    ctx.body.workspaceId ||
    ctx.query.workspaceId ||
    ctx.body.workspace?.id ||
    ctx.query.workspace
  );
}

function getProjectId(ctx) {
  return (
    ctx.body.projectId ||
    ctx.query.projectId ||
    ctx.body.project?.id ||
    ctx.query.project
  );
}

export async function requireUser(ctx) {
  const userId =
    ctx.request.headers.get("x-user-id") ||
    ctx.body.userId ||
    ctx.query.userId;

  const fallbackUser = await prisma.user.findFirst({ orderBy: { createdAt: "asc" } });
  const user = userId
    ? await prisma.user.findUnique({ where: { id: userId } })
    : fallbackUser;

  if (!user) {
    return fail("No user found. Seed data first.", 401);
  }

  ctx.state.user = user;
  return null;
}

export function requireWorkspaceMembership(allowedRoles = null) {
  return async function workspaceMembershipMiddleware(ctx) {
    const workspaceId = getWorkspaceId(ctx);
    if (!workspaceId) {
      return fail("workspaceId is required", 400);
    }

    const membership = await prisma.workspaceMember.findUnique({
      where: {
        workspaceId_userId: {
          workspaceId,
          userId: ctx.state.user.id,
        },
      },
    });

    if (!membership) {
      return fail("Workspace access denied", 403);
    }

    if (allowedRoles && !allowedRoles.includes(membership.role)) {
      return fail("Insufficient workspace role", 403);
    }

    ctx.state.workspaceId = workspaceId;
    ctx.state.membership = membership;
    return null;
  };
}

export function requireProjectAccess(allowedRoles = null) {
  return async function projectAccessMiddleware(ctx) {
    const projectId = getProjectId(ctx);
    if (!projectId) {
      return fail("projectId is required", 400);
    }

    const project = await prisma.project.findUnique({ where: { id: projectId } });
    if (!project) {
      return fail("Project not found", 404);
    }

    const membership = await prisma.workspaceMember.findUnique({
      where: {
        workspaceId_userId: {
          workspaceId: project.workspaceId,
          userId: ctx.state.user.id,
        },
      },
    });

    if (!membership) {
      return fail("Project access denied", 403);
    }

    if (allowedRoles && !allowedRoles.includes(membership.role)) {
      return fail("Insufficient project role", 403);
    }

    ctx.state.project = project;
    ctx.state.workspaceId = project.workspaceId;
    ctx.state.membership = membership;
    return null;
  };
}
