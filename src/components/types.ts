export type SubscriptionStatus = "ACTIVE" | "PENDING" | "EXPIRED" | "FAILED";
export type AllocationStatus = "ALLOCATED" | "PENDING_ALLOCATION";
export type AssignmentRole = "MANDATORY" | "ROTATED";
export type NotificationStatus = "PENDING" | "SENT" | "FAILED";
export type PaymentStatus = "PENDING" | "SUCCEEDED" | "FAILED";
export type WebhookEventStatus =
  | "PROCESSED"
  | "DUPLICATE_IGNORED"
  | "INVALID_SIGNATURE"
  | "FAILED"
  | "ERROR";

export interface ServiceProviderRuleRef {
  id?: string;
  code: string;
  name: string;
  isActive?: boolean;
  monthlyQuota?: number;
  leadsUsedInPeriod?: number;
  remainingQuota?: number;
  isMandatory?: boolean;
}

export interface ServiceItem {
  id: string;
  code: string;
  name: string;
  description: string;
  requiredRemainingCount: number;
  mandatoryProviders?: ServiceProviderRuleRef[];
  rotatingProviders?: ServiceProviderRuleRef[];
  allocationState?: {
    lastProviderCode: string | null;
    rotationCount: number;
    updatedAt?: string;
  } | null;
}

export interface ProviderServiceTag {
  id?: string;
  serviceId?: string;
  code: string;
  name: string;
  isMandatory: boolean;
}

export interface ProviderLeadItem {
  assignmentId: string;
  leadId: string;
  customerName: string;
  mobileNumber: string;
  city: string;
  serviceId?: string;
  serviceCode: string;
  serviceName: string;
  description: string;
  assignmentRole: AssignmentRole;
  notificationStatus: NotificationStatus;
  notificationError: string | null;
  notificationAttempts: number;
  lastAttemptAt?: string | null;
  dateReceived: string;
}

export interface PaginatedProviderLeads {
  items: ProviderLeadItem[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface ProviderSummary {
  id: string;
  code: string;
  name: string;
  email: string;
  isActive: boolean;
  subscriptionStatus: SubscriptionStatus;
  monthlyQuota: number;
  leadsUsedInPeriod: number;
  remainingQuota: number;
  quotaPeriodStart: string;
  totalLeadsReceived: number;
  failedNotificationCount?: number;
  services: ProviderServiceTag[];
  leads?: PaginatedProviderLeads;
}

export interface RealtimeEventPayload {
  id: string;
  type: string;
  payload: Record<string, unknown>;
  createdAt: string;
}

export interface SubscriptionPaymentRecord {
  id: string;
  providerId: string;
  orderId: string;
  amount: number;
  currency: string;
  status: PaymentStatus;
  createdAt: string;
  updatedAt?: string;
  provider?: {
    id: string;
    code: string;
    name: string;
    subscriptionStatus?: SubscriptionStatus;
    monthlyQuota?: number;
    leadsUsedInPeriod?: number;
  };
}

export interface WebhookEventRecord {
  id: string;
  eventId: string;
  paymentId: string | null;
  orderId: string | null;
  eventType: string;
  signatureValid: boolean;
  processed: boolean;
  status: WebhookEventStatus;
  errorMessage: string | null;
  payload?: unknown;
  createdAt: string;
}

export const FALLBACK_SERVICES: ServiceItem[] = [
  {
    id: "SERVICE_1",
    code: "SERVICE_1",
    name: "Service 1",
    description: "Assigned to Provider 1 (mandatory) and 2 rotating providers from P2–P4.",
    requiredRemainingCount: 2,
    mandatoryProviders: [{ code: "PROVIDER_1", name: "Provider 1", isMandatory: true }],
    rotatingProviders: [
      { code: "PROVIDER_2", name: "Provider 2" },
      { code: "PROVIDER_3", name: "Provider 3" },
      { code: "PROVIDER_4", name: "Provider 4" },
    ],
  },
  {
    id: "SERVICE_2",
    code: "SERVICE_2",
    name: "Service 2",
    description: "Assigned to Provider 5 (mandatory) and 2 rotating providers from P6–P8.",
    requiredRemainingCount: 2,
    mandatoryProviders: [{ code: "PROVIDER_5", name: "Provider 5", isMandatory: true }],
    rotatingProviders: [
      { code: "PROVIDER_6", name: "Provider 6" },
      { code: "PROVIDER_7", name: "Provider 7" },
      { code: "PROVIDER_8", name: "Provider 8" },
    ],
  },
  {
    id: "SERVICE_3",
    code: "SERVICE_3",
    name: "Service 3",
    description:
      "Assigned to Providers 1 & 4 (mandatory) and 1 rotating provider from P2, P3, P5–P8.",
    requiredRemainingCount: 1,
    mandatoryProviders: [
      { code: "PROVIDER_1", name: "Provider 1", isMandatory: true },
      { code: "PROVIDER_4", name: "Provider 4", isMandatory: true },
    ],
    rotatingProviders: [
      { code: "PROVIDER_2", name: "Provider 2" },
      { code: "PROVIDER_3", name: "Provider 3" },
      { code: "PROVIDER_5", name: "Provider 5" },
      { code: "PROVIDER_6", name: "Provider 6" },
      { code: "PROVIDER_7", name: "Provider 7" },
      { code: "PROVIDER_8", name: "Provider 8" },
    ],
  },
];

export function shortProviderCode(code: string): string {
  const match = /^PROVIDER_(\d+)$/i.exec(code);
  return match ? `P${match[1]}` : code;
}

export function shortServiceCode(code: string): string {
  const match = /^SERVICE_(\d+)$/i.exec(code);
  return match ? `S${match[1]}` : code;
}
