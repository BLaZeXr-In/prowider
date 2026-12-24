import { createHmac, timingSafeEqual } from "crypto";
import { getWebhookSecret } from "@/lib/env";

export const WEBHOOK_SIGNATURE_HEADER = "x-webhook-signature";

const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/i;

/**
 * Computes a lowercase hex HMAC-SHA256 signature for a raw webhook payload body.
 */
export function generateWebhookSignature(
  rawBody: string | Buffer,
  secret: string = getWebhookSecret()
): string {
  return createHmac("sha256", secret).update(rawBody).digest("hex");
}

/**
 * Verifies an `x-webhook-signature` header in constant time using HMAC-SHA256.
 * Accepts either raw 64-char hex or a `sha256=<hex>` prefixed value.
 */
export function verifyWebhookSignature(
  rawBody: string | Buffer,
  signatureHeader: string | null | undefined,
  secret: string = getWebhookSecret()
): boolean {
  if (!signatureHeader || typeof signatureHeader !== "string") {
    return false;
  }

  let normalized = signatureHeader.trim();
  if (normalized.toLowerCase().startsWith("sha256=")) {
    normalized = normalized.slice(7).trim();
  }

  if (!SHA256_HEX_REGEX.test(normalized)) {
    return false;
  }

  const expectedHex = generateWebhookSignature(rawBody, secret);
  const expectedBuf = Buffer.from(expectedHex, "hex");
  const providedBuf = Buffer.from(normalized, "hex");

  if (expectedBuf.length !== providedBuf.length) {
    return false;
  }

  return timingSafeEqual(expectedBuf, providedBuf);
}
