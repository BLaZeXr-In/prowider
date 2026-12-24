import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;

  if (!id || id.trim().length === 0) {
    return NextResponse.json(
      { error: "Lead ID is required", code: "VALIDATION_ERROR" },
      { status: 400 }
    );
  }

  try {
    const lead = await prisma.lead.findUnique({
      where: { id },
      include: {
        service: {
          select: {
            id: true,
            code: true,
            name: true,
            description: true,
            requiredRemainingCount: true,
          },
        },
        assignments: {
          orderBy: [{ assignmentRole: "asc" }, { provider: { code: "asc" } }],
          include: {
            provider: {
              select: {
                id: true,
                code: true,
                name: true,
                email: true,
                isActive: true,
                subscriptionStatus: true,
                monthlyQuota: true,
                leadsUsedInPeriod: true,
              },
            },
          },
        },
      },
    });

    if (!lead) {
      return NextResponse.json(
        { error: `Lead not found: ${id}`, code: "LEAD_NOT_FOUND" },
        { status: 404 }
      );
    }

    return NextResponse.json(
      {
        id: lead.id,
        customerName: lead.customerName,
        mobileNumber: lead.mobileNumber,
        city: lead.city,
        description: lead.description,
        serviceId: lead.serviceId,
        service: lead.service,
        allocationStatus: lead.allocationStatus,
        allocationReason: lead.allocationReason,
        createdAt: lead.createdAt,
        updatedAt: lead.updatedAt,
        assignments: lead.assignments.map((a) => ({
          id: a.id,
          leadId: a.leadId,
          providerId: a.providerId,
          assignmentRole: a.assignmentRole,
          notificationStatus: a.notificationStatus,
          notificationError: a.notificationError,
          notificationAttempts: a.notificationAttempts,
          lastAttemptAt: a.lastAttemptAt,
          createdAt: a.createdAt,
          updatedAt: a.updatedAt,
          provider: {
            ...a.provider,
            remainingQuota: Math.max(
              0,
              a.provider.monthlyQuota - a.provider.leadsUsedInPeriod
            ),
          },
        })),
      },
      { status: 200 }
    );
  } catch (error) {
    console.error(`GET /api/leads/${id} failed:`, error);
    return NextResponse.json(
      { error: "Failed to fetch lead", code: "INTERNAL_ERROR" },
      { status: 500 }
    );
  }
}
