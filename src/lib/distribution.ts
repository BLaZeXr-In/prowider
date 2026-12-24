import { randomUUID } from "crypto";
import {
  AllocationStatus,
  AssignmentRole,
  NotificationStatus,
  Prisma,
  type Lead,
  type Service,
  type SubscriptionStatus,
} from "@prisma/client";
import { recordRealtimeEvent } from "@/lib/events";
import {
  sendProviderLeadNotification,
  type NotificationResult,
} from "@/lib/notifications";
import { prisma, type PrismaDbClient } from "@/lib/prisma";
import { normalizeMobileNumber } from "@/lib/validation";

export class DuplicateLeadError extends Error {
  readonly code = "DUPLICATE_LEAD" as const;
  readonly statusCode = 409 as const;
  readonly mobileNumber: string;
  readonly serviceId: string;
  readonly serviceCode: string;

  constructor(params: {
    mobileNumber: string;
    serviceId: string;
    serviceCode: string;
  }) {
    super(
      `A lead already exists for mobile number ${params.mobileNumber} and service ${params.serviceCode}`
    );
    this.name = "DuplicateLeadError";
    this.mobileNumber = params.mobileNumber;
    this.serviceId = params.serviceId;
    this.serviceCode = params.serviceCode;
  }
}

export class ServiceNotFoundError extends Error {
  readonly code = "SERVICE_NOT_FOUND" as const;
  readonly statusCode = 404 as const;

  constructor(identifier: string) {
    super(`Service not found: ${identifier}`);
    this.name = "ServiceNotFoundError";
  }
}

export class LeadNotFoundError extends Error {
  readonly code = "LEAD_NOT_FOUND" as const;
  readonly statusCode = 404 as const;

  constructor(leadId: string) {
    super(`Lead not found: ${leadId}`);
    this.name = "LeadNotFoundError";
  }
}

export class AllocationConflictError extends Error {
  readonly code = "ALLOCATION_CONFLICT" as const;
  readonly statusCode = 409 as const;

  constructor(message: string) {
    super(message);
    this.name = "AllocationConflictError";
  }
}

interface ProviderServiceMapping {
  providerId: string;
  isMandatory: boolean;
}

interface ServiceWithMappings extends Service {
  providerServices: ProviderServiceMapping[];
}

interface LockedProviderRow {
  id: string;
  code: string;
  name: string;
  email: string;
  isActive: boolean;
  monthlyQuota: number;
  leadsUsedInPeriod: number;
  subscriptionStatus: SubscriptionStatus;
}

interface LockedProviderWithStateRow extends LockedProviderRow {
  stateId: string | null;
  stateLastProviderCode: string | null;
}

export interface AssignmentWithProvider {
  id: string;
  leadId: string;
  providerId: string;
  assignmentRole: AssignmentRole;
  notificationStatus: NotificationStatus;
  notificationError: string | null;
  notificationAttempts: number;
  lastAttemptAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  provider: {
    id: string;
    code: string;
    name: string;
    email: string;
    isActive: boolean;
    monthlyQuota: number;
    leadsUsedInPeriod: number;
    subscriptionStatus: SubscriptionStatus;
  };
}

export interface CreateAndDistributeLeadInput {
  customerName: string;
  mobileNumber: string;
  city: string;
  serviceId?: string;
  serviceCode?: string;
  description: string;
  forceFailEmail?: boolean;
}

export interface LeadDistributionResult {
  lead: Lead & {
    service: Pick<Service, "id" | "code" | "name" | "requiredRemainingCount">;
  };
  allocated: boolean;
  allocationReason: string | null;
  assignments: AssignmentWithProvider[];
  notifications: NotificationResult[];
  lastProviderCode: string | null;
}

export interface RetryLeadAllocationResult {
  retried: boolean;
  allocated: boolean;
  allocationReason: string | null;
  lead: Lead & {
    service: Pick<Service, "id" | "code" | "name" | "requiredRemainingCount">;
  };
  assignments: AssignmentWithProvider[];
  notifications: NotificationResult[];
  lastProviderCode: string | null;
}

export interface RetryFailedNotificationsOptions {
  leadId?: string;
  assignmentId?: string;
  forceFailEmail?: boolean;
}

