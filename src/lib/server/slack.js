import { IntegrationType } from "@prisma/client";
import { prisma } from "@/lib/prisma";

export async function sendSlackMessage(workspaceId, text) {
  const integrations = await prisma.integration.findMany({
    where: {
      workspaceId,
      type: IntegrationType.SLACK,
      isActive: true,
    },
  });

  await Promise.all(
    integrations
      .map((entry) => entry.config)
      .filter((config) => config && typeof config === "object" && config.webhookUrl)
      .map((config) =>
        fetch(config.webhookUrl, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            text,
          }),
        }).catch(() => null),
      ),
  );
}
