import { NextRequest, NextResponse } from "next/server";
import {
  ADMIN_COOKIE_NAME,
  createAdminSessionToken,
  getAdminSessionCookieOptions,
  verifyAdminTokenHeader,
} from "@/lib/auth";
import { adminLoginSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON request body", code: "INVALID_JSON" },
      { status: 400 }
    );
  }

  const parsed = adminLoginSchema.safeParse(rawBody);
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

  let valid = false;
  try {
    valid = verifyAdminTokenHeader(parsed.data.token);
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

  if (!valid) {
    return NextResponse.json(
      {
        error: "Invalid admin token",
        code: "INVALID_TOKEN",
      },
      { status: 401 }
    );
  }

  const sessionToken = createAdminSessionToken();
  const response = NextResponse.json(
    {
      authenticated: true,
      method: "cookie",
    },
    { status: 200 }
  );
  response.cookies.set(
    ADMIN_COOKIE_NAME,
    sessionToken,
    getAdminSessionCookieOptions()
  );

  return response;
}