export interface RetryFailedNotificationsResult {
  matchedCount: number;
  attemptedCount: number;
  succeededCount: number;
  failedCount: number;
  results: NotificationResult[];
}

const TX_OPTIONS = {
  maxWait: 30_000,
  timeout: 45_000,
} as const;

function isDuplicateLeadUniqueError(error: unknown): boolean {
  if (
    !(error instanceof Prisma.PrismaClientKnownRequestError) ||
    error.code !== "P2002"
  ) {
    return false;
  }
  const target = error.meta?.target;
  if (Array.isArray(target)) {
    const normalized = target.map((t) => String(t).toLowerCase());
    return (
      normalized.includes("mobilenumber") && normalized.includes("serviceid")
    );
  }
  if (typeof target === "string") {
    const normalized = target.toLowerCase();
    return (
      normalized.includes("mobilenumber") && normalized.includes("serviceid")
    );
  }
  return false;
}

function describeProviderUnavailability(provider: LockedProviderRow): string {
  const reasons: string[] = [];
  if (!provider.isActive) {
    reasons.push("inactive");
  }
  if (provider.leadsUsedInPeriod >= provider.monthlyQuota) {
    reasons.push(
      `quota exhausted ${provider.leadsUsedInPeriod}/${provider.monthlyQuota}`
    );
  }
  return `${provider.code} (${reasons.join(", ") || "unavailable"})`;
}

/**
 * Pure round-robin selector. Expects `rotatingPool` sorted by `code ASC`.
 * Starts strictly after `lastProviderCode`, wrapping to index 0 when needed.
 */
function pickRotatingProviders(params: {
  rotatingPool: LockedProviderRow[];
  lastProviderCode: string | null;
  requiredCount: number;
  alreadySelectedIds: Set<string>;
}): {
  selected: LockedProviderRow[];
  ineligible: LockedProviderRow[];
} {
  const { rotatingPool, lastProviderCode, requiredCount, alreadySelectedIds } =
    params;

  if (requiredCount <= 0) {
    return { selected: [], ineligible: [] };
  }

  let startIndex = 0;
  if (lastProviderCode) {
    const nextIdx = rotatingPool.findIndex((p) => p.code > lastProviderCode);
    startIndex = nextIdx === -1 ? 0 : nextIdx;
  }

  const selected: LockedProviderRow[] = [];
  const ineligible: LockedProviderRow[] = [];

  for (let step = 0; step < rotatingPool.length; step++) {
    const candidate = rotatingPool[(startIndex + step) % rotatingPool.length];
    if (alreadySelectedIds.has(candidate.id)) {
      continue;
    }
    if (!candidate.isActive || candidate.leadsUsedInPeriod >= candidate.monthlyQuota) {
      ineligible.push(candidate);
      continue;
    }
    selected.push(candidate);
    if (selected.length === requiredCount) {
      break;
    }
  }

  return { selected, ineligible };
}

async function resolveServiceWithMappings(
  db: PrismaDbClient,
  input: { serviceId?: string; serviceCode?: string }
): Promise<ServiceWithMappings> {
  const include = {
    providerServices: {
      select: {
        providerId: true,
        isMandatory: true,
      },
    },
  } as const;

  let service: ServiceWithMappings | null = null;
  if (input.serviceId) {
    service = await db.service.findUnique({
      where: { id: input.serviceId },
      include,
    });
  } else if (input.serviceCode) {
    service = await db.service.findUnique({
      where: { code: input.serviceCode },
      include,
    });
  }

  if (!service) {
    throw new ServiceNotFoundError(input.serviceId ?? input.serviceCode ?? "unknown");
  }
  return service;
}

/**
 * Locks candidate ServiceProvider rows in ascending `code` order to eliminate
 * cross-service deadlocks, and reads the service's AllocationState in the same
 * SQL round-trip (strictly after `pg_advisory_xact_lock` has been acquired).
 */
