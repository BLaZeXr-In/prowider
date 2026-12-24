"use client";

import { useState } from "react";
import { Loader2, PlusCircle, ShieldAlert } from "lucide-react";
import { formatCurrency, formatDate } from "@/lib/utils";
import {
  shortProviderCode,
  type ProviderSummary,
  type SubscriptionPaymentRecord,
  type WebhookEventRecord,
} from "@/components/types";
import {
  PaymentStatusBadge,
  StatusBadge,
  WebhookStatusBadge,
} from "@/components/status-badge";

type WebhookScenario =
  | "valid_success"
  | "failed_payment"
  | "duplicate_event"
  | "invalid_signature";

interface WebhookResultBanner {
  httpStatus: number;
  scenario: WebhookScenario;
  status: string;
  duplicate: boolean;
  quotaReset: boolean;
  eventId: string | null;
  error: string | null;
}

interface WebhookSimulatorPanelProps {
  providers: ProviderSummary[];
  payments: SubscriptionPaymentRecord[];
  webhookEvents: WebhookEventRecord[];
  onLog: (action: string, httpStatus: number, message: string, ok: boolean) => void;
  onDataChanged: () => void;
}

export function WebhookSimulatorPanel({
  providers,
  payments,
  webhookEvents,
  onLog,
  onDataChanged,
}: WebhookSimulatorPanelProps) {
  const [selectedProviderId, setSelectedProviderId] = useState("");
  const [creating, setCreating] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [lastBanner, setLastBanner] = useState<WebhookResultBanner | null>(null);
  const [lastEventIdByOrder, setLastEventIdByOrder] = useState<
    Record<string, string>
  >({});

  const effectiveProviderId = selectedProviderId || providers[0]?.id || "";

  const createOrder = async () => {
    if (!effectiveProviderId) return;
    setCreating(true);
    try {
      const res = await fetch("/api/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ providerId: effectiveProviderId }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        onLog(
          "Create subscription",
          res.status,
          body.error || "Failed to create pending order.",
          false
        );
        return;
      }
      const orderId = body.payment?.orderId ?? "order";
      onLog(
        "Create pending subscription",
        res.status,
        `Created ${orderId} (PENDING). Provider quota unchanged until verified webhook.`,
        true
      );
      onDataChanged();
    } catch {
      onLog("Create subscription", 0, "Network error creating order.", false);
    } finally {
      setCreating(false);
    }
  };

  const simulateWebhook = async (
    payment: SubscriptionPaymentRecord,
    scenario: WebhookScenario
  ) => {
    const key = `${payment.orderId}:${scenario}`;
    setBusyKey(key);
    try {
      const payload: Record<string, unknown> = {
        orderId: payment.orderId,
        scenario,
      };
      if (scenario === "duplicate_event" && lastEventIdByOrder[payment.orderId]) {
        payload.eventId = lastEventIdByOrder[payment.orderId];
      }

      const res = await fetch("/api/test/simulate-webhook", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = await res.json().catch(() => ({}));
      const result = body.result ?? body.webhookResult ?? body;

      const eventId =
        typeof result.eventId === "string"
          ? result.eventId
          : typeof body.simulatedEventId === "string"
            ? body.simulatedEventId
            : null;
      if (eventId && scenario !== "invalid_signature") {
        setLastEventIdByOrder((prev) => ({
          ...prev,
          [payment.orderId]: eventId,
        }));
      }

      const banner: WebhookResultBanner = {
        httpStatus:
          typeof result.httpStatus === "number" ? result.httpStatus : res.status,
        scenario,
        status: String(result.status ?? (res.ok ? "PROCESSED" : "ERROR")),
        duplicate: Boolean(result.duplicate),
        quotaReset: Boolean(result.quotaReset),
        eventId,
        error: typeof result.error === "string" ? result.error : null,
      };
      setLastBanner(banner);

      onLog(
        `Webhook (${scenario})`,
        banner.httpStatus,
        `order=${payment.orderId} status=${banner.status} duplicate=${banner.duplicate} quotaReset=${banner.quotaReset}`,
        res.ok || banner.httpStatus === 401
      );
      onDataChanged();
    } catch {
      onLog(
        `Webhook (${scenario})`,
        0,
        "Network error simulating webhook.",
        false
      );
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <section className="overflow-hidden rounded-[6px] border border-[#e4e4e7] bg-white">
      <div className="border-b border-[#e4e4e7] bg-[#fafaf9] px-5 py-3.5">
        <h2 className="text-[14px] font-semibold text-[#18181b]">
          3. Subscription &amp; Payment Webhook Simulator
        </h2>
        <p className="mt-0.5 text-[12px] text-[#52525b]">
          Creates a PENDING order via{" "}
          <code className="font-mono text-[11px]">POST /api/subscribe</code>{" "}
          (quota stays unchanged while PENDING), then runs server-side signed
          webhooks through the real HMAC verification and idempotency logic.
        </p>
      </div>

      <div className="space-y-5 p-5">
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-[220px] space-y-1.5">
            <label
              htmlFor="sub-provider"
              className="block text-[12px] font-medium text-[#18181b]"
            >
              Provider
            </label>
            <select
              id="sub-provider"
              value={effectiveProviderId}
              onChange={(e) => setSelectedProviderId(e.target.value)}
              className="w-full rounded-[5px] border border-[#d4d4d8] bg-white px-3 py-1.5 text-[13px] text-[#18181b] focus:border-[#0f5c5c] focus:outline-none"
            >
              {providers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({shortProviderCode(p.code)} — {p.leadsUsedInPeriod}/
                  {p.monthlyQuota} used)
                </option>
              ))}
            </select>
          </div>
          <button
            type="button"
            disabled={creating || !effectiveProviderId}
            onClick={() => void createOrder()}
            className="inline-flex items-center gap-1.5 rounded-[5px] bg-[#0f5c5c] px-3.5 py-1.5 text-[13px] font-medium text-white transition-colors hover:bg-[#0d4a4a] disabled:opacity-60"
          >
            {creating ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2} />
            ) : (
              <PlusCircle className="h-3.5 w-3.5" strokeWidth={1.75} />
            )}
            Create Pending Subscription
          </button>
          <span className="text-[11px] text-[#71717a]">
            Quota resets only after a verified <code className="font-mono">payment.succeeded</code> webhook.
          </span>
        </div>

        {lastBanner && (
          <div
            role="status"
            className="rounded-[5px] border border-[#e4e4e7] bg-[#fafaf9] px-4 py-3 text-[12px]"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-[11px] font-semibold text-[#18181b]">
                  HTTP {lastBanner.httpStatus}
                </span>
                <StatusBadge
                  label={lastBanner.status}
                  tone={
                    lastBanner.status === "PROCESSED"
                      ? "emerald"
                      : lastBanner.status === "DUPLICATE_IGNORED"
                        ? "amber"
                        : "red"
                  }
                />
                <span className="font-mono text-[11px] text-[#52525b]">
                  duplicate={String(lastBanner.duplicate)}
                </span>
                <span className="font-mono text-[11px] text-[#52525b]">
                  quotaReset={String(lastBanner.quotaReset)}
                </span>
                {lastBanner.eventId && (
                  <span className="font-mono text-[11px] text-[#71717a]">
                    eventId={lastBanner.eventId}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => setLastBanner(null)}
                className="text-[11px] font-medium text-[#71717a] hover:text-[#18181b]"
              >
                Clear
              </button>
            </div>
            {lastBanner.error && (
              <p className="mt-1.5 flex items-center gap-1.5 text-red-800">
                <ShieldAlert className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                {lastBanner.error}
              </p>
            )}
          </div>
        )}

        <div className="space-y-2">
          <h3 className="text-[12px] font-semibold uppercase tracking-[0.04em] text-[#52525b]">
            Recent Subscription Orders ({payments.length})
          </h3>
          {payments.length === 0 ? (
            <div className="rounded-[5px] border border-[#e4e4e7] px-4 py-5 text-center text-[12px] text-[#71717a]">
              No subscription orders yet. Create a pending subscription above.
            </div>
          ) : (
            <div className="overflow-x-auto rounded-[5px] border border-[#e4e4e7]">
              <table className="w-full min-w-[780px] border-collapse text-left text-[12px]">
                <thead>
                  <tr className="border-b border-[#e4e4e7] bg-[#f3f3f1] text-[10px] font-medium uppercase tracking-[0.04em] text-[#52525b]">
                    <th className="px-3 py-2">Order ID</th>
                    <th className="px-3 py-2">Provider</th>
                    <th className="px-3 py-2 text-right">Amount</th>
                    <th className="px-3 py-2">Status</th>
                    <th className="px-3 py-2">Simulate webhook</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#ececea]">
                  {payments.map((pay) => (
                    <tr key={pay.id} className="hover:bg-[#fafaf9]">
                      <td className="px-3 py-2.5 font-mono text-[11px] text-[#18181b]">
                        {pay.orderId}
                      </td>
                      <td className="px-3 py-2.5 text-[#3f3f46]">
                        {pay.provider?.name ?? pay.providerId}
                        {pay.provider?.code && (
                          <span className="ml-1.5 font-mono text-[10px] text-[#71717a]">
                            {shortProviderCode(pay.provider.code)}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[#18181b]">
                        {formatCurrency(pay.amount, pay.currency)}
                      </td>
                      <td className="px-3 py-2.5">
                        <PaymentStatusBadge status={pay.status} />
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            disabled={busyKey !== null}
                            onClick={() =>
                              void simulateWebhook(pay, "valid_success")
                            }
                            className="rounded-[4px] border border-emerald-300 bg-emerald-50/70 px-2 py-1 text-[11px] font-medium text-emerald-900 hover:bg-emerald-100 disabled:opacity-50"
                          >
                            Simulate Successful Payment
                          </button>
                          <button
                            type="button"
                            disabled={busyKey !== null}
                            onClick={() =>
                              void simulateWebhook(pay, "failed_payment")
                            }
                            className="rounded-[4px] border border-[#d4d4d8] bg-white px-2 py-1 text-[11px] font-medium text-[#3f3f46] hover:bg-[#f3f3f1] disabled:opacity-50"
                          >
                            Simulate Failed Payment
                          </button>
                          <button
                            type="button"
                            disabled={busyKey !== null}
                            onClick={() =>
                              void simulateWebhook(pay, "duplicate_event")
                            }
                            className="rounded-[4px] border border-amber-300 bg-amber-50/70 px-2 py-1 text-[11px] font-medium text-amber-900 hover:bg-amber-100 disabled:opacity-50"
                          >
                            Trigger Duplicate Webhook
                          </button>
                          <button
                            type="button"
                            disabled={busyKey !== null}
                            onClick={() =>
                              void simulateWebhook(pay, "invalid_signature")
                            }
                            className="rounded-[4px] border border-red-300 bg-red-50/70 px-2 py-1 text-[11px] font-medium text-red-900 hover:bg-red-100 disabled:opacity-50"
                          >
                            Test Invalid Signature
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="space-y-2">
          <h3 className="text-[12px] font-semibold uppercase tracking-[0.04em] text-[#52525b]">
            Webhook Event Audit History ({webhookEvents.length})
          </h3>
          {webhookEvents.length === 0 ? (
            <div className="rounded-[5px] border border-[#e4e4e7] px-4 py-5 text-center text-[12px] text-[#71717a]">
              No webhook events recorded yet.
            </div>
          ) : (
            <div className="overflow-x-auto rounded-[5px] border border-[#e4e4e7]">
              <table className="w-full min-w-[840px] border-collapse text-left text-[11px]">
                <thead>
                  <tr className="border-b border-[#e4e4e7] bg-[#f3f3f1] text-[10px] font-medium uppercase tracking-[0.04em] text-[#52525b]">
                    <th className="px-3 py-2">Timestamp</th>
                    <th className="px-3 py-2">Event ID</th>
                    <th className="px-3 py-2">Order ID</th>
                    <th className="px-3 py-2">Type</th>
                    <th className="px-3 py-2">Signature</th>
                    <th className="px-3 py-2">Processed</th>
                    <th className="px-3 py-2">Status</th>
                    <th className="px-3 py-2">Error / Note</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#ececea]">
                  {webhookEvents.map((ev) => (
                    <tr key={ev.id} className="hover:bg-[#fafaf9]">
                      <td className="whitespace-nowrap px-3 py-2 font-mono tabular-nums text-[#71717a]">
                        {formatDate(ev.createdAt)}
                      </td>
                      <td className="max-w-[160px] truncate px-3 py-2 font-mono text-[#18181b]" title={ev.eventId}>
                        {ev.eventId}
                      </td>
                      <td className="max-w-[150px] truncate px-3 py-2 font-mono text-[#52525b]" title={ev.orderId ?? undefined}>
                        {ev.orderId ?? "—"}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 font-mono text-[#3f3f46]">
                        {ev.eventType}
                      </td>
                      <td className="px-3 py-2">
                        <StatusBadge
                          label={ev.signatureValid ? "Valid" : "Invalid"}
                          tone={ev.signatureValid ? "emerald" : "red"}
                          dot={false}
                        />
                      </td>
                      <td className="px-3 py-2 font-mono text-[#52525b]">
                        {ev.processed ? "yes" : "no"}
                      </td>
                      <td className="px-3 py-2">
                        <WebhookStatusBadge status={ev.status} />
                      </td>
                      <td className="max-w-[220px] truncate px-3 py-2 text-[#52525b]" title={ev.errorMessage ?? undefined}>
                        {ev.errorMessage ?? "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
