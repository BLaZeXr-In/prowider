import { NextRequest, NextResponse } from "next/server";
import { AllocationStatus, NotificationStatus } from "@prisma/client";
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

  try {
    const [pendingLeads, failedNotifications] = await Promise.all([
      prisma.lead.findMany({
        where: { allocationStatus: AllocationStatus.PENDING_ALLOCATION },
        orderBy: { createdAt: "desc" },
        include: {
          service: {
            select: {
              id: true,
              code: true,
              name: true,
              requiredRemainingCount: true,
            },
          },
        },
      }),
      prisma.leadAssignment.findMany({
        where: { notificationStatus: NotificationStatus.FAILED },
        orderBy: { updatedAt: "desc" },
        include: {
          lead: {
            include: {
              service: {
                select: {
                  id: true,
                  code: true,
                  name: true,
                },
              },
            },
          },
          provider: {
            select: {
              id: true,
              code: true,
              name: true,
              email: true,
            },
          },
        },
      }),
    ]);

    return NextResponse.json(
      {
        pendingLeads: pendingLeads.map((lead) => ({
          id: lead.id,
          customerName: lead.customerName,
          mobileNumber: lead.mobileNumber,
          city: lead.city,
          description: lead.description,
          service: lead.service,
          allocationStatus: lead.allocationStatus,
          allocationReason: lead.allocationReason,
          createdAt: lead.createdAt,
          updatedAt: lead.updatedAt,
        })),
        failedNotifications: failedNotifications.map((a) => ({
          assignmentId: a.id,
          leadId: a.leadId,
          assignmentRole: a.assignmentRole,
          notificationStatus: a.notificationStatus,
          notificationError: a.notificationError,
          notificationAttempts: a.notificationAttempts,
          lastAttemptAt: a.lastAttemptAt,
          lead: {
            id: a.lead.id,
            customerName: a.lead.customerName,
            mobileNumber: a.lead.mobileNumber,
            city: a.lead.city,
            description: a.lead.description,
            serviceCode: a.lead.service.code,
            serviceName: a.lead.service.name,
            createdAt: a.lead.createdAt,
          },
          provider: a.provider,
        })),
        counts: {
          pendingLeads: pendingLeads.length,
          failedNotifications: failedNotifications.length,
        },
      },
      { status: 200 }
    );
  } catch (error) {
    console.error("GET /api/test/pending failed:", error);
    return NextResponse.json(
      { error: "Failed to load pending items", code: "INTERNAL_ERROR" },
      { status: 500 }
    );
  }
}