async function lockCandidateProvidersAndReadState(
  tx: Prisma.TransactionClient,
  serviceId: string,
  providerIds: string[]
): Promise<{
  providers: Map<string, LockedProviderRow>;
  stateExists: boolean;
  lastProviderCode: string | null;
}> {
  const providers = new Map<string, LockedProviderRow>();
  if (providerIds.length === 0) {
    const state = await tx.allocationState.findUnique({
      where: { serviceId },
      select: { id: true, lastProviderCode: true },
    });
    return {
      providers,
      stateExists: Boolean(state),
      lastProviderCode: state?.lastProviderCode ?? null,
    };
  }

  const rows = await tx.$queryRaw<LockedProviderWithStateRow[]>`
    SELECT
      p."id",
      p."code",
      p."name",
      p."email",
      p."isActive",
      p."monthlyQuota",
      p."leadsUsedInPeriod",
      p."subscriptionStatus",
      a."id" AS "stateId",
      a."lastProviderCode" AS "stateLastProviderCode"
    FROM "ServiceProvider" p
    LEFT JOIN "AllocationState" a ON a."serviceId" = ${serviceId}
    WHERE p."id" = ANY(${providerIds}::text[])
    ORDER BY p."code" ASC
    FOR UPDATE OF p
  `;

  for (const row of rows) {
    providers.set(row.id, {
      id: row.id,
      code: row.code,
      name: row.name,
      email: row.email,
      isActive: row.isActive,
      monthlyQuota: row.monthlyQuota,
      leadsUsedInPeriod: row.leadsUsedInPeriod,
      subscriptionStatus: row.subscriptionStatus,
    });
  }

  const stateExists = rows.length > 0 && rows[0].stateId !== null;
  const lastProviderCode =
    rows.length > 0 ? rows[0].stateLastProviderCode : null;

  return { providers, stateExists, lastProviderCode };
}

function evaluateAllocation(params: {
  service: Service;
  mappings: ProviderServiceMapping[];
  lockedProviders: Map<string, LockedProviderRow>;
  lastProviderCode: string | null;
}): {
  canAllocate: boolean;
  reason: string | null;
  selections: Array<{ provider: LockedProviderRow; role: AssignmentRole }>;
  rotatedSelected: LockedProviderRow[];
} {
  const { service, mappings, lockedProviders, lastProviderCode } = params;

  const mandatoryPool: LockedProviderRow[] = [];
  const rotatingPool: LockedProviderRow[] = [];

  for (const mapping of mappings) {
    const provider = lockedProviders.get(mapping.providerId);
    if (!provider) {
      continue;
    }
    if (mapping.isMandatory) {
      mandatoryPool.push(provider);
    } else {
      rotatingPool.push(provider);
    }
  }

  mandatoryPool.sort((a, b) => a.code.localeCompare(b.code));
  rotatingPool.sort((a, b) => a.code.localeCompare(b.code));

  const failureReasons: string[] = [];

  const unavailableMandatory = mandatoryPool.filter(
    (p) => !p.isActive || p.leadsUsedInPeriod >= p.monthlyQuota
  );
  if (unavailableMandatory.length > 0) {
    failureReasons.push(
      `Mandatory provider(s) unavailable: ${unavailableMandatory
        .map(describeProviderUnavailability)
        .join(", ")}`
    );
  }

  const mandatoryIds = new Set(mandatoryPool.map((p) => p.id));
  const { selected: rotatedSelected, ineligible: ineligibleRotating } =
    pickRotatingProviders({
      rotatingPool,
      lastProviderCode,
      requiredCount: service.requiredRemainingCount,
      alreadySelectedIds: mandatoryIds,
    });

  if (rotatedSelected.length < service.requiredRemainingCount) {
    const poolCodes = rotatingPool.map((p) => p.code).join(", ") || "none";
    const details =
      ineligibleRotating.length > 0
        ? ` (${ineligibleRotating.map(describeProviderUnavailability).join(", ")})`
        : "";
    failureReasons.push(
      `Insufficient rotating providers for ${service.code}: need ${service.requiredRemainingCount}, found ${rotatedSelected.length} eligible from [${poolCodes}]${details}`
    );
  }

  if (failureReasons.length > 0) {
    return {
      canAllocate: false,
      reason: failureReasons.join("; "),
      selections: [],
      rotatedSelected: [],
    };
  }

  return {
    canAllocate: true,
    reason: null,
    selections: [
      ...mandatoryPool.map((provider) => ({
        provider,
        role: AssignmentRole.MANDATORY,
      })),
      ...rotatedSelected.map((provider) => ({
        provider,
        role: AssignmentRole.ROTATED,
      })),
    ],
    rotatedSelected,
  };
}

