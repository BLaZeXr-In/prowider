import { z } from "zod";
import {
  AllocationStatus,
  NotificationStatus,
  SubscriptionStatus,
} from "@prisma/client";

import { normalizeMobileNumber } from "@/lib/phone";

export { normalizeMobileNumber };

export const mobileNumberSchema = z
  .string()
  .trim()
  .transform(normalizeMobileNumber)
  .refine((val) => /^\d{10}$/.test(val), {
    message: "Mobile number must normalize to exactly 10 digits",
  });

export const createLeadSchema = z
  .object({
    customerName: z
      .string()
      .trim()
      .min(2, "Customer name must be at least 2 characters")
      .max(120, "Customer name must be at most 120 characters"),
    mobileNumber: mobileNumberSchema,
    city: z
      .string()
      .trim()
      .min(2, "City must be at least 2 characters")
      .max(80, "City must be at most 80 characters"),
    serviceId: z.string().trim().min(1).optional(),
    serviceCode: z.string().trim().min(1).optional(),
    description: z
      .string()
      .trim()
      .min(1, "Description is required")
      .max(2000, "Description must be at most 2000 characters"),
    forceFailEmail: z.boolean().optional(),
  })
  .refine((data) => Boolean(data.serviceId || data.serviceCode), {
    message: "Either serviceId or serviceCode is required",
    path: ["serviceCode"],
  });

export const subscribeRequestSchema = z
  .object({
    providerId: z.string().trim().min(1).optional(),
    providerCode: z.string().trim().min(1).optional(),
    amount: z
      .number()
      .int("Amount must be an integer in minor currency units (paise)")
      .positive("Amount must be positive")
      .max(100_000_000)
      .optional(),
    currency: z
      .string()
      .trim()
      .length(3, "Currency must be a 3-letter ISO code")
      .transform((val) => val.toUpperCase())
      .optional(),
  })
  .refine((data) => Boolean(data.providerId || data.providerCode), {
    message: "Either providerId or providerCode is required",
    path: ["providerId"],
  });

export const paymentWebhookPayloadSchema = z.object({
  eventId: z.string().trim().min(1, "eventId is required").max(200),
  eventType: z.enum(["payment.succeeded", "payment.failed"]),
  orderId: z.string().trim().min(1, "orderId is required").max(200),
  paymentId: z.string().trim().min(1).max(200).optional(),
  amount: z.number().int().positive().optional(),
  currency: z.string().trim().length(3).optional(),
  timestamp: z.string().trim().optional(),
  metadata: z.record(z.unknown()).optional(),
});

export const providerPatchSchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    email: z.string().trim().email().max(200).optional(),
    isActive: z.boolean().optional(),
    monthlyQuota: z.number().int().min(0).max(100_000).optional(),
    leadsUsedInPeriod: z.number().int().min(0).max(100_000).optional(),
    subscriptionStatus: z.nativeEnum(SubscriptionStatus).optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: "At least one field must be provided to update",
  });

export const retryAllocationSchema = z.object({
  leadId: z.string().trim().min(1, "leadId is required"),
  forceFailEmail: z.boolean().optional(),
});

export const retryNotificationSchema = z
  .object({
    leadId: z.string().trim().min(1).optional(),
    assignmentId: z.string().trim().min(1).optional(),
    forceFailEmail: z.boolean().optional(),
  })
  .refine((data) => Boolean(data.leadId || data.assignmentId), {
    message: "Either leadId or assignmentId is required",
  });

export const adminLoginSchema = z.object({
  token: z.string().min(1, "Admin token is required"),
});

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export const leadFilterQuerySchema = paginationQuerySchema.extend({
  serviceCode: z.string().trim().min(1).optional(),
  serviceId: z.string().trim().min(1).optional(),
  allocationStatus: z.nativeEnum(AllocationStatus).optional(),
  notificationStatus: z.nativeEnum(NotificationStatus).optional(),
  mobileNumber: z.string().trim().min(1).optional(),
  search: z.string().trim().min(1).max(120).optional(),
});

export const providerFilterQuerySchema = z.object({
  serviceCode: z.string().trim().min(1).optional(),
  isActive: z
    .enum(["true", "false"])
    .transform((val) => val === "true")
    .optional(),
  subscriptionStatus: z.nativeEnum(SubscriptionStatus).optional(),
});

export type CreateLeadInput = z.infer<typeof createLeadSchema>;
export type SubscribeRequestInput = z.infer<typeof subscribeRequestSchema>;
export type PaymentWebhookPayload = z.infer<typeof paymentWebhookPayloadSchema>;
export type ProviderPatchInput = z.infer<typeof providerPatchSchema>;
export type RetryAllocationInput = z.infer<typeof retryAllocationSchema>;
export type RetryNotificationInput = z.infer<typeof retryNotificationSchema>;
export type AdminLoginInput = z.infer<typeof adminLoginSchema>;
export type PaginationQuery = z.infer<typeof paginationQuerySchema>;
export type LeadFilterQuery = z.infer<typeof leadFilterQuerySchema>;
export type ProviderFilterQuery = z.infer<typeof providerFilterQuerySchema>;
