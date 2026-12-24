import { NextResponse } from "next/server";
import {
  ADMIN_COOKIE_NAME,
  getClearedAdminSessionCookieOptions,
} from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function POST() {
  const response = NextResponse.json(
    {
      authenticated: false,
      method: null,
    },
    { status: 200 }
  );
  response.cookies.set(
    ADMIN_COOKIE_NAME,
    "",
    getClearedAdminSessionCookieOptions()
  );
  return response;
}