/**
 * Executes the minimal-round-trip allocation flow strictly inside an open
 * transaction that already holds `pg_advisory_xact_lock` for `service.id`.
 *
 * When `createLeadData` is provided, inserts the Lead directly with its final
 * status (eliminating a separate create + update round-trip).
 * When `existingLead` is provided (retry path), updates that Lead row in place.
 */
async function allocateLeadInsideTransaction(params: {
  tx: Prisma.TransactionClient;
  service: Service;
  mappings: ProviderServiceMapping[];
  isRetry: boolean;
  createLeadData?: {
    customerName: string;
    mobileNumber: string;
    city: string;
    description: string;
  };
  existingLead?: Lead;
}): Promise<{
  lead: Lead;
  allocated: boolean;
  allocationReason: string | null;
  assignments: AssignmentWithProvider[];
  lastProviderCode: string | null;
}> {
  const { tx, service, mappings, isRetry, createLeadData, existingLead } =
    params;

  const candidateIds = Array.from(new Set(mappings.map((m) => m.providerId)));
  const { providers: lockedProviders, stateExists, lastProviderCode } =
    await lockCandidateProvidersAndReadState(tx, service.id, candidateIds);

  const decision = evaluateAllocation({
    service,
    mappings,
    lockedProviders,
    lastProviderCode,
  });

  if (!decision.canAllocate) {
    const reason = decision.reason!;
    const savedLead = createLeadData
      ? await tx.lead.create({
          data: {
            customerName: createLeadData.customerName,
            mobileNumber: createLeadData.mobileNumber,
            city: createLeadData.city,
            serviceId: service.id,
            description: createLeadData.description,
            allocationStatus: AllocationStatus.PENDING_ALLOCATION,
            allocationReason: reason,
          },
        })
      : await tx.lead.update({
          where: { id: existingLead!.id },
          data: {
            allocationStatus: AllocationStatus.PENDING_ALLOCATION,
            allocationReason: reason,
          },
        });

    await recordRealtimeEvent(
      tx,
      isRetry ? "LEAD_RETRY_PENDING" : "LEAD_PENDING_ALLOCATION",
      {
        leadId: savedLead.id,
        serviceId: service.id,
        serviceCode: service.code,
        customerName: savedLead.customerName,
        mobileNumber: savedLead.mobileNumber,
        allocationStatus: savedLead.allocationStatus,
        allocationReason: reason,
      }
    );

    return {
      lead: savedLead,
      allocated: false,
      allocationReason: reason,
      assignments: [],
      lastProviderCode,
    };
  }

  // Persist the Lead directly as ALLOCATED (if P2002 hits here, nothing else has mutated).
  const savedLead = createLeadData
    ? await tx.lead.create({
        data: {
          customerName: createLeadData.customerName,
          mobileNumber: createLeadData.mobileNumber,
          city: createLeadData.city,
          serviceId: service.id,
          description: createLeadData.description,
          allocationStatus: AllocationStatus.ALLOCATED,
          allocationReason: null,
        },
      })
    : await tx.lead.update({
        where: { id: existingLead!.id },
        data: {
          allocationStatus: AllocationStatus.ALLOCATED,
          allocationReason: null,
        },
      });

  // 1 atomic batch SQL update with defense-in-depth quota guard alongside FOR UPDATE.
  const selectedIds = decision.selections.map((s) => s.provider.id);
  const updatedRows = await tx.$queryRaw<
    Array<{ id: string; leadsUsedInPeriod: number }>
  >`
    UPDATE "ServiceProvider"
    SET "leadsUsedInPeriod" = "leadsUsedInPeriod" + 1, "updatedAt" = NOW()
    WHERE "id" = ANY(${selectedIds}::text[])
      AND "isActive" = true
      AND "leadsUsedInPeriod" < "monthlyQuota"
    RETURNING "id", "leadsUsedInPeriod"
  `;

  if (updatedRows.length !== decision.selections.length) {
    throw new AllocationConflictError(
      `Quota exhausted concurrently for one or more providers on ${service.code}`
    );
  }

  const updatedQuotaById = new Map<string, number>();
  for (const row of updatedRows) {
    updatedQuotaById.set(row.id, row.leadsUsedInPeriod);
  }

  // 1 batch insert for all LeadAssignment rows, constructing the return payload in memory.
  const now = new Date();
  const assignmentPayloads = decision.selections.map(({ provider, role }) => {
    const id = randomUUID();
    const updatedUsed =
      updatedQuotaById.get(provider.id) ?? provider.leadsUsedInPeriod + 1;
    return {
      dbRow: {
        id,
        leadId: savedLead.id,
        providerId: provider.id,
        assignmentRole: role,
        notificationStatus: NotificationStatus.PENDING,
        notificationError: null,
        notificationAttempts: 0,
        lastAttemptAt: null,
        createdAt: now,
        updatedAt: now,
      },
      withProvider: {
        id,
        leadId: savedLead.id,
        providerId: provider.id,
        assignmentRole: role,
        notificationStatus: NotificationStatus.PENDING,
        notificationError: null,
        notificationAttempts: 0,
        lastAttemptAt: null,
        createdAt: now,
        updatedAt: now,
        provider: {
          id: provider.id,
          code: provider.code,
          name: provider.name,
          email: provider.email,
          isActive: provider.isActive,
          monthlyQuota: provider.monthlyQuota,
          leadsUsedInPeriod: updatedUsed,
          subscriptionStatus: provider.subscriptionStatus,
        },
      } satisfies AssignmentWithProvider,
    };
  });

  await tx.leadAssignment.createMany({
    data: assignmentPayloads.map((a) => a.dbRow),
  });

  const createdAssignments = assignmentPayloads.map((a) => a.withProvider);

  let nextLastProviderCode = lastProviderCode;
  if (decision.rotatedSelected.length > 0) {
    nextLastProviderCode =
      decision.rotatedSelected[decision.rotatedSelected.length - 1].code;
    if (stateExists) {
      await tx.allocationState.update({
        where: { serviceId: service.id },
        data: {
          lastProviderCode: nextLastProviderCode,
          rotationCount: { increment: 1 },
        },
      });
    } else {
      await tx.allocationState.create({
        data: {
          serviceId: service.id,
          lastProviderCode: nextLastProviderCode,
          rotationCount: 1,
        },
      });
    }
  }

  await recordRealtimeEvent(
    tx,
    isRetry ? "LEAD_RETRY_ALLOCATED" : "LEAD_ALLOCATED",
    {
      leadId: savedLead.id,
      serviceId: service.id,
      serviceCode: service.code,
      customerName: savedLead.customerName,
      mobileNumber: savedLead.mobileNumber,
      allocationStatus: savedLead.allocationStatus,
      lastProviderCode: nextLastProviderCode,
      assignments: createdAssignments.map((a) => ({
        assignmentId: a.id,
        providerId: a.providerId,
        providerCode: a.provider.code,
        role: a.assignmentRole,
      })),
    }
  );

  return {
    lead: savedLead,
    allocated: true,
    allocationReason: null,
    assignments: createdAssignments,
    lastProviderCode: nextLastProviderCode,
  };
}

