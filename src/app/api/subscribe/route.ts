import { NextRequest, NextResponse } from "next/server";
import {
  createSubscriptionOrder,
  ProviderNotFoundError,
} from "@/lib/payments";
import { subscribeRequestSchema } from "@/lib/validation";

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

  const parsed = subscribeRequestSchema.safeParse(rawBody);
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
    const result = await createSubscriptionOrder(parsed.data);

    return NextResponse.json(
      {
        payment: result.payment,
        provider: result.provider,
        message:
          "Pending payment created. Subscription activates only after verified payment webhook.",
      },
      { status: 201 }
    );
  } catch (error) {
    if (error instanceof ProviderNotFoundError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: 404 }
      );
    }

    console.error("POST /api/subscribe failed:", error);
    return NextResponse.json(
      { error: "Failed to create subscription order", code: "INTERNAL_ERROR" },
      { status: 500 }
    );
  }
}
