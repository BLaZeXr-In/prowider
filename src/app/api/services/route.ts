import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const services = await prisma.service.findMany({
      orderBy: { code: "asc" },
      include: {
        providerServices: {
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
          orderBy: {
            provider: {
              code: "asc",
            },
          },
        },
        allocationState: {
          select: {
            lastProviderCode: true,
            rotationCount: true,
            updatedAt: true,
          },
        },
      },
    });

    const items = services.map((service) => {
      const mandatoryProviders = service.providerServices
        .filter((ps) => ps.isMandatory)
        .map((ps) => ({
          ...ps.provider,
          remainingQuota: Math.max(
            0,
            ps.provider.monthlyQuota - ps.provider.leadsUsedInPeriod
          ),
        }));

      const rotatingProviders = service.providerServices
        .filter((ps) => !ps.isMandatory)
        .map((ps) => ({
          ...ps.provider,
          remainingQuota: Math.max(
            0,
            ps.provider.monthlyQuota - ps.provider.leadsUsedInPeriod
          ),
        }));

      return {
        id: service.id,
        code: service.code,
        name: service.name,
        description: service.description,
        requiredRemainingCount: service.requiredRemainingCount,
        mandatoryProviders,
        rotatingProviders,
        allocationState: service.allocationState ?? {
          lastProviderCode: null,
          rotationCount: 0,
          updatedAt: null,
        },
      };
    });

    return NextResponse.json({ items, total: items.length }, { status: 200 });
  } catch (error) {
    console.error("GET /api/services failed:", error);
    return NextResponse.json(
      {
        error: "Failed to load services",
        code: "INTERNAL_ERROR",
      },
      { status: 500 }
    );
  }
}
