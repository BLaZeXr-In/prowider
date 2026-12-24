import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await prisma.$queryRaw`SELECT 1`;

    const [services, providers, leads] = await Promise.all([
      prisma.service.count(),
      prisma.serviceProvider.count(),
      prisma.lead.count(),
    ]);

    return NextResponse.json(
      {
        status: "ok",
        db: "connected",
        timestamp: new Date().toISOString(),
        counts: {
          services,
          providers,
          leads,
        },
      },
      { status: 200 }
    );
  } catch (error) {
    console.error("Health check failed:", error);
    return NextResponse.json(
      {
        status: "error",
        db: "disconnected",
        error: "Database connectivity check failed",
        code: "DB_UNAVAILABLE",
      },
      { status: 503 }
    );
  }
}
