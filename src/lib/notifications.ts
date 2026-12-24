import {
  NotificationStatus,
  type Lead,
  type LeadAssignment,
  type ServiceProvider,
} from "@prisma/client";
import { recordRealtimeEvent } from "@/lib/events";
import { prisma, type PrismaDbClient } from "@/lib/prisma";

export const FAIL_EMAIL_MARKER = "[FAIL_EMAIL]";

export interface NotificationResult {
  assignmentId: string;
  leadId: string;
  providerId: string;
  providerCode: string;
  providerEmail: string;
  status: NotificationStatus;
  attempts: number;
  error: string | null;
  lastAttemptAt: Date;
}

export interface SendNotificationOptions {
  forceFailEmail?: boolean;
  db?: PrismaDbClient;
}

/**
 * Determines whether the simulated email sender should fail deterministically.
 */
export function shouldSimulateNotificationFailure(
  leadDescription: string,
  forceFailEmail?: boolean
): boolean {
  if (forceFailEmail === true) {
    return true;
  }
  return leadDescription.includes(FAIL_EMAIL_MARKER);
}

/**
 * Simulates delivering a lead email notification to a single assigned provider.
 * Updates only the existing LeadAssignment row; never creates duplicate assignments.
 */
export async function sendProviderLeadNotification(
  assignment: Pick<LeadAssignment, "id" | "leadId" | "providerId">,
  lead: Pick<Lead, "id" | "customerName" | "mobileNumber" | "city" | "description">,
  provider: Pick<ServiceProvider, "id" | "code" | "name" | "email">,
  opts?: SendNotificationOptions
): Promise<NotificationResult> {
  const db = opts?.db ?? prisma;
  const attemptedAt = new Date();
  const shouldFail = shouldSimulateNotificationFailure(
    lead.description,
    opts?.forceFailEmail
  );

  const errorMessage = shouldFail
    ? opts?.forceFailEmail
      ? "Simulated SMTP failure (forceFailEmail=true)"
      : `Simulated SMTP failure (${FAIL_EMAIL_MARKER} marker detected in lead description)`
    : null;

  const targetStatus = shouldFail
    ? NotificationStatus.FAILED
    : NotificationStatus.SENT;

  const updated = await db.leadAssignment.update({
    where: { id: assignment.id },
    data: {
      notificationStatus: targetStatus,
      notificationError: errorMessage,
      notificationAttempts: { increment: 1 },
      lastAttemptAt: attemptedAt,
    },
    select: {
      id: true,
      leadId: true,
      providerId: true,
      notificationStatus: true,
      notificationError: true,
      notificationAttempts: true,
      lastAttemptAt: true,
    },
  });

  try {
    await recordRealtimeEvent(
      db,
      shouldFail ? "NOTIFICATION_FAILED" : "NOTIFICATION_SENT",
      {
        assignmentId: updated.id,
        leadId: lead.id,
        providerId: provider.id,
        providerCode: provider.code,
        providerEmail: provider.email,
        status: updated.notificationStatus,
        attempts: updated.notificationAttempts,
        error: updated.notificationError,
      }
    );
  } catch (eventError) {
    console.warn("Failed to record notification realtime event:", eventError);
  }

  return {
    assignmentId: updated.id,
    leadId: updated.leadId,
    providerId: updated.providerId,
    providerCode: provider.code,
    providerEmail: provider.email,
    status: updated.notificationStatus,
    attempts: updated.notificationAttempts,
    error: updated.notificationError,
    lastAttemptAt: updated.lastAttemptAt ?? attemptedAt,
  };
}
