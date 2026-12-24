import { NextRequest, NextResponse } from "next/server";
import { NotificationStatus } from "@prisma/client";
import { verifyAdminRequest } from "@/lib/auth";
import { retryFailedNotifications } from "@/lib/distribution";
import { type NotificationResult } from "@/lib/notifications";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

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

  let forceFailEmail: boolean | undefined;
  const text = await req.text();
  if (text.trim().length > 0) {
    try {
      const parsed = JSON.parse(text) as { forceFailEmail?: unknown };
      if (typeof parsed.forceFailEmail === "boolean") {
        forceFailEmail = parsed.forceFailEmail;
      }
    } catch {
      return NextResponse.json(
        { error: "Invalid JSON request body", code: "INVALID_JSON" },
        { status: 400 }
      );
    }
  }

  try {
    const failedAssignments = await prisma.leadAssignment.findMany({
      where: {
        notificationStatus: {
          in: [NotificationStatus.FAILED, NotificationStatus.PENDING],
        },
      },
      select: { id: true },
      orderBy: { createdAt: "asc" },
    });

    const results: NotificationResult[] = [];
    let succeededCount = 0;
    let failedCount = 0;

    // `retryFailedNotifications` requires either leadId or assignmentId, so retry each matched row directly.
    for (const assignment of failedAssignments) {
      const single = await retryFailedNotifications({
        assignmentId: assignment.id,
        forceFailEmail,
      });
      succeededCount += single.succeededCount;
      failedCount += single.failedCount;
      results.push(...single.results);
    }

    return NextResponse.json(
      {
        matchedCount: failedAssignments.length,
        attemptedCount: results.length,
        succeededCount,
        failedCount,
        results,
      },
      { status: 200 }
    );
  } catch (error) {
    console.error("POST /api/test/retry-all-notifications failed:", error);
    return NextResponse.json(
      { error: "Failed to retry notifications", code: "INTERNAL_ERROR" },
      { status: 500 }
    );
  }
}
