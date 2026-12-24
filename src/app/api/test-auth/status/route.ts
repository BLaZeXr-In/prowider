import { NextRequest, NextResponse } from "next/server";
import { verifyAdminRequest } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const auth = verifyAdminRequest(req);
    return NextResponse.json(
      {
        authenticated: auth.authorized,
        method: auth.method,
      },
      { status: 200 }
    );
  } catch (error) {
    console.error("GET /api/test-auth/status failed:", error);
    return NextResponse.json(
      {
        authenticated: false,
        method: null,
        error: "Server authentication is not configured",
        code: "AUTH_CONFIG_ERROR",
      },
      { status: 500 }
    );
  }
}
