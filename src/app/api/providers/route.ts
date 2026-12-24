import { NextRequest, NextResponse } from "next/server";
import { NotificationStatus, Prisma, SubscriptionStatus } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { normalizeMobileNumber } from "@/lib/validation";

export const dynamic = "force-dynamic";

const providersQuerySchema = z.object({
  includeLeads: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => v !== "false"),
  serviceCode: z.string().trim().min(1).optional(),
  serviceId: z.string().trim().min(1).optional(),
  isActive: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === "true")),
  subscriptionStatus: z.nativeEnum(SubscriptionStatus).optional(),
  search: z.string().trim().min(1).max(120).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(5),
});

function buildAssignmentWhere(
  providerId: string,
  filters: {
    search?: string;
    serviceId?: string;
    serviceCode?: string;
  }
): Prisma.LeadAssignmentWhereInput {
  const leadWhere: Prisma.LeadWhereInput = {};

  if (filters.serviceId) {
    leadWhere.serviceId = filters.serviceId;
  } else if (filters.serviceCode) {
    leadWhere.service = { code: filters.serviceCode };
  }

  if (filters.search) {
    const search = filters.search;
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

  return {
    providerId,
    ...(Object.keys(leadWhere).length > 0 ? { lead: leadWhere } : {}),
  };
}

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const parsed = providersQuerySchema.safeParse({
    includeLeads: sp.get("includeLeads") ?? undefined,
    serviceCode: sp.get("serviceCode") ?? undefined,
    serviceId: sp.get("serviceId") ?? undefined,
    isActive: sp.get("isActive") ?? undefined,
    subscriptionStatus: sp.get("subscriptionStatus") ?? undefined,
    search: sp.get("search") ?? undefined,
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

  const {
    includeLeads,
    serviceCode,
    serviceId,
    isActive,
    subscriptionStatus,
    search,
    page,
    pageSize,
  } = parsed.data;

  const providerWhere: Prisma.ServiceProviderWhereInput = {};
  if (isActive !== undefined) {
    providerWhere.isActive = isActive;
  }
  if (subscriptionStatus) {
    providerWhere.subscriptionStatus = subscriptionStatus;
  }
  if (serviceId) {
    providerWhere.providerServices = { some: { serviceId } };
  } else if (serviceCode) {
    providerWhere.providerServices = { some: { service: { code: serviceCode } } };
  }

  try {
    const providers = await prisma.serviceProvider.findMany({
      where: providerWhere,
      orderBy: { code: "asc" },
      include: {
        providerServices: {
          include: {
            service: {
              select: {
                id: true,
                code: true,
                name: true,
              },
            },
          },
          orderBy: {
            service: { code: "asc" },
          },
        },
      },
    });

    const providerIds = providers.map((p) => p.id);

    const [totalCounts, failedCounts] = await Promise.all([
      providerIds.length > 0
        ? prisma.leadAssignment.groupBy({
            by: ["providerId"],
            where: { providerId: { in: providerIds } },
            _count: { _all: true },
          })
        : Promise.resolve([]),
      providerIds.length > 0
        ? prisma.leadAssignment.groupBy({
            by: ["providerId"],
            where: {
              providerId: { in: providerIds },
              notificationStatus: NotificationStatus.FAILED,
            },
            _count: { _all: true },
          })
        : Promise.resolve([]),
    ]);

    const totalByProvider = new Map(
      totalCounts.map((row) => [row.providerId, row._count._all])
    );
    const failedByProvider = new Map(
      failedCounts.map((row) => [row.providerId, row._count._all])
    );

    const leadsByProvider = new Map<
      string,
      {
        items: Array<{
          assignmentId: string;
          leadId: string;
          customerName: string;
          mobileNumber: string;
          city: string;
          serviceId: string;
          serviceCode: string;
          serviceName: string;
          description: string;
          dateReceived: Date;
          assignmentRole: string;
          allocationStatus: string;
          notificationStatus: string;
          notificationError: string | null;
          notificationAttempts: number;
          lastAttemptAt: Date | null;
        }>;
        total: number;
        page: number;
        pageSize: number;
        totalPages: number;
      }
    >();

    if (includeLeads && providers.length > 0) {
      const leadQueries = providers.map(async (provider) => {
        const assignmentWhere = buildAssignmentWhere(provider.id, {
          search,
          serviceId,
          serviceCode,
        });

        const [total, assignments] = await Promise.all([
          prisma.leadAssignment.count({ where: assignmentWhere }),
          prisma.leadAssignment.findMany({
            where: assignmentWhere,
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

        leadsByProvider.set(provider.id, {
          items: assignments.map((a) => ({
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
          })),
          total,
          page,
          pageSize,
          totalPages: Math.max(1, Math.ceil(total / pageSize)),
        });
      });

      await Promise.all(leadQueries);
    }

    const items = providers.map((provider) => {
      const base = {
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
        createdAt: provider.createdAt,
        updatedAt: provider.updatedAt,
        services: provider.providerServices.map((ps) => ({
          id: ps.service.id,
          code: ps.service.code,
          name: ps.service.name,
          isMandatory: ps.isMandatory,
        })),
        totalLeadsReceived: totalByProvider.get(provider.id) ?? 0,
        failedNotificationCount: failedByProvider.get(provider.id) ?? 0,
      };

      if (includeLeads) {
        return {
          ...base,
          leads: leadsByProvider.get(provider.id) ?? {
            items: [],
            total: 0,
            page,
            pageSize,
            totalPages: 1,
          },
        };
      }

      return base;
    });

    return NextResponse.json(
      {
        items,
        total: items.length,
        meta: {
          includeLeads,
          page,
          pageSize,
        },
      },
      { status: 200 }
    );
  } catch (error) {
    console.error("GET /api/providers failed:", error);
    return NextResponse.json(
      { error: "Failed to load providers", code: "INTERNAL_ERROR" },
      { status: 500 }
    );
  }
}
