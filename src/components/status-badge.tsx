import { cn } from "@/lib/utils";
import type {
  AssignmentRole,
  NotificationStatus,
  PaymentStatus,
  SubscriptionStatus,
  WebhookEventStatus,
} from "@/components/types";

type BadgeTone = "emerald" | "amber" | "red" | "neutral" | "teal";

const TONE_CLASSES: Record<BadgeTone, { pill: string; dot: string }> = {
  emerald: {
    pill: "border-emerald-200 bg-emerald-50/70 text-emerald-800",
    dot: "bg-emerald-500",
  },
  amber: {
    pill: "border-amber-200 bg-amber-50/80 text-amber-800",
    dot: "bg-amber-500",
  },
  red: {
    pill: "border-red-200 bg-red-50/80 text-red-800",
    dot: "bg-red-500",
  },
  neutral: {
    pill: "border-[#e4e4e7] bg-[#f4f4f5] text-[#52525b]",
    dot: "bg-[#a1a1aa]",
  },
  teal: {
    pill: "border-[#bfd8d8] bg-[#edf5f5] text-[#0f5c5c]",
    dot: "bg-[#0f5c5c]",
  },
};

export function StatusBadge({
  label,
  tone = "neutral",
  dot = true,
  className,
}: {
  label: string;
  tone?: BadgeTone;
  dot?: boolean;
  className?: string;
}) {
  const styles = TONE_CLASSES[tone];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 whitespace-nowrap rounded-[4px] border px-1.5 py-0.5 text-[11px] font-medium leading-tight tracking-[0.01em]",
        styles.pill,
        className
      )}
    >
      {dot && (
        <span
          aria-hidden="true"
          className={cn("h-1.5 w-1.5 shrink-0 rounded-full", styles.dot)}
        />
      )}
      {label}
    </span>
  );
}

export function SubscriptionBadge({ status }: { status: SubscriptionStatus }) {
  const map: Record<SubscriptionStatus, { label: string; tone: BadgeTone }> = {
    ACTIVE: { label: "Sub: Active", tone: "emerald" },
    PENDING: { label: "Sub: Pending", tone: "amber" },
    EXPIRED: { label: "Sub: Expired", tone: "neutral" },
    FAILED: { label: "Sub: Failed", tone: "red" },
  };
  const cfg = map[status] ?? { label: status, tone: "neutral" };
  return <StatusBadge label={cfg.label} tone={cfg.tone} />;
}

export function RoleBadge({ role }: { role: AssignmentRole }) {
  if (role === "MANDATORY") {
    return <StatusBadge label="Mandatory" tone="teal" dot={false} />;
  }
  return <StatusBadge label="Rotated" tone="neutral" dot={false} />;
}

export function NotificationBadge({
  status,
  attempts,
}: {
  status: NotificationStatus;
  attempts?: number;
}) {
  if (status === "SENT") {
    return <StatusBadge label="Sent" tone="emerald" />;
  }
  if (status === "FAILED") {
    return (
      <StatusBadge
        label={attempts && attempts > 1 ? `Failed (${attempts})` : "Failed"}
        tone="red"
      />
    );
  }
  return <StatusBadge label="Pending" tone="amber" />;
}

export function PaymentStatusBadge({ status }: { status: PaymentStatus }) {
  if (status === "SUCCEEDED") {
    return <StatusBadge label="SUCCEEDED" tone="emerald" />;
  }
  if (status === "FAILED") {
    return <StatusBadge label="FAILED" tone="red" />;
  }
  return <StatusBadge label="PENDING" tone="amber" />;
}

export function WebhookStatusBadge({ status }: { status: WebhookEventStatus }) {
  switch (status) {
    case "PROCESSED":
      return <StatusBadge label="PROCESSED" tone="emerald" />;
    case "DUPLICATE_IGNORED":
      return <StatusBadge label="DUPLICATE_IGNORED" tone="amber" />;
    case "INVALID_SIGNATURE":
      return <StatusBadge label="INVALID_SIGNATURE" tone="red" />;
    case "FAILED":
      return <StatusBadge label="FAILED" tone="red" />;
    case "ERROR":
      return <StatusBadge label="ERROR" tone="red" />;
    default:
      return <StatusBadge label={status} tone="neutral" />;
  }
}

export function QuotaBar({
  used,
  quota,
  className,
}: {
  used: number;
  quota: number;
  className?: string;
}) {
  const safeQuota = Math.max(quota, 0);
  const pct = safeQuota > 0 ? Math.min(100, Math.round((used / safeQuota) * 100)) : 100;
  const barColor =
    pct >= 100
      ? "bg-red-500"
      : pct >= 80
        ? "bg-amber-500"
        : "bg-[#0f5c5c]";

  return (
    <div
      className={cn(
        "h-1.5 w-full overflow-hidden rounded-full bg-[#e4e4e7]",
        className
      )}
      role="progressbar"
      aria-valuenow={used}
      aria-valuemin={0}
      aria-valuemax={safeQuota}
      aria-label={`Monthly quota usage: ${used} of ${safeQuota}`}
    >
      <div
        className={cn("h-full transition-all duration-300", barColor)}
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}
