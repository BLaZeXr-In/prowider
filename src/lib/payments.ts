import { randomBytes, randomUUID } from "crypto";
import {
  PaymentStatus,
  Prisma,
  SubscriptionStatus,
  WebhookEventStatus,
  type PaymentWebhookEvent,
  type ServiceProvider,
  type SubscriptionPayment,
} from "@prisma/client";
import { recordRealtimeEvent } from "@/lib/events";
import { prisma } from "@/lib/prisma";
import { paymentWebhookPayloadSchema } from "@/lib/validation";
import { verifyWebhookSignature } from "@/lib/webhook-security";

/**
 * Default monthly subscription amount in minor currency units (paise for INR).
 * 99900 paise = ₹999.00.
 */
export const DEFAULT_SUBSCRIPTION_AMOUNT_PAISE = 99_900;
export const DEFAULT_SUBSCRIPTION_CURRENCY = "INR";

export class ProviderNotFoundError extends Error {
  readonly code = "PROVIDER_NOT_FOUND" as const;
  readonly statusCode = 404 as const;

  constructor(identifier: string) {
    super(`Service provider not found: ${identifier}`);
    this.name = "ProviderNotFoundError";
  }
}

export interface CreateSubscriptionOrderInput {
  providerId?: string;
  providerCode?: string;
  amount?: number;
  currency?: string;
}

export interface CreateSubscriptionOrderResult {
  payment: SubscriptionPayment;
  provider: Pick<
    ServiceProvider,
    "id" | "code" | "name" | "email" | "subscriptionStatus" | "monthlyQuota" | "leadsUsedInPeriod"
  >;
}

export interface ProcessWebhookResult {
  ok: boolean;
  httpStatus: 200 | 400 | 401 | 404 | 500;
  status: WebhookEventStatus;
  duplicate: boolean;
  quotaReset: boolean;
  eventId: string;
  orderId: string | null;
  paymentId: string | null;
  paymentStatus: PaymentStatus | null;
  webhookEvent: PaymentWebhookEvent | null;
  error: string | null;
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002"
  );
}

function generateOrderId(): string {
  return `ord_${Date.now()}_${randomBytes(6).toString("hex")}`;
}

