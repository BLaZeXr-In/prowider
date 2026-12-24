import { NextRequest, NextResponse } from "next/server";
import { verifyAdminRequest } from "@/lib/auth";
import { recordRealtimeEvent } from "@/lib/events";
import { prisma } from "@/lib/prisma";
import { providerPatchSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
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

  const { id } = await context.params;
  if (!id || id.trim().length === 0) {
    return NextResponse.json(
      { error: "Provider ID is required", code: "VALIDATION_ERROR" },
      { status: 400 }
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

  const parsed = providerPatchSchema.safeParse(rawBody);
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

  try {
    const existing = await prisma.serviceProvider.findUnique({
      where: { id },
      select: { id: true, code: true },
    });

    if (!existing) {
      return NextResponse.json(
        { error: `Provider not found: ${id}`, code: "PROVIDER_NOT_FOUND" },
        { status: 404 }
      );
    }

    const updated = await prisma.$transaction(async (tx) => {
      const provider = await tx.serviceProvider.update({
        where: { id },
        data: parsed.data,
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
            orderBy: { service: { code: "asc" } },
          },
        },
      });

      await recordRealtimeEvent(tx, "PROVIDER_UPDATED", {
        providerId: provider.id,
        providerCode: provider.code,
        isActive: provider.isActive,
        subscriptionStatus: provider.subscriptionStatus,
        monthlyQuota: provider.monthlyQuota,
        leadsUsedInPeriod: provider.leadsUsedInPeriod,
        updatedFields: Object.keys(parsed.data),
      });

      return provider;
    }, { maxWait: 10_000, timeout: 15_000 });

    return NextResponse.json(
      {
        provider: {
          id: updated.id,
          code: updated.code,
          name: updated.name,
          email: updated.email,
          isActive: updated.isActive,
          subscriptionStatus: updated.subscriptionStatus,
          monthlyQuota: updated.monthlyQuota,
          leadsUsedInPeriod: updated.leadsUsedInPeriod,
          remainingQuota: Math.max(
            0,
            updated.monthlyQuota - updated.leadsUsedInPeriod
          ),
          quotaPeriodStart: updated.quotaPeriodStart,
          updatedAt: updated.updatedAt,
          services: updated.providerServices.map((ps) => ({
            id: ps.service.id,
            code: ps.service.code,
            name: ps.service.name,
            isMandatory: ps.isMandatory,
          })),
        },
      },
      { status: 200 }
    );
  } catch (error) {
    console.error(`PATCH /api/providers/${id} failed:`, error);
    return NextResponse.json(
      { error: "Failed to update provider", code: "INTERNAL_ERROR" },
      { status: 500 }
    );
  }
}
