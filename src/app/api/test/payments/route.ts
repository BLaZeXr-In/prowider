import { NextRequest, NextResponse } from "next/server";
import { verifyAdminRequest } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  let auth;
  try {
    auth = verifyAdminRequest(req);
  } catch (error) {
    console.error("Admin auth configuration error:", error);
    return NextResponse.json(
      {
        error: "Server authentication is not configured",
        code: "AUTH_CONFIG_ERROR",
      },
      { status: 500 }
    );
  }

  if (!auth.authorized) {
    return NextResponse.json(
      {
        error: "Unauthorized. Provide x-admin-token header or sign in at /test-tools.",
        code: "UNAUTHORIZED",
      },
      { status: 401 }
    );
  }

  const limitParam = Number(req.nextUrl.searchParams.get("limit") ?? "30");
  const limit = Number.isFinite(limitParam)
    ? Math.min(Math.max(Math.trunc(limitParam), 1), 100)
    : 30;

  try {
    const [payments, webhookEvents] = await Promise.all([
      prisma.subscriptionPayment.findMany({
        orderBy: { createdAt: "desc" },
        take: limit,
        include: {
          provider: {
            select: {
              id: true,
              code: true,
              name: true,
              email: true,
              subscriptionStatus: true,
              monthlyQuota: true,
              leadsUsedInPeriod: true,
            },
          },
        },
      }),
      prisma.paymentWebhookEvent.findMany({
        orderBy: { createdAt: "desc" },
        take: limit,
      }),
    ]);

    return NextResponse.json(
      {
        payments: payments.map((p) => ({
          id: p.id,
          orderId: p.orderId,
          providerId: p.providerId,
          amount: p.amount,
          currency: p.currency,
          status: p.status,
          createdAt: p.createdAt,
          updatedAt: p.updatedAt,
          provider: {
            ...p.provider,
            remainingQuota: Math.max(
              0,
              p.provider.monthlyQuota - p.provider.leadsUsedInPeriod
            ),
          },
        })),
        webhookEvents,
      },
      { status: 200 }
    );
  } catch (error) {
    console.error("GET /api/test/payments failed:", error);
    return NextResponse.json(
      { error: "Failed to load payments audit data", code: "INTERNAL_ERROR" },
      { status: 500 }
    );
  }
}
