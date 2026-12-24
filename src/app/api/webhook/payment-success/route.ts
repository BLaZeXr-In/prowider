import { NextRequest, NextResponse } from "next/server";
import { processPaymentWebhook } from "@/lib/payments";
import { WEBHOOK_SIGNATURE_HEADER } from "@/lib/webhook-security";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const rawBody = await req.text();
    const signature = req.headers.get(WEBHOOK_SIGNATURE_HEADER);

    const result = await processPaymentWebhook(rawBody, signature);

    return NextResponse.json(
      {
        ok: result.ok,
        status: result.status,
        duplicate: result.duplicate,
        quotaReset: result.quotaReset,
        eventId: result.eventId,
        orderId: result.orderId,
        paymentId: result.paymentId,
        paymentStatus: result.paymentStatus,
        webhookEventId: result.webhookEvent?.id ?? null,
        error: result.error,
      },
      { status: result.httpStatus }
    );
  } catch (error) {
    console.error("POST /api/webhook/payment-success failed:", error);
    return NextResponse.json(
      {
        ok: false,
        error: "Webhook processing failed",
        code: "INTERNAL_ERROR",
      },
      { status: 500 }
    );
  }
}
