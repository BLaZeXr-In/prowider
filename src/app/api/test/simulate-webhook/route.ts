import { randomBytes, randomUUID } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { WebhookEventStatus } from "@prisma/client";
import { z } from "zod";
import { verifyAdminRequest } from "@/lib/auth";
import { processPaymentWebhook } from "@/lib/payments";
import { prisma } from "@/lib/prisma";
import { generateWebhookSignature } from "@/lib/webhook-security";

export const dynamic = "force-dynamic";

const simulateWebhookSchema = z.object({
  scenario: z.enum([
    "valid_success",
    "failed_payment",
    "duplicate_event",
    "invalid_signature",
  ]),
  orderId: z.string().trim().min(1, "orderId is required").max(200),
  eventId: z.string().trim().min(1).max(200).optional(),
  amount: z.number().int().positive().optional(),
  currency: z.string().trim().length(3).optional(),
});

export async function POST(req: NextRequest) {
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

  let rawBodyInput: unknown;
  try {
    rawBodyInput = await req.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON request body", code: "INVALID_JSON" },
      { status: 400 }
    );
  }

  const parsed = simulateWebhookSchema.safeParse(rawBodyInput);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "Validation failed",
        code: "VALIDATION_ERROR",
        details: parsed.error.issues.map((i) => ({
          path: i.path.join("."),
          message: i.message,
        })),
      },
      { status: 400 }
    );
  }

  const { scenario, orderId, eventId, amount, currency } = parsed.data;

  try {
    let payload: Record<string, unknown>;
    let signature: string;
    let simulatedEventId: string;

    if (scenario === "duplicate_event") {
      let targetEventId = eventId;
      let targetEventType = "payment.succeeded";

      if (!targetEventId) {
        const latestEvent = await prisma.paymentWebhookEvent.findFirst({
          where: {
            orderId,
            signatureValid: true,
            status: {
              in: [
                WebhookEventStatus.PROCESSED,
                WebhookEventStatus.DUPLICATE_IGNORED,
              ],
            },
          },
          orderBy: { createdAt: "desc" },
          select: { eventId: true, eventType: true },
        });

        if (latestEvent) {
          targetEventId = latestEvent.eventId;
          targetEventType =
            latestEvent.eventType === "payment.failed"
              ? "payment.failed"
              : "payment.succeeded";
        } else {
          targetEventId = `evt_dup_${randomUUID()}`;
        }
      }

      simulatedEventId = targetEventId;
      payload = {
        eventId: simulatedEventId,
        eventType: targetEventType,
        orderId,
        ...(amount !== undefined ? { amount } : {}),
        ...(currency !== undefined ? { currency: currency.toUpperCase() } : {}),
        timestamp: new Date().toISOString(),
        metadata: { simulated: true, scenario },
      };
      const rawBody = JSON.stringify(payload);
      signature = generateWebhookSignature(rawBody);

      const result = await processPaymentWebhook(rawBody, signature);
      return NextResponse.json(
        {
          scenario,
          simulatedEventId,
          simulatedOrderId: orderId,
          signatureMode: "valid_hmac",
          result: {
            ok: result.ok,
            httpStatus: result.httpStatus,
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
        },
        { status: 200 }
      );
    }

    simulatedEventId = eventId ?? `evt_sim_${randomUUID()}`;
    const eventType =
      scenario === "failed_payment" ? "payment.failed" : "payment.succeeded";

    payload = {
      eventId: simulatedEventId,
      eventType,
      orderId,
      paymentId: `pay_sim_${randomBytes(6).toString("hex")}`,
      ...(amount !== undefined ? { amount } : {}),
      ...(currency !== undefined ? { currency: currency.toUpperCase() } : {}),
      timestamp: new Date().toISOString(),
      metadata: { simulated: true, scenario },
    };

    const rawBody = JSON.stringify(payload);

    if (scenario === "invalid_signature") {
      signature = `sha256=invalid_${randomBytes(16).toString("hex")}`;
    } else {
      signature = generateWebhookSignature(rawBody);
    }

    const result = await processPaymentWebhook(rawBody, signature);

    return NextResponse.json(
      {
        scenario,
        simulatedEventId,
        simulatedOrderId: orderId,
        signatureMode:
          scenario === "invalid_signature" ? "invalid" : "valid_hmac",
        result: {
          ok: result.ok,
          httpStatus: result.httpStatus,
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
      },
      { status: 200 }
    );
  } catch (error) {
    console.error("POST /api/test/simulate-webhook failed:", error);
    return NextResponse.json(
      {
        error: "Failed to simulate webhook",
        code: "INTERNAL_ERROR",
      },
      { status: 500 }
    );
  }
}
