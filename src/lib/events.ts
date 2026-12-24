import { Prisma, type RealtimeEvent } from "@prisma/client";
import { prisma, type PrismaDbClient } from "@/lib/prisma";

export type RealtimeEventType =
  | "LEAD_CREATED"
  | "LEAD_ALLOCATED"
  | "LEAD_PENDING_ALLOCATION"
  | "LEAD_RETRY_ALLOCATED"
  | "LEAD_RETRY_PENDING"
  | "NOTIFICATION_SENT"
  | "NOTIFICATION_FAILED"
  | "PROVIDER_UPDATED"
  | "PAYMENT_ORDER_CREATED"
  | "PAYMENT_SUCCEEDED"
  | "PAYMENT_FAILED"
  | "WEBHOOK_DUPLICATE_IGNORED"
  | "WEBHOOK_INVALID_SIGNATURE";

/**
 * Persists a realtime event row in PostgreSQL so SSE streams and dashboards
 * can observe changes across server instances with no external broker.
 */
export async function recordRealtimeEvent(
  txOrDb: PrismaDbClient,
  type: RealtimeEventType,
  payload: Prisma.InputJsonValue
): Promise<RealtimeEvent> {
  return txOrDb.realtimeEvent.create({
    data: {
      type,
      payload,
    },
  });
}

export async function getRealtimeEventsSince(opts?: {
  since?: Date;
  afterId?: string;
  limit?: number;
}): Promise<RealtimeEvent[]> {
  const limit = Math.min(Math.max(opts?.limit ?? 50, 1), 200);

  if (opts?.afterId) {
    const cursorEvent = await prisma.realtimeEvent.findUnique({
      where: { id: opts.afterId },
      select: { id: true, createdAt: true },
    });
    if (!cursorEvent) {
      return [];
    }
    return prisma.realtimeEvent.findMany({
      where: {
        OR: [
          { createdAt: { gt: cursorEvent.createdAt } },
          {
            createdAt: cursorEvent.createdAt,
            id: { gt: cursorEvent.id },
          },
        ],
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: limit,
    });
  }

  return prisma.realtimeEvent.findMany({
    where: opts?.since ? { createdAt: { gt: opts.since } } : undefined,
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: limit,
  });
}
