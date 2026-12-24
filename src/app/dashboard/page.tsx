"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { RefreshCw, Search, X } from "lucide-react";
import { cn, formatDate } from "@/lib/utils";
import {
  FALLBACK_SERVICES,
  shortProviderCode,
  type ProviderSummary,
  type RealtimeEventPayload,
  type ServiceItem,
} from "@/components/types";
import { ProviderSection } from "@/components/provider-section";
import { useRealtimeEvents } from "@/components/use-realtime-events";

export default function DashboardPage() {
  const [providers, setProviders] = useState<ProviderSummary[]>([]);
  const [services, setServices] = useState<ServiceItem[]>(FALLBACK_SERVICES);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [globalSearchInput, setGlobalSearchInput] = useState("");
  const [globalSearch, setGlobalSearch] = useState("");
  const [globalServiceCode, setGlobalServiceCode] = useState("");

  const [refreshTick, setRefreshTick] = useState(0);
  const [highlightToken, setHighlightToken] = useState(0);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);

  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      setGlobalSearch(globalSearchInput.trim());
    }, 260);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [globalSearchInput]);

  const loadServices = useCallback(async () => {
    try {
      const res = await fetch("/api/services", { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      const items: ServiceItem[] = Array.isArray(data)
        ? data
        : Array.isArray(data.items)
          ? data.items
          : Array.isArray(data.services)
            ? data.services
            : [];
      if (items.length > 0) setServices(items);
    } catch {
      // Keep fallback service labels.
    }
  }, []);

  const loadProviders = useCallback(
    async (opts?: { silent?: boolean; triggerLeadRefresh?: boolean; markFresh?: boolean }) => {
      if (!opts?.silent) setRefreshing(true);
      try {
        const res = await fetch(
          "/api/providers?includeLeads=false",
          { cache: "no-store" }
        );
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const data = await res.json();
        const items: ProviderSummary[] = Array.isArray(data)
          ? data
          : Array.isArray(data.providers)
            ? data.providers
            : Array.isArray(data.items)
              ? data.items
              : [];
        setProviders(items);
        setError(null);
        setLastSyncedAt(new Date().toISOString());
        if (opts?.markFresh) {
          setHighlightToken((t) => t + 1);
        }
        if (opts?.triggerLeadRefresh) {
          setRefreshTick((t) => t + 1);
        }
      } catch (err) {
        setError(
          err instanceof Error
            ? `Could not load providers (${err.message}).`
            : "Could not load providers."
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    []
  );

  useEffect(() => {
    void loadServices();
    void loadProviders();
  }, [loadServices, loadProviders]);

  const handleRealtimeEvent = useCallback(
    (evt: RealtimeEventPayload) => {
      const leadArrival =
        evt.type === "LEAD_CREATED" ||
        evt.type === "LEAD_ALLOCATED" ||
        evt.type === "LEAD_RETRY_ALLOCATED";
      void loadProviders({
        silent: true,
        triggerLeadRefresh: true,
        markFresh: leadArrival,
      });
    },
    [loadProviders]
  );

  const handlePollTick = useCallback(() => {
    void loadProviders({
      silent: true,
      triggerLeadRefresh: true,
      markFresh: true,
    });
  }, [loadProviders]);

  const { connectionMode, lastEventAt, lastEventType } = useRealtimeEvents({
    enabled: true,
    pollIntervalMs: 5000,
    onEvent: handleRealtimeEvent,
    onPollTick: handlePollTick,
  });

  const stats = useMemo(() => {
    const activeCount = providers.filter((p) => p.isActive).length;
    const totalQuota = providers.reduce((sum, p) => sum + p.monthlyQuota, 0);
    const totalUsed = providers.reduce((sum, p) => sum + p.leadsUsedInPeriod, 0);
    const totalRemaining = providers.reduce(
      (sum, p) =>
        sum +
        (typeof p.remainingQuota === "number"
          ? p.remainingQuota
          : Math.max(0, p.monthlyQuota - p.leadsUsedInPeriod)),
      0
    );
    const totalAssignedAllTime = providers.reduce(
      (sum, p) => sum + p.totalLeadsReceived,
      0
    );
    return {
      activeCount,
      totalCount: providers.length,
      totalQuota,
      totalUsed,
      totalRemaining,
      totalAssignedAllTime,
    };
  }, [providers]);

  const liveBadgeLabel =
    connectionMode === "sse"
      ? "Live (SSE)"
      : connectionMode === "polling"
        ? "Polling (5s)"
        : "Connecting...";

  const liveDotClass =
    connectionMode === "sse"
      ? "bg-emerald-500 live-dot-pulse"
      : connectionMode === "polling"
        ? "bg-amber-500"
        : "bg-[#a1a1aa]";

  return (
    <div className="space-y-5">
      <header className="flex flex-col gap-3 border-b border-[#e4e4e7] pb-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-[#18181b]">
            Provider Dashboard
          </h1>
          <p className="mt-1 text-[13px] text-[#52525b]">
            Real-time view of all 8 providers, monthly lead quotas, and
            assigned enquiries.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div
            className="inline-flex items-center gap-2 rounded-[5px] border border-[#e4e4e7] bg-white px-2.5 py-1.5 text-[12px] text-[#3f3f46]"
            title={
              lastEventType
                ? `Last event: ${lastEventType}`
                : "Watching for real-time updates"
            }
          >
            <span
              aria-hidden="true"
              className={cn("h-2 w-2 rounded-full", liveDotClass)}
            />
            <span className="font-medium">{liveBadgeLabel}</span>
            {lastEventAt && (
              <span className="border-l border-[#e4e4e7] pl-2 font-mono text-[11px] tabular-nums text-[#71717a]">
                {formatDate(lastEventAt)}
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={() => void loadProviders({ triggerLeadRefresh: true })}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 rounded-[5px] border border-[#d4d4d8] bg-white px-3 py-1.5 text-[12px] font-medium text-[#18181b] transition-colors hover:bg-[#f3f3f1] disabled:opacity-60"
          >
            <RefreshCw
              className={cn("h-3.5 w-3.5", refreshing && "animate-spin")}
              strokeWidth={1.75}
            />
            Refresh
          </button>
        </div>
      </header>

      <section
        aria-label="Fleet summary"
        className="grid grid-cols-2 divide-x divide-[#ececea] overflow-hidden rounded-[6px] border border-[#e4e4e7] bg-white sm:grid-cols-4"
      >
        <div className="px-4 py-3">
          <div className="text-[11px] font-medium uppercase tracking-[0.04em] text-[#71717a]">
            Active Providers
          </div>
          <div className="mt-1 font-mono text-[18px] font-semibold tabular-nums text-[#18181b]">
            {stats.activeCount}
            <span className="text-[13px] font-normal text-[#71717a]">
              {" "}
              / {stats.totalCount || 8}
            </span>
          </div>
        </div>
        <div className="px-4 py-3">
          <div className="text-[11px] font-medium uppercase tracking-[0.04em] text-[#71717a]">
            Remaining Capacity
          </div>
          <div className="mt-1 font-mono text-[18px] font-semibold tabular-nums text-[#0f5c5c]">
            {stats.totalRemaining}
            <span className="text-[13px] font-normal text-[#71717a]">
              {" "}
              / {stats.totalQuota}
            </span>
          </div>
        </div>
        <div className="border-t border-[#ececea] px-4 py-3 sm:border-t-0">
          <div className="text-[11px] font-medium uppercase tracking-[0.04em] text-[#71717a]">
            Used This Period
          </div>
          <div className="mt-1 font-mono text-[18px] font-semibold tabular-nums text-[#18181b]">
            {stats.totalUsed}
          </div>
        </div>
        <div className="border-t border-[#ececea] px-4 py-3 sm:border-t-0">
          <div className="text-[11px] font-medium uppercase tracking-[0.04em] text-[#71717a]">
            All-Time Assignments
          </div>
          <div className="mt-1 font-mono text-[18px] font-semibold tabular-nums text-[#18181b]">
            {stats.totalAssignedAllTime}
          </div>
        </div>
      </section>

      <section
        aria-label="Global filters"
        className="flex flex-col gap-3 rounded-[6px] border border-[#e4e4e7] bg-white p-3.5 lg:flex-row lg:items-center lg:justify-between"
      >
        <div className="flex flex-1 flex-col gap-2.5 sm:flex-row sm:items-center">
          <div className="relative flex-1 sm:max-w-[320px]">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#71717a]"
              strokeWidth={1.75}
            />
            <input
              type="text"
              value={globalSearchInput}
              onChange={(e) => setGlobalSearchInput(e.target.value)}
              placeholder="Search customer, mobile, city, or description..."
              aria-label="Global lead search"
              className="w-full rounded-[5px] border border-[#d4d4d8] bg-white py-1.5 pl-8 pr-3 text-[13px] text-[#18181b] placeholder:text-[#a1a1aa] focus:border-[#0f5c5c] focus:outline-none"
            />
          </div>

          <select
            value={globalServiceCode}
            onChange={(e) => setGlobalServiceCode(e.target.value)}
            aria-label="Global service filter"
            className="rounded-[5px] border border-[#d4d4d8] bg-white px-3 py-1.5 text-[13px] text-[#18181b] focus:border-[#0f5c5c] focus:outline-none"
          >
            <option value="">All services</option>
            {services.map((svc) => (
              <option key={svc.code} value={svc.code}>
                {svc.name}
              </option>
            ))}
          </select>

          {(globalSearchInput || globalServiceCode) && (
            <button
              type="button"
              onClick={() => {
                setGlobalSearchInput("");
                setGlobalSearch("");
                setGlobalServiceCode("");
              }}
              className="inline-flex items-center gap-1 self-start rounded-[4px] px-2 py-1 text-[12px] font-medium text-[#52525b] hover:bg-[#f3f3f1] hover:text-[#18181b] sm:self-auto"
            >
              <X className="h-3.5 w-3.5" strokeWidth={1.75} />
              Reset filters
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-[11px] font-medium uppercase tracking-[0.04em] text-[#71717a]">
            Jump:
          </span>
          {providers.map((p) => (
            <a
              key={p.code}
              href={`#${p.code}`}
              className={cn(
                "inline-flex items-center gap-1 rounded-[4px] border px-2 py-1 font-mono text-[11px] font-medium transition-colors hover:border-[#0f5c5c] hover:text-[#0f5c5c]",
                p.isActive
                  ? "border-[#e4e4e7] bg-[#fafaf9] text-[#3f3f46]"
                  : "border-red-200 bg-red-50/70 text-red-800"
              )}
              title={`${p.name} (${p.leadsUsedInPeriod}/${p.monthlyQuota} used)`}
            >
              <span
                aria-hidden="true"
                className={cn(
                  "h-1.5 w-1.5 rounded-full",
                  p.isActive ? "bg-emerald-500" : "bg-red-500"
                )}
              />
              {shortProviderCode(p.code)}
            </a>
          ))}
        </div>
      </section>

      {error && (
        <div
          role="alert"
          className="rounded-[6px] border border-red-200 bg-red-50/80 px-4 py-3 text-[13px] text-red-900"
        >
          {error} Check that PostgreSQL is configured and seeded.
        </div>
      )}

      {loading ? (
        <div className="rounded-[6px] border border-[#e4e4e7] bg-white px-5 py-10 text-center text-[13px] text-[#71717a]">
          Loading providers and lead allocations...
        </div>
      ) : providers.length === 0 ? (
        <div className="rounded-[6px] border border-[#e4e4e7] bg-white px-5 py-10 text-center text-[13px] text-[#71717a]">
          No providers found. Run <code className="font-mono">npm run db:setup</code>{" "}
          to seed Providers 1–8.
        </div>
      ) : (
        <div className="space-y-4">
          {providers.map((provider) => (
            <ProviderSection
              key={provider.id}
              provider={provider}
              services={services}
              globalSearch={globalSearch}
              globalServiceCode={globalServiceCode}
              refreshTick={refreshTick}
              highlightToken={highlightToken}
            />
          ))}
        </div>
      )}

      {lastSyncedAt && (
        <p className="text-right font-mono text-[11px] text-[#71717a]">
          Last synced: {formatDate(lastSyncedAt)}
        </p>
      )}
    </div>
  );
}