async function dispatchNotificationsSafely(
  lead: Lead,
  assignments: AssignmentWithProvider[],
  forceFailEmail?: boolean
): Promise<{
  notifications: NotificationResult[];
  updatedAssignments: AssignmentWithProvider[];
}> {
  const notifications: NotificationResult[] = [];
  const resultByAssignmentId = new Map<string, NotificationResult>();

  for (const assignment of assignments) {
    try {
      const res = await sendProviderLeadNotification(
        assignment,
        lead,
        assignment.provider,
        { forceFailEmail }
      );
      notifications.push(res);
      resultByAssignmentId.set(assignment.id, res);
    } catch (error) {
      // Never lose or roll back an already committed lead/assignment on notification errors.
      const message =
        error instanceof Error ? error.message : "Unknown notification error";
      console.error(
        `Notification dispatch error for assignment ${assignment.id}:`,
        error
      );
      const fallback: NotificationResult = {
        assignmentId: assignment.id,
        leadId: lead.id,
        providerId: assignment.providerId,
        providerCode: assignment.provider.code,
        providerEmail: assignment.provider.email,
        status: NotificationStatus.FAILED,
        attempts: assignment.notificationAttempts + 1,
        error: message,
        lastAttemptAt: new Date(),
      };
      notifications.push(fallback);
      resultByAssignmentId.set(assignment.id, fallback);
    }
  }

  const updatedAssignments = assignments.map((a) => {
    const res = resultByAssignmentId.get(a.id);
    if (!res) {
      return a;
    }
    return {
      ...a,
      notificationStatus: res.status,
      notificationError: res.error,
      notificationAttempts: res.attempts,
      lastAttemptAt: res.lastAttemptAt,
    };
  });

  return { notifications, updatedAssignments };
}