function safeJsonParse(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function asJsonValue(value: unknown): Prisma.InputJsonValue {
  if (value === null || value === undefined) {
    return {};
  }
  return value as Prisma.InputJsonValue;
}

/**
 * Creates a PENDING SubscriptionPayment order for a provider.
 * Intentionally does NOT activate the subscription or reset monthly quota;
 * activation happens strictly after a verified `payment.succeeded` webhook.
 */
export async function createSubscriptionOrder(
  input: CreateSubscriptionOrderInput
): Promise<CreateSubscriptionOrderResult> {
  const provider = input.providerId
    ? await prisma.serviceProvider.findUnique({
        where: { id: input.providerId },
      })
    : input.providerCode
      ? await prisma.serviceProvider.findUnique({
          where: { code: input.providerCode },
        })
      : null;

  if (!provider) {
    throw new ProviderNotFoundError(
      input.providerId ?? input.providerCode ?? "unknown"
    );
  }

  const amount = input.amount ?? DEFAULT_SUBSCRIPTION_AMOUNT_PAISE;
  const currency = (input.currency ?? DEFAULT_SUBSCRIPTION_CURRENCY).toUpperCase();
  const orderId = generateOrderId();

  const payment = await prisma.$transaction(async (tx) => {
    const created = await tx.subscriptionPayment.create({
      data: {
        providerId: provider.id,
        orderId,
        amount,
        currency,
        status: PaymentStatus.PENDING,
      },
    });

    await recordRealtimeEvent(tx, "PAYMENT_ORDER_CREATED", {
      paymentId: created.id,
      orderId: created.orderId,
      providerId: provider.id,
      providerCode: provider.code,
      amount: created.amount,
      currency: created.currency,
      status: created.status,
    });

    return created;
  });

  return {
    payment,
    provider: {
      id: provider.id,
      code: provider.code,
      name: provider.name,
      email: provider.email,
      subscriptionStatus: provider.subscriptionStatus,
      monthlyQuota: provider.monthlyQuota,
      leadsUsedInPeriod: provider.leadsUsedInPeriod,
    },
  };
}

/**
 * Records an INVALID_SIGNATURE webhook attempt safely without mutating payment or provider state.
 */
async function logInvalidSignatureEvent(
  rawBody: string
): Promise<PaymentWebhookEvent | null> {
  const parsed = safeJsonParse(rawBody);
  const obj =
    parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;

  const candidateEventId =
    typeof obj?.eventId === "string" && obj.eventId.trim().length > 0
      ? obj.eventId.trim()
      : null;
  const orderId =
    typeof obj?.orderId === "string" && obj.orderId.trim().length > 0
      ? obj.orderId.trim()
      : null;
  const paymentId =
    typeof obj?.paymentId === "string" && obj.paymentId.trim().length > 0
      ? obj.paymentId.trim()
      : null;
  const eventType =
    typeof obj?.eventType === "string" && obj.eventType.trim().length > 0
      ? obj.eventType.trim()
      : "unknown";

  const payloadToStore: Prisma.InputJsonValue = obj
    ? asJsonValue(obj)
    : { rawBodyPreview: rawBody.slice(0, 1000) };

  const uniqueEventId = candidateEventId
    ? `${candidateEventId}__invalid_${randomUUID()}`
    : `invalid_${randomUUID()}`;

  const created = await prisma.paymentWebhookEvent.create({
    data: {
      eventId: uniqueEventId,
      paymentId,
      orderId,
      eventType,
      signatureValid: false,
      processed: false,
      status: WebhookEventStatus.INVALID_SIGNATURE,
      errorMessage: "Invalid or missing x-webhook-signature header",
      payload: payloadToStore,
    },
  });

  try {
    await recordRealtimeEvent(prisma, "WEBHOOK_INVALID_SIGNATURE", {
      webhookEventId: created.id,
      eventId: created.eventId,
      orderId,
      eventType,
    });
  } catch (err) {
    console.warn("Failed to record invalid signature realtime event:", err);
  }

  return created;
}

/**
 * Verifies and processes an incoming payment webhook atomically and idempotently.
 *
 * Guarantees:
 * - Verifies HMAC-SHA256 signature FIRST before trusting any JSON payload.
 * - Logs invalid signatures to PaymentWebhookEvent without mutating state.
 * - Enforces eventId idempotency via unique constraint (catching P2002 -> DUPLICATE_IGNORED).
 * - Enforces order-level idempotency: repeated `payment.succeeded` webhooks with DIFFERENT
 *   eventIds for an already SUCCEEDED order will NEVER double-reset provider quota.
 * - Handles `payment.failed` without resetting quota or downgrading an already SUCCEEDED payment.
 */
export async function processPaymentWebhook(
  rawBody: string,
  signatureHeader: string | null | undefined
): Promise<ProcessWebhookResult> {
  // 1. Verify HMAC-SHA256 signature BEFORE parsing/acting on payload.
  const signatureValid = verifyWebhookSignature(rawBody, signatureHeader);
  if (!signatureValid) {
    const logged = await logInvalidSignatureEvent(rawBody);
    return {
      ok: false,
      httpStatus: 401,
      status: WebhookEventStatus.INVALID_SIGNATURE,
      duplicate: false,
      quotaReset: false,
      eventId: logged?.eventId ?? `invalid_${randomUUID()}`,
      orderId: logged?.orderId ?? null,
      paymentId: logged?.paymentId ?? null,
      paymentStatus: null,
      webhookEvent: logged,
      error: "Invalid or missing webhook signature",
    };
  }

  // 2. Parse JSON and validate payload schema.
  const parsedJson = safeJsonParse(rawBody);
  if (parsedJson === null) {
    const eventId = `error_${randomUUID()}`;
    const eventRecord = await prisma.paymentWebhookEvent.create({
      data: {
        eventId,
        eventType: "malformed_json",
        signatureValid: true,
        processed: false,
        status: WebhookEventStatus.ERROR,
        errorMessage: "Webhook body is not valid JSON",
        payload: { rawBodyPreview: rawBody.slice(0, 1000) },
      },
    });
    return {
      ok: false,
      httpStatus: 400,
      status: WebhookEventStatus.ERROR,
      duplicate: false,
      quotaReset: false,
      eventId,
      orderId: null,
      paymentId: null,
      paymentStatus: null,
      webhookEvent: eventRecord,
      error: "Invalid JSON payload",
    };
  }

  const validation = paymentWebhookPayloadSchema.safeParse(parsedJson);
  if (!validation.success) {
    const errorMessage = validation.error.issues
      .map((i) => `${i.path.join(".") || "payload"}: ${i.message}`)
      .join("; ");
    const eventId = `error_${randomUUID()}`;
    const eventRecord = await prisma.paymentWebhookEvent.create({
      data: {
        eventId,
        eventType: "invalid_payload",
        signatureValid: true,
        processed: false,
        status: WebhookEventStatus.ERROR,
        errorMessage,
        payload: asJsonValue(parsedJson),
      },
    });
    return {
      ok: false,
      httpStatus: 400,
      status: WebhookEventStatus.ERROR,
      duplicate: false,
      quotaReset: false,
      eventId,
      orderId: null,
      paymentId: null,
      paymentStatus: null,
      webhookEvent: eventRecord,
      error: errorMessage,
    };
  }

  const payload = validation.data;

  // 3. Process atomically with eventId uniqueness and row-level payment locking.
  try {
    const txResult = await prisma.$transaction(
      async (tx) => {
        const eventRecord = await tx.paymentWebhookEvent.create({
          data: {
            eventId: payload.eventId,
            paymentId: payload.paymentId ?? null,
            orderId: payload.orderId,
            eventType: payload.eventType,
            signatureValid: true,
            processed: false,
            status: WebhookEventStatus.PROCESSED,
            payload: asJsonValue(parsedJson),
          },
        });

        const lockedPayments = await tx.$queryRaw<
          Array<{
            id: string;
            providerId: string;
            orderId: string;
            amount: number;
            currency: string;
            status: PaymentStatus;
          }>
        >`
          SELECT "id", "providerId", "orderId", "amount", "currency", "status"
          FROM "SubscriptionPayment"
          WHERE "orderId" = ${payload.orderId}
          FOR UPDATE
        `;

        if (lockedPayments.length === 0) {
          const updatedEvent = await tx.paymentWebhookEvent.update({
            where: { id: eventRecord.id },
            data: {
              processed: false,
              status: WebhookEventStatus.FAILED,
              errorMessage: `Subscription order not found: ${payload.orderId}`,
            },
          });
          return {
            ok: false,
            httpStatus: 404 as const,
            status: WebhookEventStatus.FAILED,
            duplicate: false,
            quotaReset: false,
            eventId: payload.eventId,
            orderId: payload.orderId,
            paymentId: payload.paymentId ?? null,
            paymentStatus: null,
            webhookEvent: updatedEvent,
            error: `Subscription order not found: ${payload.orderId}`,
          };
        }

        const payment = lockedPayments[0];

        // Validate amount & currency when included in the webhook payload
        // so a mismatched payment never activates a subscription or resets quota.
        const mismatchReasons: string[] = [];
        if (
          payload.amount !== undefined &&
          payload.amount !== payment.amount
        ) {
          mismatchReasons.push(
            `amount mismatch (expected ${payment.amount}, received ${payload.amount})`
          );
        }
        if (
          payload.currency !== undefined &&
          payload.currency.toUpperCase() !== payment.currency.toUpperCase()
        ) {
          mismatchReasons.push(
            `currency mismatch (expected ${payment.currency.toUpperCase()}, received ${payload.currency.toUpperCase()})`
          );
        }
        if (mismatchReasons.length > 0) {
          const errorMessage = `Webhook payload does not match order ${payment.orderId}: ${mismatchReasons.join("; ")}`;
          const updatedEvent = await tx.paymentWebhookEvent.update({
            where: { id: eventRecord.id },
            data: {
              processed: false,
              status: WebhookEventStatus.ERROR,
              errorMessage,
            },
          });
          return {
            ok: false,
            httpStatus: 400 as const,
            status: WebhookEventStatus.ERROR,
            duplicate: false,
            quotaReset: false,
            eventId: payload.eventId,
            orderId: payment.orderId,
            paymentId: payload.paymentId ?? payment.id,
            paymentStatus: payment.status,
            webhookEvent: updatedEvent,
            error: errorMessage,
          };
        }

        if (payload.eventType === "payment.succeeded") {
          // Order-level idempotency: never double-reset quota if order already SUCCEEDED
          // (even when a replay arrives with a different eventId).
          if (payment.status === PaymentStatus.SUCCEEDED) {
            const updatedEvent = await tx.paymentWebhookEvent.update({
              where: { id: eventRecord.id },
              data: {
                processed: true,
                status: WebhookEventStatus.DUPLICATE_IGNORED,
                errorMessage:
                  "Order already SUCCEEDED; quota reset skipped to prevent double-reset",
              },
            });

            await recordRealtimeEvent(tx, "WEBHOOK_DUPLICATE_IGNORED", {
              eventId: payload.eventId,
              orderId: payment.orderId,
              providerId: payment.providerId,
              reason: "ORDER_ALREADY_SUCCEEDED",
            });

            return {
              ok: true,
              httpStatus: 200 as const,
              status: WebhookEventStatus.DUPLICATE_IGNORED,
              duplicate: true,
              quotaReset: false,
              eventId: payload.eventId,
              orderId: payment.orderId,
              paymentId: payload.paymentId ?? payment.id,
              paymentStatus: PaymentStatus.SUCCEEDED,
              webhookEvent: updatedEvent,
              error: null,
            };
          }

          await tx.subscriptionPayment.update({
            where: { id: payment.id },
            data: { status: PaymentStatus.SUCCEEDED },
          });

          const updatedProvider = await tx.serviceProvider.update({
            where: { id: payment.providerId },
            data: {
              subscriptionStatus: SubscriptionStatus.ACTIVE,
              leadsUsedInPeriod: 0,
              quotaPeriodStart: new Date(),
            },
            select: {
              id: true,
              code: true,
              subscriptionStatus: true,
              leadsUsedInPeriod: true,
              monthlyQuota: true,
              quotaPeriodStart: true,
            },
          });

          const updatedEvent = await tx.paymentWebhookEvent.update({
            where: { id: eventRecord.id },
            data: {
              processed: true,
              status: WebhookEventStatus.PROCESSED,
              errorMessage: null,
            },
          });

          await recordRealtimeEvent(tx, "PAYMENT_SUCCEEDED", {
            eventId: payload.eventId,
            orderId: payment.orderId,
            paymentId: payload.paymentId ?? payment.id,
            providerId: updatedProvider.id,
            providerCode: updatedProvider.code,
            subscriptionStatus: updatedProvider.subscriptionStatus,
            leadsUsedInPeriod: updatedProvider.leadsUsedInPeriod,
            quotaPeriodStart: updatedProvider.quotaPeriodStart.toISOString(),
            quotaReset: true,
          });

          return {
            ok: true,
            httpStatus: 200 as const,
            status: WebhookEventStatus.PROCESSED,
            duplicate: false,
            quotaReset: true,
            eventId: payload.eventId,
            orderId: payment.orderId,
            paymentId: payload.paymentId ?? payment.id,
            paymentStatus: PaymentStatus.SUCCEEDED,
            webhookEvent: updatedEvent,
            error: null,
          };
        }

        // Handle payment.failed
        if (payment.status === PaymentStatus.SUCCEEDED) {
          const updatedEvent = await tx.paymentWebhookEvent.update({
            where: { id: eventRecord.id },
            data: {
              processed: true,
              status: WebhookEventStatus.DUPLICATE_IGNORED,
              errorMessage:
                "Ignored payment.failed webhook because order is already SUCCEEDED",
            },
          });

          await recordRealtimeEvent(tx, "WEBHOOK_DUPLICATE_IGNORED", {
            eventId: payload.eventId,
            orderId: payment.orderId,
            providerId: payment.providerId,
            reason: "LATE_FAILURE_FOR_SUCCEEDED_ORDER",
          });

          return {
            ok: true,
            httpStatus: 200 as const,
            status: WebhookEventStatus.DUPLICATE_IGNORED,
            duplicate: true,
            quotaReset: false,
            eventId: payload.eventId,
            orderId: payment.orderId,
            paymentId: payload.paymentId ?? payment.id,
            paymentStatus: PaymentStatus.SUCCEEDED,
            webhookEvent: updatedEvent,
            error: null,
          };
        }

        await tx.subscriptionPayment.update({
          where: { id: payment.id },
          data: { status: PaymentStatus.FAILED },
        });

        const updatedEvent = await tx.paymentWebhookEvent.update({
          where: { id: eventRecord.id },
          data: {
            processed: true,
            status: WebhookEventStatus.PROCESSED,
            errorMessage: null,
          },
        });

        await recordRealtimeEvent(tx, "PAYMENT_FAILED", {
          eventId: payload.eventId,
          orderId: payment.orderId,
          paymentId: payload.paymentId ?? payment.id,
          providerId: payment.providerId,
          quotaReset: false,
        });

        return {
          ok: true,
          httpStatus: 200 as const,
          status: WebhookEventStatus.PROCESSED,
          duplicate: false,
          quotaReset: false,
          eventId: payload.eventId,
          orderId: payment.orderId,
          paymentId: payload.paymentId ?? payment.id,
          paymentStatus: PaymentStatus.FAILED,
          webhookEvent: updatedEvent,
          error: null,
        };
      },
      { maxWait: 10_000, timeout: 15_000 }
    );

    return txResult;
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      const existingEvent = await prisma.paymentWebhookEvent.findUnique({
        where: { eventId: payload.eventId },
      });
      const existingPayment = await prisma.subscriptionPayment.findUnique({
        where: { orderId: payload.orderId },
        select: { id: true, status: true },
      });

      try {
        await recordRealtimeEvent(prisma, "WEBHOOK_DUPLICATE_IGNORED", {
          eventId: payload.eventId,
          orderId: payload.orderId,
          reason: "DUPLICATE_EVENT_ID",
        });
      } catch (eventErr) {
        console.warn("Failed to record duplicate webhook event:", eventErr);
      }

      return {
        ok: true,
        httpStatus: 200,
        status: WebhookEventStatus.DUPLICATE_IGNORED,
        duplicate: true,
        quotaReset: false,
        eventId: payload.eventId,
        orderId: payload.orderId,
        paymentId: payload.paymentId ?? existingPayment?.id ?? null,
        paymentStatus: existingPayment?.status ?? null,
        webhookEvent: existingEvent,
        error: null,
      };
    }

    throw error;
  }
}
