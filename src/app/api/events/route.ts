import { NextRequest } from "next/server";
import { getRealtimeEventsSince } from "@/lib/events";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const POLL_INTERVAL_MS = 1500;
const HEARTBEAT_INTERVAL_MS = 15_000;

export async function GET(req: NextRequest) {
  const initialAfterId =
    req.nextUrl.searchParams.get("afterId")?.trim() ||
    req.headers.get("last-event-id")?.trim() ||
    undefined;

  const encoder = new TextEncoder();
  let cleanup = () => {};

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      let inFlight = false;
      let afterId: string | undefined = initialAfterId;
      let pollTimer: ReturnType<typeof setInterval> | null = null;
      let heartbeatTimer: ReturnType<typeof setInterval> | null = null;

      cleanup = () => {
        if (closed) return;
        closed = true;
        if (pollTimer) {
          clearInterval(pollTimer);
          pollTimer = null;
        }
        if (heartbeatTimer) {
          clearInterval(heartbeatTimer);
          heartbeatTimer = null;
        }
        req.signal.removeEventListener("abort", cleanup);
        try {
          controller.close();
        } catch {
          // Stream may already be closed/cancelled by client.
        }
      };

      const safeEnqueue = (chunk: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          cleanup();
        }
      };

      req.signal.addEventListener("abort", cleanup, { once: true });

      // If no cursor was supplied, anchor at the latest existing event ID
      // so the client receives all subsequent events without replaying history.
      if (!afterId) {
        try {
          const latest = await prisma.realtimeEvent.findFirst({
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            select: { id: true },
          });
          afterId = latest?.id;
        } catch (error) {
          console.warn("SSE initial cursor lookup failed:", error);
        }
      }

      if (closed || req.signal.aborted) {
        cleanup();
        return;
      }

      safeEnqueue(
        `event: ready\ndata: ${JSON.stringify({
          status: "connected",
          afterId: afterId ?? null,
          timestamp: new Date().toISOString(),
        })}\n\n`
      );

      const pollEvents = async () => {
        if (closed || inFlight) return;
        inFlight = true;
        try {
          const events = await getRealtimeEventsSince({
            afterId,
            limit: 100,
          });
          for (const event of events) {
            if (closed) break;
            afterId = event.id;
            const payload = {
              id: event.id,
              type: event.type,
              payload: event.payload,
              createdAt: event.createdAt.toISOString(),
            };
            safeEnqueue(
              `id: ${event.id}\nevent: ${event.type}\ndata: ${JSON.stringify(payload)}\n\n`
            );
          }
        } catch (error) {
          console.warn("SSE event poll error:", error);
        } finally {
          inFlight = false;
        }
      };

      pollTimer = setInterval(() => {
        void pollEvents();
      }, POLL_INTERVAL_MS);

      heartbeatTimer = setInterval(() => {
        safeEnqueue(": ping\n\n");
      }, HEARTBEAT_INTERVAL_MS);

      // Flush immediately once in case events arrived between cursor lookup and timer start
      if (initialAfterId) {
        await pollEvents();
      }
    },
    cancel() {
      cleanup();
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
