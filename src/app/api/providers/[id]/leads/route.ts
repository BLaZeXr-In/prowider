import { NextRequest, NextResponse } from "next/server";
import { NotificationStatus, Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { normalizeMobileNumber } from "@/lib/validation";

export const dynamic = "force-dynamic";

const providerLeadsQuerySchema = z.object({
  search: z.string().trim().min(1).max(120).optional(),
  serviceId: z.string().trim().min(1).optional(),
  serviceCode: z.string().trim().min(1).optional(),
  notificationStatus: z.nativeEnum(NotificationStatus).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(5),
});

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  if (!id || id.trim().length === 0) {
    return NextResponse.json(
      { error: "Provider ID is required", code: "VALIDATION_ERROR" },
      { status: 400 }
    );
  }

  const sp = req.nextUrl.searchParams;
  const parsed = providerLeadsQuerySchema.safeParse({
    search: sp.get("search") ?? undefined,
    serviceId: sp.get("serviceId") ?? undefined,
    serviceCode: sp.get("serviceCode") ?? undefined,
    notificationStatus: sp.get("notificationStatus") ?? undefined,
    page: sp.get("page") ?? undefined,
    pageSize: sp.get("pageSize") ?? undefined,
  });

  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "Invalid query parameters",
        code: "VALIDATION_ERROR",
        details: parsed.error.issues.map((i) => ({
          path: i.path.join("."),
          message: i.message,
        })),
      },
      { status: 400 }
    );
  }

  const { search, serviceId, serviceCode, notificationStatus, page, pageSize } =
    parsed.data;

  try {
    const provider = await prisma.serviceProvider.findUnique({
      where: { id },
      include: {
        providerServices: {
          include: {
            service: {
              select: { id: true, code: true, name: true },
            },
          },
          orderBy: { service: { code: "asc" } },
        },
      },
    });

    if (!provider) {
      return NextResponse.json(
        { error: `Provider not found: ${id}`, code: "PROVIDER_NOT_FOUND" },
        { status: 404 }
      );
    }

    const leadWhere: Prisma.LeadWhereInput = {};
    if (serviceId) {
      leadWhere.serviceId = serviceId;
    } else if (serviceCode) {
      leadWhere.service = { code: serviceCode };
    }

    if (search) {
      const digits = normalizeMobileNumber(search);
      const orFilters: Prisma.LeadWhereInput[] = [
        { customerName: { contains: search, mode: "insensitive" } },
        { mobileNumber: { contains: search, mode: "insensitive" } },
        { city: { contains: search, mode: "insensitive" } },
        { description: { contains: search, mode: "insensitive" } },
      ];
      if (digits.length >= 4 && digits !== search) {
        orFilters.push({ mobileNumber: { contains: digits } });
      }
      leadWhere.OR = orFilters;
    }

    const where: Prisma.LeadAssignmentWhereInput = {
      providerId: provider.id,
      ...(notificationStatus ? { notificationStatus } : {}),
      ...(Object.keys(leadWhere).length > 0 ? { lead: leadWhere } : {}),
    };

    const [total, assignments] = await Promise.all([
      prisma.leadAssignment.count({ where }),
      prisma.leadAssignment.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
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
        },
      }),
    ]);

    const items = assignments.map((a) => ({
      assignmentId: a.id,
      leadId: a.leadId,
      customerName: a.lead.customerName,
      mobileNumber: a.lead.mobileNumber,
      city: a.lead.city,
      serviceId: a.lead.service.id,
      serviceCode: a.lead.service.code,
      serviceName: a.lead.service.name,
      description: a.lead.description,
      dateReceived: a.createdAt,
      assignmentRole: a.assignmentRole,
      allocationStatus: a.lead.allocationStatus,
      notificationStatus: a.notificationStatus,
      notificationError: a.notificationError,
      notificationAttempts: a.notificationAttempts,
      lastAttemptAt: a.lastAttemptAt,
    }));

    return NextResponse.json(
      {
        provider: {
          id: provider.id,
          code: provider.code,
          name: provider.name,
          email: provider.email,
          isActive: provider.isActive,
          subscriptionStatus: provider.subscriptionStatus,
          monthlyQuota: provider.monthlyQuota,
          leadsUsedInPeriod: provider.leadsUsedInPeriod,
          remainingQuota: Math.max(
            0,
            provider.monthlyQuota - provider.leadsUsedInPeriod
          ),
          quotaPeriodStart: provider.quotaPeriodStart,
          services: provider.providerServices.map((ps) => ({
            id: ps.service.id,
            code: ps.service.code,
            name: ps.service.name,
            isMandatory: ps.isMandatory,
          })),
        },
        items,
        total,
        page,
        pageSize,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
      },
      { status: 200 }
    );
  } catch (error) {
    console.error(`GET /api/providers/${id}/leads failed:`, error);
    return NextResponse.json(
      { error: "Failed to load provider leads", code: "INTERNAL_ERROR" },
      { status: 500 }
    );
  }
}
