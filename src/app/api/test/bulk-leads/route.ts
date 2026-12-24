import { randomInt } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { NotificationStatus } from "@prisma/client";
import { z } from "zod";
import { verifyAdminRequest } from "@/lib/auth";
import {
  AllocationConflictError,
  createAndDistributeLead,
  DuplicateLeadError,
  ServiceNotFoundError,
} from "@/lib/distribution";
import { normalizeMobileNumber } from "@/lib/validation";

export const dynamic = "force-dynamic";

const SERVICE_CODES = ["SERVICE_1", "SERVICE_2", "SERVICE_3"] as const;

const bulkLeadsSchema = z.object({
  count: z.union([z.literal(1), z.literal(10), z.literal(20)]),
  serviceCode: z
    .enum(["SERVICE_1", "SERVICE_2", "SERVICE_3", "MIXED"])
    .default("MIXED"),
  forceFailEmail: z.boolean().optional(),
  mobileOverride: z.string().trim().min(1).max(30).optional(),
  city: z.string().trim().min(2).max(80).default("Bengaluru"),
  customerPrefix: z.string().trim().min(1).max(60).default("Load Test Customer"),
});

function generateUniqueIndianMobile(index: number, runPrefix: number): string {
  // Always produces a valid 10-digit Indian-style mobile starting with 9.
  const suffix = String(index).padStart(2, "0");
  const prefix = String(runPrefix).padStart(7, "0");
  return `9${prefix}${suffix}`;
}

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

  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON request body", code: "INVALID_JSON" },
      { status: 400 }
    );
  }

  const parsed = bulkLeadsSchema.safeParse(rawBody);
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

  const {
    count,
    serviceCode,
    forceFailEmail,
    mobileOverride,
    city,
    customerPrefix,
  } = parsed.data;

  const normalizedOverride = mobileOverride
    ? normalizeMobileNumber(mobileOverride)
    : undefined;

  if (normalizedOverride && !/^\d{10}$/.test(normalizedOverride)) {
    return NextResponse.json(
      {
        error: "mobileOverride must normalize to exactly 10 digits",
        code: "VALIDATION_ERROR",
      },
      { status: 400 }
    );
  }

  const runPrefix = randomInt(1_000_000, 9_999_999);
  const startedAt = Date.now();

  const tasks = Array.from({ length: count }, (_, idx) => {
    const targetServiceCode =
      serviceCode === "MIXED"
        ? SERVICE_CODES[idx % SERVICE_CODES.length]
        : serviceCode;
    const mobileNumber =
      normalizedOverride ?? generateUniqueIndianMobile(idx, runPrefix);

    return {
      index: idx + 1,
      serviceCode: targetServiceCode,
      mobileNumber,
      customerName: `${customerPrefix} #${idx + 1}`,
      description: forceFailEmail
        ? `Bulk test enquiry #${idx + 1} for ${targetServiceCode} (forceFailEmail=true)`
        : `Bulk test enquiry #${idx + 1} for ${targetServiceCode}`,
    };
  });

  const settled = await Promise.allSettled(
    tasks.map((task) =>
      createAndDistributeLead({
        customerName: task.customerName,
        mobileNumber: task.mobileNumber,
        city,
        serviceCode: task.serviceCode,
        description: task.description,
        forceFailEmail,
      })
    )
  );

  const durationMs = Date.now() - startedAt;

  let allocated = 0;
  let pending = 0;
  let duplicates = 0;
  let failed = 0;
  let emailFailures = 0;

  const results = settled.map((outcome, idx) => {
    const task = tasks[idx];
    if (outcome.status === "fulfilled") {
      const value = outcome.value;
      const failedNotifs = value.notifications.filter(
        (n) => n.status === NotificationStatus.FAILED
      ).length;
      emailFailures += failedNotifs;

      if (value.allocated) {
        allocated += 1;
      } else {
        pending += 1;
      }

      return {
        index: task.index,
        status: value.allocated ? "ALLOCATED" : "PENDING_ALLOCATION",
        leadId: value.lead.id,
        serviceCode: value.lead.service.code,
        mobileNumber: value.lead.mobileNumber,
        assignedProviders: value.assignments.map((a) => ({
          code: a.provider.code,
          role: a.assignmentRole,
          notificationStatus: a.notificationStatus,
        })),
        allocationReason: value.allocationReason,
        emailFailures: failedNotifs,
      };
    }

    const err = outcome.reason;
    if (err instanceof DuplicateLeadError) {
      duplicates += 1;
      return {
        index: task.index,
        status: "DUPLICATE",
        serviceCode: task.serviceCode,
        mobileNumber: task.mobileNumber,
        code: err.code,
        error: err.message,
      };
    }

    failed += 1;
    if (
      err instanceof ServiceNotFoundError ||
      err instanceof AllocationConflictError
    ) {
      return {
        index: task.index,
        status: "FAILED",
        serviceCode: task.serviceCode,
        mobileNumber: task.mobileNumber,
        code: err.code,
        error: err.message,
      };
    }

    console.error(`Bulk lead #${task.index} failed:`, err);
    return {
      index: task.index,
      status: "FAILED",
      serviceCode: task.serviceCode,
      mobileNumber: task.mobileNumber,
      code: "INTERNAL_ERROR",
      error: err instanceof Error ? err.message : "Unexpected error",
    };
  });

  return NextResponse.json(
    {
      durationMs,
      summary: {
        requested: count,
        allocated,
        pending,
        duplicates,
        failed,
        emailFailures,
      },
      results,
    },
    { status: 200 }
  );
}
