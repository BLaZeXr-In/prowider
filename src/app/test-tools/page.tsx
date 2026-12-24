"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Loader2, Lock, LogOut, RefreshCw } from "lucide-react";
import { cn, formatDate } from "@/lib/utils";
import {
  FALLBACK_SERVICES,
  shortProviderCode,
  shortServiceCode,
  type ProviderSummary,
  type ServiceItem,
  type SubscriptionPaymentRecord,
  type WebhookEventRecord,
} from "@/components/types";
import {
  StatusBadge,
  SubscriptionBadge,
} from "@/components/status-badge";
import { BulkLeadsPanel } from "@/components/test-tools/bulk-leads-panel";
import { WebhookSimulatorPanel } from "@/components/test-tools/webhook-simulator-panel";
import {
  PendingRetryPanel,
  type FailedNotificationItem,
  type PendingLeadItem,
} from "@/components/test-tools/pending-retry-panel";

interface LogEntry {
  id: string;
  time: string;
  action: string;
  httpStatus: number;
  message: string;
  ok: boolean;
}

export default function TestToolsPage() {
  const [authChecked, setAuthChecked] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);
  const [tokenInput, setTokenInput] = useState("");
  const [authError, setAuthError] = useState<string | null>(null);
  const [signingIn, setSigningIn] = useState(false);

  const [services, setServices] = useState<ServiceItem[]>(FALLBACK_SERVICES);
  const [providers, setProviders] = useState<ProviderSummary[]>([]);
  const [payments, setPayments] = useState<SubscriptionPaymentRecord[]>([]);
  const [webhookEvents, setWebhookEvents] = useState<WebhookEventRecord[]>([]);
  const [pendingLeads, setPendingLeads] = useState<PendingLeadItem[]>([]);
  const [failedNotifications, setFailedNotifications] = useState<
    FailedNotificationItem[]
  >([]);

  const [refreshing, setRefreshing] = useState(false);
  const [togglingProviderId, setTogglingProviderId] = useState<string | null>(
    null
  );
  const [logs, setLogs] = useState<LogEntry[]>([]);

  const addLog = useCallback(
    (action: string, httpStatus: number, message: string, ok: boolean) => {
      setLogs((prev) =>
        [
          {
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            time: new Date().toISOString(),
            action,
            httpStatus,
            message,
            ok,
          },
          ...prev,
        ].slice(0, 40)
      );
    },
    []
  );

  const loadAllData = useCallback(async () => {
    setRefreshing(true);
    try {
      const [svcRes, provRes, payRes, pendRes] = await Promise.all([
        fetch("/api/services", { cache: "no-store" }),
        fetch("/api/providers?includeLeads=false", { cache: "no-store" }),
        fetch("/api/test/payments", { cache: "no-store" }),
        fetch("/api/test/pending", { cache: "no-store" }),
      ]);

      if (payRes.status === 401 || pendRes.status === 401) {
        setAuthenticated(false);
        return;
      }

      if (svcRes.ok) {
        const svcData = await svcRes.json();
        const list = Array.isArray(svcData)
          ? svcData
          : Array.isArray(svcData.items)
            ? svcData.items
            : Array.isArray(svcData.services)
              ? svcData.services
              : [];
        if (list.length > 0) setServices(list);
      }

      if (provRes.ok) {
        const provData = await provRes.json();
        const list = Array.isArray(provData)
          ? provData
          : Array.isArray(provData.items)
            ? provData.items
            : Array.isArray(provData.providers)
              ? provData.providers
              : [];
        setProviders(list);
      }

      if (payRes.ok) {
        const payData = await payRes.json();
        setPayments(
          Array.isArray(payData.payments)
            ? payData.payments
            : Array.isArray(payData.orders)
              ? payData.orders
              : []
        );
        setWebhookEvents(
          Array.isArray(payData.webhookEvents)
            ? payData.webhookEvents
            : Array.isArray(payData.events)
              ? payData.events
              : []
        );
      }

      if (pendRes.ok) {
        const pendData = await pendRes.json();
        setPendingLeads(
          Array.isArray(pendData.pendingLeads)
            ? pendData.pendingLeads
            : Array.isArray(pendData.leads)
              ? pendData.leads
              : []
        );
        setFailedNotifications(
          Array.isArray(pendData.failedNotifications)
            ? pendData.failedNotifications
            : Array.isArray(pendData.assignments)
              ? pendData.assignments
              : []
        );
      }
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    const checkAuth = async () => {
      try {
        const res = await fetch("/api/test-auth/status", { cache: "no-store" });
        const data = await res.json().catch(() => ({}));
        const isAuthed = Boolean(data.authenticated);
        setAuthenticated(isAuthed);
        if (isAuthed) {
          void loadAllData();
        }
      } catch {
        setAuthenticated(false);
      } finally {
        setAuthChecked(true);
      }
    };
    void checkAuth();
  }, [loadAllData]);

  const handleLogin = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setAuthError(null);
    if (!tokenInput.trim()) {
      setAuthError("Enter the admin test token.");
      return;
    }

    setSigningIn(true);
    try {
      const res = await fetch("/api/test-auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: tokenInput }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setAuthError(body.error || "Invalid token.");
        return;
      }
      setTokenInput("");
      setAuthenticated(true);
      addLog("Sign in", res.status, "Admin session established.", true);
      void loadAllData();
    } catch {
      setAuthError("Network error while signing in.");
    } finally {
      setSigningIn(false);
    }
  };

  const handleLogout = async () => {
    try {
      await fetch("/api/test-auth/logout", { method: "POST" });
    } finally {
      setAuthenticated(false);
      setLogs([]);
    }
  };

  const toggleProviderActive = async (provider: ProviderSummary) => {
    setTogglingProviderId(provider.id);
    try {
      const nextActive = !provider.isActive;
      const res = await fetch(
        `/api/providers/${encodeURIComponent(provider.id)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ isActive: nextActive }),
        }
      );
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        addLog(
          `Toggle ${shortProviderCode(provider.code)}`,
          res.status,
          body.error || "Failed to update provider status.",
          false
        );
        return;
      }
      addLog(
        `Toggle ${shortProviderCode(provider.code)}`,
        res.status,
        `${provider.name} is now ${nextActive ? "ACTIVE" : "INACTIVE"}.`,
        true
      );
      void loadAllData();
    } catch {
      addLog(
        `Toggle ${shortProviderCode(provider.code)}`,
        0,
        "Network error updating provider.",
        false
      );
    } finally {
      setTogglingProviderId(null);
    }
  };

  if (!authChecked) {
    return (
      <div className="mx-auto max-w-[420px] py-16 text-center text-[13px] text-[#71717a]">
        Checking session...
      </div>
    );
  }

  if (!authenticated) {
    return (
      <div className="mx-auto max-w-[420px] py-10">
        <div className="overflow-hidden rounded-[6px] border border-[#e4e4e7] bg-white">
          <div className="border-b border-[#e4e4e7] bg-[#fafaf9] px-5 py-4">
            <div className="flex items-center gap-2 text-[#18181b]">
              <Lock className="h-4 w-4 text-[#0f5c5c]" strokeWidth={1.75} />
              <h1 className="text-[16px] font-semibold tracking-[-0.015em]">
                Test Tools Sign In
              </h1>
            </div>
            <p className="mt-1 text-[12px] text-[#52525b]">
              This workbench modifies provider state, simulates webhooks, and
              creates test leads. Enter the configured admin test token to
              continue.
            </p>
          </div>

          <form onSubmit={handleLogin} className="space-y-4 p-5">
            {authError && (
              <div
                role="alert"
                className="rounded-[5px] border border-red-200 bg-red-50/80 px-3 py-2 text-[12px] text-red-900"
              >
                {authError}
              </div>
            )}

            <div className="space-y-1.5">
              <label
                htmlFor="admin-token"
                className="block text-[12px] font-medium text-[#18181b]"
              >
                Admin Test Token
              </label>
              <input
                id="admin-token"
                type="password"
                autoComplete="current-password"
                value={tokenInput}
                onChange={(e) => setTokenInput(e.target.value)}
                placeholder="Enter ADMIN_TEST_TOKEN"
                className="w-full rounded-[5px] border border-[#d4d4d8] bg-white px-3 py-2 font-mono text-[13px] text-[#18181b] placeholder:font-sans placeholder:text-[#a1a1aa] focus:border-[#0f5c5c] focus:outline-none focus:ring-1 focus:ring-[#0f5c5c]"
              />
            </div>

            <button
              type="submit"
              disabled={signingIn}
              className="inline-flex w-full items-center justify-center gap-2 rounded-[5px] bg-[#0f5c5c] px-4 py-2 text-[13px] font-medium text-white transition-colors hover:bg-[#0d4a4a] disabled:opacity-60"
            >
              {signingIn && (
                <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2} />
              )}
              {signingIn ? "Verifying..." : "Unlock Test Tools"}
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <header className="flex flex-col gap-3 border-b border-[#e4e4e7] pb-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-[#18181b]">
            Test Tools Workbench
          </h1>
          <p className="mt-1 text-[13px] text-[#52525b]">
            Protected operational controls for concurrency bursts, provider
            availability toggles, webhook simulations, and retry queues.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={refreshing}
            onClick={() => void loadAllData()}
            className="inline-flex items-center gap-1.5 rounded-[5px] border border-[#d4d4d8] bg-white px-3 py-1.5 text-[12px] font-medium text-[#18181b] hover:bg-[#f3f3f1] disabled:opacity-60"
          >
            <RefreshCw
              className={cn("h-3.5 w-3.5", refreshing && "animate-spin")}
              strokeWidth={1.75}
            />
            Reload State
          </button>
          <button
            type="button"
            onClick={() => void handleLogout()}
            className="inline-flex items-center gap-1.5 rounded-[5px] border border-[#d4d4d8] bg-white px-3 py-1.5 text-[12px] font-medium text-[#52525b] hover:bg-[#f3f3f1] hover:text-[#18181b]"
          >
            <LogOut className="h-3.5 w-3.5" strokeWidth={1.75} />
            Sign Out
          </button>
        </div>
      </header>

      <BulkLeadsPanel
        services={services}
        onLog={addLog}
        onDataChanged={() => void loadAllData()}
      />

      <section className="overflow-hidden rounded-[6px] border border-[#e4e4e7] bg-white">
        <div className="border-b border-[#e4e4e7] bg-[#fafaf9] px-5 py-3.5">
          <h2 className="text-[14px] font-semibold text-[#18181b]">
            2. Provider Quotas &amp; Status Controls
          </h2>
          <p className="mt-0.5 text-[12px] text-[#52525b]">
            Toggle any provider inactive to verify that leads requiring a
            mandatory provider (e.g. P1 on S1/S3 or P5 on S2) are saved safely
            as <code className="font-mono text-[11px]">PENDING_ALLOCATION</code>{" "}
            without partial assignments.
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[780px] border-collapse text-left text-[12px]">
            <thead>
              <tr className="border-b border-[#e4e4e7] bg-[#f3f3f1] text-[10px] font-medium uppercase tracking-[0.04em] text-[#52525b]">
                <th className="px-4 py-2">Provider</th>
                <th className="px-3 py-2">Services</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2">Subscription</th>
                <th className="px-3 py-2 text-right">Period Used</th>
                <th className="px-3 py-2 text-right">Remaining</th>
                <th className="px-3 py-2 text-right">All-Time</th>
                <th className="px-4 py-2 text-right">Toggle Active</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#ececea]">
              {providers.map((p) => {
                const remaining =
                  typeof p.remainingQuota === "number"
                    ? p.remainingQuota
                    : Math.max(0, p.monthlyQuota - p.leadsUsedInPeriod);
                return (
                  <tr key={p.id} className="hover:bg-[#fafaf9]">
                    <td className="px-4 py-2.5 font-medium text-[#18181b]">
                      {p.name}
                      <span className="ml-2 font-mono text-[11px] font-normal text-[#71717a]">
                        {shortProviderCode(p.code)}
                      </span>
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="flex flex-wrap gap-1">
                        {p.services.map((s) => (
                          <span
                            key={s.code}
                            className={cn(
                              "rounded-[3px] border px-1.5 py-0.5 font-mono text-[10px]",
                              s.isMandatory
                                ? "border-[#bfd8d8] bg-[#edf5f5] font-medium text-[#0f5c5c]"
                                : "border-[#e4e4e7] bg-[#f4f4f5] text-[#52525b]"
                            )}
                          >
                            {shortServiceCode(s.code)}
                            {s.isMandatory ? " M" : ""}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="px-3 py-2.5">
                      <StatusBadge
                        label={p.isActive ? "Active" : "Inactive"}
                        tone={p.isActive ? "emerald" : "red"}
                      />
                    </td>
                    <td className="px-3 py-2.5">
                      <SubscriptionBadge status={p.subscriptionStatus} />
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[#18181b]">
                      {p.leadsUsedInPeriod} / {p.monthlyQuota}
                    </td>
                    <td
                      className={cn(
                        "px-3 py-2.5 text-right font-mono font-medium tabular-nums",
                        remaining === 0 ? "text-red-700" : "text-[#0f5c5c]"
                      )}
                    >
                      {remaining}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[#52525b]">
                      {p.totalLeadsReceived}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <button
                        type="button"
                        disabled={togglingProviderId === p.id}
                        onClick={() => void toggleProviderActive(p)}
                        className={cn(
                          "inline-flex items-center gap-1 rounded-[4px] border px-2.5 py-1 text-[11px] font-medium transition-colors disabled:opacity-50",
                          p.isActive
                            ? "border-red-200 bg-white text-red-800 hover:bg-red-50"
                            : "border-emerald-300 bg-emerald-50/70 text-emerald-900 hover:bg-emerald-100"
                        )}
                      >
                        {togglingProviderId === p.id && (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        )}
                        {p.isActive ? "Set Inactive" : "Set Active"}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <WebhookSimulatorPanel
        providers={providers}
        payments={payments}
        webhookEvents={webhookEvents}
        onLog={addLog}
        onDataChanged={() => void loadAllData()}
      />

      <PendingRetryPanel
        pendingLeads={pendingLeads}
        failedNotifications={failedNotifications}
        onLog={addLog}
        onDataChanged={() => void loadAllData()}
      />

      <section className="overflow-hidden rounded-[6px] border border-[#e4e4e7] bg-white">
        <div className="flex items-center justify-between border-b border-[#e4e4e7] bg-[#fafaf9] px-5 py-3">
          <h2 className="text-[14px] font-semibold text-[#18181b]">
            5. Operation Log
          </h2>
          {logs.length > 0 && (
            <button
              type="button"
              onClick={() => setLogs([])}
              className="text-[11px] font-medium text-[#71717a] hover:text-[#18181b]"
            >
              Clear log
            </button>
          )}
        </div>
        {logs.length === 0 ? (
          <div className="px-5 py-5 text-center text-[12px] text-[#71717a]">
            Actions triggered in this session will appear here with HTTP status
            codes and results.
          </div>
        ) : (
          <div className="divide-y divide-[#ececea]">
            {logs.map((entry) => (
              <div
                key={entry.id}
                className="flex flex-col gap-1 px-5 py-2.5 text-[12px] sm:flex-row sm:items-center sm:gap-3"
              >
                <span className="shrink-0 font-mono text-[11px] tabular-nums text-[#71717a]">
                  {formatDate(entry.time)}
                </span>
                <span
                  className={cn(
                    "w-fit shrink-0 rounded-[3px] border px-1.5 py-0.5 font-mono text-[10px] font-medium",
                    entry.ok
                      ? "border-emerald-200 bg-emerald-50/70 text-emerald-800"
                      : "border-red-200 bg-red-50/80 text-red-800"
                  )}
                >
                  HTTP {entry.httpStatus || "ERR"}
                </span>
                <span className="shrink-0 font-medium text-[#18181b]">
                  {entry.action}
                </span>
                <span className="min-w-0 flex-1 text-[#52525b]">
                  {entry.message}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
