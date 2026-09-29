import { subscribe } from "@/lib/server/events";
import { fail } from "@/lib/server/api";

export const runtime = "nodejs";

export async function GET(request) {
  const url = new URL(request.url);
  const projectId = url.searchParams.get("projectId");
  if (!projectId) {
    return fail("projectId is required", 400);
  }

  const encoder = new TextEncoder();
  const channel = `project:${projectId}`;

  let unsubscribe = null;
  let pingInterval = null;

  const stream = new ReadableStream({
    start(controller) {
      const send = (event, payload) => {
        controller.enqueue(
          encoder.encode(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`),
        );
      };

      send("ready", { ok: true, ts: Date.now() });

      unsubscribe = subscribe(channel, (payload) => {
        send("update", payload);
      });

      pingInterval = setInterval(() => {
        send("ping", { ts: Date.now() });
      }, 20000);
    },
    cancel() {
      if (unsubscribe) {
        unsubscribe();
      }
      if (pingInterval) {
        clearInterval(pingInterval);
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