/**
 * Atomically creates a Lead (enforcing uniqueness on mobileNumber + serviceId)
 * and distributes it to all mandatory providers plus `requiredRemainingCount`
 * rotating providers using round-robin state, advisory locks, and FOR UPDATE row locks.
 */
export async function createAndDistributeLead(
  input: CreateAndDistributeLeadInput
): Promise<LeadDistributionResult> {
  const normalizedMobile = normalizeMobileNumber(input.mobileNumber);

  // Load static service rules & provider mappings outside the advisory lock.
  const serviceWithMappings = await resolveServiceWithMappings(prisma, {
    serviceId: input.serviceId,
    serviceCode: input.serviceCode,
  });
  const { providerServices: mappings, ...service } = serviceWithMappings;

  let txResult: {
    lead: Lead;
    allocated: boolean;
    allocationReason: string | null;
    assignments: AssignmentWithProvider[];
    lastProviderCode: string | null;
  };

  try {
    txResult = await prisma.$transaction(async (tx) => {
      // Serialize allocation state changes for this service across all app instances.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`prowider:alloc:${service.id}`}))`;

      return allocateLeadInsideTransaction({
        tx,
        service,
        mappings,
        isRetry: false,
        createLeadData: {
          customerName: input.customerName.trim(),
          mobileNumber: normalizedMobile,
          city: input.city.trim(),
          description: input.description.trim(),
        },
      });
    }, TX_OPTIONS);
  } catch (error) {
    if (isDuplicateLeadUniqueError(error)) {
      throw new DuplicateLeadError({
        mobileNumber: normalizedMobile,
        serviceId: service.id,
        serviceCode: service.code,
      });
    }
    throw error;
  }

  let notifications: NotificationResult[] = [];
  let assignments = txResult.assignments;

  if (txResult.allocated && assignments.length > 0) {
    const dispatched = await dispatchNotificationsSafely(
      txResult.lead,
      assignments,
      input.forceFailEmail
    );
    notifications = dispatched.notifications;
    assignments = dispatched.updatedAssignments;
  }

  return {
    lead: {
      ...txResult.lead,
      service: {
        id: service.id,
        code: service.code,
        name: service.name,
        requiredRemainingCount: service.requiredRemainingCount,
      },
    },
    allocated: txResult.allocated,
    allocationReason: txResult.allocationReason,
    assignments,
    notifications,
    lastProviderCode: txResult.lastProviderCode,
  };
}

/**
 * Retries allocation atomically for a lead currently in PENDING_ALLOCATION status.
 * Uses the exact same advisory lock, row-level locks, quota guards, and rotation logic.
 */
