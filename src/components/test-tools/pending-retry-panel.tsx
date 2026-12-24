"use client";

import { useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import { formatDate } from "@/lib/utils";
import { shortProviderCode } from "@/components/types";
import { NotificationBadge, StatusBadge } from "@/components/status-badge";

export interface PendingLeadItem {
  id: string;
  customerName: string;
  mobileNumber: string;
  city: string;
  allocationReason: string | null;
  createdAt: string;
  service?: {
    code: string;
    name: string;
  };
  serviceCode?: string;
  serviceName?: string;
}

export interface FailedNotificationItem {
  id?: string;
  assignmentId?: string;
  leadId: string;
  notificationAttempts: number;
  notificationError: string | null;
  lastAttemptAt?: string | null;
  lead?: {
    id: string;
    customerName: string;
    mobileNumber: string;
    serviceCode?: string;
    serviceName?: string;
    service?: { code: string; name: string };
  };
  provider?: {
    id: string;
    code: string;
    name: string;
  };
}

interface PendingRetryPanelProps {
  pendingLeads: PendingLeadItem[];
  failedNotifications: FailedNotificationItem[];
  onLog: (action: string, httpStatus: number, message: string, ok: boolean) => void;
  onDataChanged: () => void;
}

export function PendingRetryPanel({
  pendingLeads,
  failedNotifications,
  onLog,
  onDataChanged,
}: PendingRetryPanelProps) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [retryingAll, setRetryingAll] = useState(false);

  const retryAllocation = async (leadId: string) => {
    setBusyId(`alloc:${leadId}`);
    try {
      const res = await fetch(
        `/api/leads/${encodeURIComponent(leadId)}/retry-allocation`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({}),
        }
      );
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        onLog(
          "Retry allocation",
          res.status,
          body.error || `Lead ${leadId} retry failed.`,
          false
        );
      } else {
        onLog(
          "Retry allocation",
          res.status,
          `Lead ${leadId}: ${body.allocationStatus ?? "updated"}${body.allocationReason ? ` (${body.allocationReason})` : ""}`,
          true
        );
      }
      onDataChanged();
    } catch {
      onLog("Retry allocation", 0, "Network error retrying allocation.", false);
    } finally {
      setBusyId(null);
    }
  };

  const retryNotification = async (item: FailedNotificationItem) => {
    const id = item.assignmentId ?? item.id ?? "";
    if (!id) return;
    setBusyId(`notif:${id}`);
    try {
      const res = await fetch(
        `/api/leads/${encodeURIComponent(item.leadId)}/retry-notifications`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ assignmentId: id }),
        }
      );
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        onLog(
          "Retry notification",
          res.status,
          body.error || `Assignment ${id} retry failed.`,
          false
        );
      } else {
        const sent = Number(
          body.succeededCount ?? body.summary?.sent ?? body.sent ?? 0
        );
        const failed = Number(
          body.failedCount ?? body.summary?.failed ?? body.failed ?? 0
        );
        onLog(
          "Retry notification",
          res.status,
          `Lead ${item.leadId}: ${sent} sent, ${failed} still failed.`,
          failed === 0
        );
      }
      onDataChanged();
    } catch {
      onLog(
        "Retry notification",
        0,
        "Network error retrying notification.",
        false
      );
    } finally {
      setBusyId(null);
    }
  };

  const retryAllFailed = async () => {
    setRetryingAll(true);
    try {
      const res = await fetch("/api/test/retry-all-notifications", {
        method: "POST",
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        onLog(
          "Retry all notifications",
          res.status,
          body.error || "Failed to retry notifications.",
          false
        );
      } else {
        const attempted = Number(
          body.attemptedCount ?? body.summary?.attempted ?? body.total ?? 0
        );
        const sent = Number(
          body.succeededCount ?? body.summary?.sent ?? body.sent ?? 0
        );
        const failed = Number(
          body.failedCount ?? body.summary?.failed ?? body.failed ?? 0
        );
        onLog(
          "Retry all notifications",
          res.status,
          `Retried ${attempted}: ${sent} sent, ${failed} failed.`,
          failed === 0
        );
      }
      onDataChanged();
    } catch {
      onLog(
        "Retry all notifications",
        0,
        "Network error retrying all notifications.",
        false
      );
    } finally {
      setRetryingAll(false);
    }
  };

  return (
    <section className="overflow-hidden rounded-[6px] border border-[#e4e4e7] bg-white">
      <div className="border-b border-[#e4e4e7] bg-[#fafaf9] px-5 py-3.5">
        <h2 className="text-[14px] font-semibold text-[#18181b]">
          4. Pending Allocations &amp; Failed Notifications
        </h2>
        <p className="mt-0.5 text-[12px] text-[#52525b]">
          Retry leads that were held as <code className="font-mono text-[11px]">PENDING_ALLOCATION</code>{" "}
          once providers are reactivated or topped up, and retry failed email
          deliveries without duplicating assignments.
        </p>
      </div>

      <div className="space-y-5 p-5">
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-[12px] font-semibold uppercase tracking-[0.04em] text-[#52525b]">
              Pending Allocation Leads ({pendingLeads.length})
            </h3>
          </div>
          {pendingLeads.length === 0 ? (
            <div className="rounded-[5px] border border-[#e4e4e7] px-4 py-5 text-center text-[12px] text-[#71717a]">
              No pending allocation leads.
            </div>
          ) : (
            <div className="overflow-x-auto rounded-[5px] border border-[#e4e4e7]">
              <table className="w-full min-w-[720px] border-collapse text-left text-[12px]">
                <thead>
                  <tr className="border-b border-[#e4e4e7] bg-[#f3f3f1] text-[10px] font-medium uppercase tracking-[0.04em] text-[#52525b]">
                    <th className="px-3 py-2">Customer</th>
                    <th className="px-3 py-2">Mobile</th>
                    <th className="px-3 py-2">Service</th>
                    <th className="px-3 py-2">Allocation Reason</th>
                    <th className="px-3 py-2">Created</th>
                    <th className="px-3 py-2 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#ececea]">
                  {pendingLeads.map((lead) => (
                    <tr key={lead.id} className="hover:bg-[#fafaf9]">
                      <td className="px-3 py-2.5 font-medium text-[#18181b]">
                        {lead.customerName}
                      </td>
                      <td className="px-3 py-2.5 font-mono tabular-nums text-[#3f3f46]">
                        {lead.mobileNumber}
                      </td>
                      <td className="px-3 py-2.5 text-[#3f3f46]">
                        {lead.service?.name ?? lead.serviceName ?? lead.serviceCode ?? "—"}
                      </td>
                      <td className="max-w-[280px] px-3 py-2.5 text-[11px] text-amber-900">
                        <StatusBadge label="PENDING" tone="amber" className="mr-1.5" />
                        {lead.allocationReason ?? "Waiting for eligible providers"}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 font-mono text-[11px] text-[#71717a]">
                        {formatDate(lead.createdAt)}
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <button
                          type="button"
                          disabled={busyId !== null}
                          onClick={() => void retryAllocation(lead.id)}
                          className="inline-flex items-center gap-1 rounded-[4px] border border-[#0f5c5c] bg-white px-2.5 py-1 text-[11px] font-medium text-[#0f5c5c] hover:bg-[#edf5f5] disabled:opacity-50"
                        >
                          {busyId === `alloc:${lead.id}` && (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          )}
                          Retry Allocation
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-[12px] font-semibold uppercase tracking-[0.04em] text-[#52525b]">
              Failed Notifications ({failedNotifications.length})
            </h3>
            <button
              type="button"
              disabled={retryingAll || failedNotifications.length === 0}
              onClick={() => void retryAllFailed()}
              className="inline-flex items-center gap-1.5 rounded-[4px] border border-[#d4d4d8] bg-white px-2.5 py-1 text-[11px] font-medium text-[#18181b] hover:bg-[#f3f3f1] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {retryingAll ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <RefreshCw className="h-3 w-3" strokeWidth={1.75} />
              )}
              Retry All Failed
            </button>
          </div>
          {failedNotifications.length === 0 ? (
            <div className="rounded-[5px] border border-[#e4e4e7] px-4 py-5 text-center text-[12px] text-[#71717a]">
              No failed email notifications.
            </div>
          ) : (
            <div className="overflow-x-auto rounded-[5px] border border-[#e4e4e7]">
              <table className="w-full min-w-[740px] border-collapse text-left text-[12px]">
                <thead>
                  <tr className="border-b border-[#e4e4e7] bg-[#f3f3f1] text-[10px] font-medium uppercase tracking-[0.04em] text-[#52525b]">
                    <th className="px-3 py-2">Lead</th>
                    <th className="px-3 py-2">Provider</th>
                    <th className="px-3 py-2">Status</th>
                    <th className="px-3 py-2">Error Message</th>
                    <th className="px-3 py-2 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#ececea]">
                  {failedNotifications.map((item) => {
                    const id = item.assignmentId ?? item.id;
                    return (
                      <tr key={id} className="hover:bg-[#fafaf9]">
                        <td className="px-3 py-2.5">
                          <div className="font-medium text-[#18181b]">
                            {item.lead?.customerName ?? item.leadId}
                          </div>
                          {item.lead?.mobileNumber && (
                            <div className="font-mono text-[10px] text-[#71717a]">
                              {item.lead.mobileNumber}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-[#3f3f46]">
                          {item.provider?.name ?? "Provider"}
                          {item.provider?.code && (
                            <span className="ml-1.5 font-mono text-[10px] text-[#71717a]">
                              {shortProviderCode(item.provider.code)}
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2.5">
                          <NotificationBadge
                            status="FAILED"
                            attempts={item.notificationAttempts}
                          />
                        </td>
                        <td className="max-w-[260px] truncate px-3 py-2.5 text-[11px] text-red-800" title={item.notificationError ?? undefined}>
                          {item.notificationError ?? "Delivery error"}
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          <button
                            type="button"
                            disabled={busyId !== null}
                            onClick={() => void retryNotification(item)}
                            className="inline-flex items-center gap-1 rounded-[4px] border border-[#d4d4d8] bg-white px-2.5 py-1 text-[11px] font-medium text-[#18181b] hover:bg-[#f3f3f1] disabled:opacity-50"
                          >
                            {busyId === `notif:${id}` && (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            )}
                            Retry
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
