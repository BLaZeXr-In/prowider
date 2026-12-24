import { NextRequest, NextResponse } from "next/server";
import { NotificationStatus, Prisma } from "@prisma/client";
import { ZodError } from "zod";
import {
  AllocationConflictError,
  createAndDistributeLead,
  DuplicateLeadError,
  ServiceNotFoundError,
} from "@/lib/distribution";
import { prisma } from "@/lib/prisma";
import {
  createLeadSchema,
  leadFilterQuerySchema,
  normalizeMobileNumber,
} from "@/lib/validation";

export const dynamic = "force-dynamic";

function formatZodIssues(error: ZodError) {
  return error.issues.map((issue) => ({
    path: issue.path.join("."),
    message: issue.message,
  }));
}

export async function POST(req: NextRequest) {
  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return NextResponse.json(
      {
        error: "Invalid JSON request body",
        code: "INVALID_JSON",
      },
      { status: 400 }
    );
  }

  const parsed = createLeadSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "Validation failed",
        code: "VALIDATION_ERROR",
        details: formatZodIssues(parsed.error),
      },
      { status: 400 }
    );
  }

  try {
    const result = await createAndDistributeLead(parsed.data);

    const notificationSummary = {
      total: result.notifications.length,
      sent: result.notifications.filter(
        (n) => n.status === NotificationStatus.SENT
      ).length,
      failed: result.notifications.filter(
        (n) => n.status === NotificationStatus.FAILED
      ).length,
      pending: result.notifications.filter(
        (n) => n.status === NotificationStatus.PENDING
      ).length,
    };

    return NextResponse.json(
      {
        lead: result.lead,
        allocated: result.allocated,
        allocationStatus: result.lead.allocationStatus,
        allocationReason: result.allocationReason,
        lastProviderCode: result.lastProviderCode,
        assignments: result.assignments.map((a) => ({
          id: a.id,
          leadId: a.leadId,
          providerId: a.providerId,
          assignmentRole: a.assignmentRole,
          notificationStatus: a.notificationStatus,
          notificationError: a.notificationError,
          notificationAttempts: a.notificationAttempts,
          lastAttemptAt: a.lastAttemptAt,
          createdAt: a.createdAt,
          provider: {
            id: a.provider.id,
            code: a.provider.code,
            name: a.provider.name,
            email: a.provider.email,
            isActive: a.provider.isActive,
            subscriptionStatus: a.provider.subscriptionStatus,
            monthlyQuota: a.provider.monthlyQuota,
            leadsUsedInPeriod: a.provider.leadsUsedInPeriod,
          },
        })),
        notificationSummary,
        notifications: result.notifications,
      },
      { status: 201 }
    );
  } catch (error) {
    if (error instanceof DuplicateLeadError) {
      return NextResponse.json(
        {
          error: error.message,
          code: error.code,
          details: {
            mobileNumber: error.mobileNumber,
            serviceId: error.serviceId,
            serviceCode: error.serviceCode,
          },
        },
        { status: 409 }
      );
    }

    if (error instanceof ServiceNotFoundError) {
      return NextResponse.json(
        {
          error: error.message,
          code: error.code,
        },
        { status: 404 }
      );
    }

    if (error instanceof AllocationConflictError) {
      return NextResponse.json(
        {
          error: error.message,
          code: error.code,
        },
        { status: 409 }
      );
    }

    if (error instanceof ZodError) {
      return NextResponse.json(
        {
          error: "Validation failed",
          code: "VALIDATION_ERROR",
          details: formatZodIssues(error),
        },
        { status: 400 }
      );
    }

    console.error("POST /api/leads failed:", error);
    return NextResponse.json(
      {
        error: "Failed to create and distribute lead",
        code: "INTERNAL_ERROR",
      },
      { status: 500 }
    );
  }
}

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const queryInput = {
    page: sp.get("page") ?? undefined,
    pageSize: sp.get("pageSize") ?? undefined,
    serviceCode: sp.get("serviceCode") ?? undefined,
    serviceId: sp.get("serviceId") ?? undefined,
    allocationStatus:
      sp.get("allocationStatus") ?? sp.get("status") ?? undefined,
    notificationStatus: sp.get("notificationStatus") ?? undefined,
    mobileNumber: sp.get("mobileNumber") ?? undefined,
    search: sp.get("search") ?? undefined,
  };

  const parsed = leadFilterQuerySchema.safeParse(queryInput);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "Invalid query parameters",
        code: "VALIDATION_ERROR",
        details: formatZodIssues(parsed.error),
      },
      { status: 400 }
    );
  }

  const {
    page,
    pageSize,
    serviceCode,
    serviceId,
    allocationStatus,
    notificationStatus,
    mobileNumber,
    search,
  } = parsed.data;

  const where: Prisma.LeadWhereInput = {};

  if (serviceId) {
    where.serviceId = serviceId;
  } else if (serviceCode) {
    where.service = { code: serviceCode };
  }

  if (allocationStatus) {
    where.allocationStatus = allocationStatus;
  }

  if (mobileNumber) {
    where.mobileNumber = { contains: normalizeMobileNumber(mobileNumber) };
  }

  if (notificationStatus) {
    where.assignments = {
      some: { notificationStatus },
    };
  }

  if (search) {
    const normalizedDigits = normalizeMobileNumber(search);
    const orFilters: Prisma.LeadWhereInput[] = [
      { customerName: { contains: search, mode: "insensitive" } },
      { mobileNumber: { contains: search, mode: "insensitive" } },
      { city: { contains: search, mode: "insensitive" } },
      { description: { contains: search, mode: "insensitive" } },
    ];
    if (normalizedDigits.length >= 4 && normalizedDigits !== search) {
      orFilters.push({ mobileNumber: { contains: normalizedDigits } });
    }
    where.OR = orFilters;
  }

  try {
    const [total, leads] = await Promise.all([
      prisma.lead.count({ where }),
      prisma.lead.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          service: {
            select: {
              id: true,
              code: true,
              name: true,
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
                },
              },
            },
          },
        },
      }),
    ]);

    const items = leads.map((lead) => ({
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
        providerCode: a.provider.code,
        providerName: a.provider.name,
        providerEmail: a.provider.email,
        assignmentRole: a.assignmentRole,
        notificationStatus: a.notificationStatus,
        notificationError: a.notificationError,
        notificationAttempts: a.notificationAttempts,
        lastAttemptAt: a.lastAttemptAt,
        createdAt: a.createdAt,
      })),
    }));

    return NextResponse.json(
      {
        items,
        total,
        page,
        pageSize,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
      },
      { status: 200 }
    );
  } catch (error) {
    console.error("GET /api/leads failed:", error);
    return NextResponse.json(
      {
        error: "Failed to fetch leads",
        code: "INTERNAL_ERROR",
      },
      { status: 500 }
    );
  }
}
