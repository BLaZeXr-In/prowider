import { NextRequest, NextResponse } from "next/server";
import { verifyAdminRequest } from "@/lib/auth";
import {
  AllocationConflictError,
  LeadNotFoundError,
  retryLeadAllocation,
} from "@/lib/distribution";
import { retryAllocationSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function POST(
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
  let body: Record<string, unknown> = {};
  const text = await req.text();
  if (text.trim().length > 0) {
    try {
      const parsedJson = JSON.parse(text);
      if (parsedJson && typeof parsedJson === "object" && !Array.isArray(parsedJson)) {
        body = parsedJson as Record<string, unknown>;
      } else {
        return NextResponse.json(
          { error: "Request body must be a JSON object", code: "VALIDATION_ERROR" },
          { status: 400 }
        );
      }
    } catch {
      return NextResponse.json(
        { error: "Invalid JSON request body", code: "INVALID_JSON" },
        { status: 400 }
      );
    }
  }

  const parsed = retryAllocationSchema.safeParse({
    leadId: id,
    forceFailEmail: body.forceFailEmail,
  });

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
    const result = await retryLeadAllocation(parsed.data.leadId, {
      forceFailEmail: parsed.data.forceFailEmail,
    });

    return NextResponse.json(
      {
        retried: result.retried,
        allocated: result.allocated,
        allocationStatus: result.lead.allocationStatus,
        allocationReason: result.allocationReason,
        lastProviderCode: result.lastProviderCode,
        lead: result.lead,
        assignments: result.assignments,
        notifications: result.notifications,
      },
      { status: 200 }
    );
  } catch (error) {
    if (error instanceof LeadNotFoundError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: 404 }
      );
    }
    if (error instanceof AllocationConflictError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: 409 }
      );
    }
    console.error(`POST /api/leads/${id}/retry-allocation failed:`, error);
    return NextResponse.json(
      { error: "Failed to retry lead allocation", code: "INTERNAL_ERROR" },
      { status: 500 }
    );
  }
}