export async function retryLeadAllocation(
  leadId: string,
  opts?: { forceFailEmail?: boolean }
): Promise<RetryLeadAllocationResult> {
  const existing = await prisma.lead.findUnique({
    where: { id: leadId },
    include: {
      service: {
        include: {
          providerServices: {
            select: {
              providerId: true,
              isMandatory: true,
            },
          },
        },
      },
    },
  });

  if (!existing) {
    throw new LeadNotFoundError(leadId);
  }

  const { providerServices: mappings, ...service } = existing.service;

  const txResult = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`prowider:alloc:${service.id}`}))`;

    const lockedLeadRows = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "Lead" WHERE "id" = ${leadId} FOR UPDATE
    `;
    if (lockedLeadRows.length === 0) {
      throw new LeadNotFoundError(leadId);
    }

    const currentLead = await tx.lead.findUniqueOrThrow({
      where: { id: leadId },
      include: {
        assignments: {
          include: {
            provider: {
              select: {
                id: true,
                code: true,
                name: true,
                email: true,
                isActive: true,
                monthlyQuota: true,
                leadsUsedInPeriod: true,
                subscriptionStatus: true,
              },
            },
          },
          orderBy: { createdAt: "asc" },
        },
      },
    });

    if (currentLead.allocationStatus === AllocationStatus.ALLOCATED) {
      const state = await tx.allocationState.findUnique({
        where: { serviceId: service.id },
        select: { lastProviderCode: true },
      });
      return {
        retried: false,
        lead: currentLead,
        allocated: true,
        allocationReason: null,
        assignments: currentLead.assignments,
        lastProviderCode: state?.lastProviderCode ?? null,
      };
    }

    if (currentLead.assignments.length > 0) {
      throw new AllocationConflictError(
        `Lead ${leadId} is PENDING_ALLOCATION but already has ${currentLead.assignments.length} assignment(s)`
      );
    }

    const outcome = await allocateLeadInsideTransaction({
      tx,
      service,
      mappings,
      isRetry: true,
      existingLead: currentLead,
    });
    return {
      retried: true,
      ...outcome,
    };
  }, TX_OPTIONS);

  let notifications: NotificationResult[] = [];
  let assignments = txResult.assignments;

  if (txResult.retried && txResult.allocated && assignments.length > 0) {
    const dispatched = await dispatchNotificationsSafely(
      txResult.lead,
      assignments,
      opts?.forceFailEmail
    );
    notifications = dispatched.notifications;
    assignments = dispatched.updatedAssignments;
  }

  return {
    retried: txResult.retried,
    allocated: txResult.allocated,
    allocationReason: txResult.allocationReason,
    lead: {
      ...txResult.lead,
      service: {
        id: service.id,
        code: service.code,
        name: service.name,
        requiredRemainingCount: service.requiredRemainingCount,
      },
    },
    assignments,
    notifications,
    lastProviderCode: txResult.lastProviderCode,
  };
}

/**
 * Retries FAILED or PENDING notifications for the specified lead and/or assignment.
 * Strictly updates existing LeadAssignment rows and never creates new assignments.
 */
export async function retryFailedNotifications(
  opts: RetryFailedNotificationsOptions
): Promise<RetryFailedNotificationsResult> {
  if (!opts.leadId && !opts.assignmentId) {
    throw new Error("Either leadId or assignmentId must be provided");
  }

  const assignments = await prisma.leadAssignment.findMany({
    where: {
      ...(opts.assignmentId ? { id: opts.assignmentId } : {}),
      ...(opts.leadId ? { leadId: opts.leadId } : {}),
      notificationStatus: {
        in: [NotificationStatus.FAILED, NotificationStatus.PENDING],
      },
    },
    include: {
      lead: true,
      provider: true,
    },
    orderBy: { createdAt: "asc" },
  });

  const results: NotificationResult[] = [];
  let succeededCount = 0;
  let failedCount = 0;

  for (const assignment of assignments) {
    try {
      const res = await sendProviderLeadNotification(
        assignment,
        assignment.lead,
        assignment.provider,
        { forceFailEmail: opts.forceFailEmail }
      );
      results.push(res);
      if (res.status === NotificationStatus.SENT) {
        succeededCount += 1;
      } else {
        failedCount += 1;
      }
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Unknown notification error";
      console.error(
        `Retry notification failed for assignment ${assignment.id}:`,
        error
      );
      results.push({
        assignmentId: assignment.id,
        leadId: assignment.leadId,
        providerId: assignment.providerId,
        providerCode: assignment.provider.code,
        providerEmail: assignment.provider.email,
        status: NotificationStatus.FAILED,
        attempts: assignment.notificationAttempts + 1,
        error: message,
        lastAttemptAt: new Date(),
      });
      failedCount += 1;
    }
  }

  return {
    matchedCount: assignments.length,
    attemptedCount: results.length,
    succeededCount,
    failedCount,
    results,
  };
}
