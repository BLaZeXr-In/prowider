import { createHash, createHmac, timingSafeEqual } from "crypto";
import { getAdminTestToken, isProduction } from "@/lib/env";

export const ADMIN_COOKIE_NAME = "prowider_admin_session";
export const ADMIN_TOKEN_HEADER = "x-admin-token";
export const ADMIN_SESSION_TTL_SECONDS = 60 * 60 * 8; // 8 hours

const SESSION_KEY_PREFIX = "prowider-admin-session:v1:";

export interface AdminSessionPayload {
  role: "admin";
  iat: number;
  exp: number;
}

export interface AdminAuthResult {
  authorized: boolean;
  method: "header" | "cookie" | null;
}

function safeEqualStrings(a: string, b: string): boolean {
  const hashA = createHash("sha256").update(a, "utf8").digest();
  const hashB = createHash("sha256").update(b, "utf8").digest();
  return timingSafeEqual(hashA, hashB);
}

function signPayload(encodedPayload: string, secret: string): string {
  return createHmac("sha256", `${SESSION_KEY_PREFIX}${secret}`)
    .update(encodedPayload, "utf8")
    .digest("hex");
}

function parseCookieValue(
  cookieHeader: string | null | undefined,
  cookieName: string
): string | null {
  if (!cookieHeader) {
    return null;
  }
  const parts = cookieHeader.split(";");
  for (const part of parts) {
    const eqIdx = part.indexOf("=");
    if (eqIdx === -1) {
      continue;
    }
    const name = part.slice(0, eqIdx).trim();
    if (name === cookieName) {
      const value = part.slice(eqIdx + 1).trim();
      try {
        return decodeURIComponent(value);
      } catch {
        return value;
      }
    }
  }
  return null;
}

/**
 * Verifies the raw `x-admin-token` header value against ADMIN_TEST_TOKEN using constant-time comparison.
 */
export function verifyAdminTokenHeader(
  headerValue: string | null | undefined,
  secret: string = getAdminTestToken()
): boolean {
  if (!headerValue || typeof headerValue !== "string") {
    return false;
  }
  return safeEqualStrings(headerValue.trim(), secret);
}

/**
 * Creates an HMAC-SHA256 signed session cookie token for `/test-tools`.
 */
export function createAdminSessionToken(
  ttlSeconds: number = ADMIN_SESSION_TTL_SECONDS,
  secret: string = getAdminTestToken()
): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const payload: AdminSessionPayload = {
    role: "admin",
    iat: nowSec,
    exp: nowSec + ttlSeconds,
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload), "utf8").toString(
    "base64url"
  );
  const signature = signPayload(encodedPayload, secret);
  return `${encodedPayload}.${signature}`;
}

/**
 * Verifies an HMAC-signed session cookie token and returns its payload if valid and unexpired.
 */
export function verifyAdminSessionToken(
  token: string | null | undefined,
  secret: string = getAdminTestToken()
): AdminSessionPayload | null {
  if (!token || typeof token !== "string") {
    return null;
  }
  const dotIdx = token.indexOf(".");
  if (dotIdx <= 0 || dotIdx === token.length - 1) {
    return null;
  }
  const encodedPayload = token.slice(0, dotIdx);
  const providedSig = token.slice(dotIdx + 1);
  if (!/^[0-9a-f]{64}$/i.test(providedSig)) {
    return null;
  }

  const expectedSig = signPayload(encodedPayload, secret);
  const expectedBuf = Buffer.from(expectedSig, "hex");
  const providedBuf = Buffer.from(providedSig, "hex");
  if (
    expectedBuf.length !== providedBuf.length ||
    !timingSafeEqual(expectedBuf, providedBuf)
  ) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(encodedPayload, "base64url").toString("utf8")
    ) as Partial<AdminSessionPayload>;
    const nowSec = Math.floor(Date.now() / 1000);
    if (
      parsed.role !== "admin" ||
      typeof parsed.iat !== "number" ||
      typeof parsed.exp !== "number" ||
      parsed.exp <= nowSec
    ) {
      return null;
    }
    return {
      role: "admin",
      iat: parsed.iat,
      exp: parsed.exp,
    };
  } catch {
    return null;
  }
}

export function isAuthorizedFromCookieHeader(
  cookieHeader: string | null | undefined,
  secret: string = getAdminTestToken()
): boolean {
  const token = parseCookieValue(cookieHeader, ADMIN_COOKIE_NAME);
  return verifyAdminSessionToken(token, secret) !== null;
}

/**
 * Checks whether an incoming Request is authorized via `x-admin-token` header
 * or the HMAC-signed `prowider_admin_session` HTTP-only cookie.
 */
export function verifyAdminRequest(
  request: Request,
  secret: string = getAdminTestToken()
): AdminAuthResult {
  const tokenHeader = request.headers.get(ADMIN_TOKEN_HEADER);
  if (verifyAdminTokenHeader(tokenHeader, secret)) {
    return { authorized: true, method: "header" };
  }

  const cookieHeader = request.headers.get("cookie");
  if (isAuthorizedFromCookieHeader(cookieHeader, secret)) {
    return { authorized: true, method: "cookie" };
  }

  return { authorized: false, method: null };
}

export function getAdminSessionCookieOptions(
  maxAgeSeconds: number = ADMIN_SESSION_TTL_SECONDS
) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    path: "/",
    secure: isProduction(),
    maxAge: maxAgeSeconds,
  };
}

export function getClearedAdminSessionCookieOptions() {
  return getAdminSessionCookieOptions(0);
}
