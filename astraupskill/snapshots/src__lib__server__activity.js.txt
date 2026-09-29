import { ActivityType } from "@prisma/client";
import { prisma } from "@/lib/prisma";

export async function createIssueActivity({
  issueId,
  userId,
  type = ActivityType.UPDATED,
  field = null,
  oldValue = null,
  newValue = null,
  message,
  metadata = null,
}) {
  return prisma.issueActivity.create({
    data: {
      issueId,
      userId,
      type,
      field,
      oldValue,
      newValue,
      message,
      metadata,
    },
  });
}
