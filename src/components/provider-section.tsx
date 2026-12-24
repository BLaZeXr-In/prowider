"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Search, X } from "lucide-react";
import { cn, formatDate } from "@/lib/utils";
import {
  shortProviderCode,
  shortServiceCode,
  type ProviderLeadItem,
  type ProviderSummary,
  type ServiceItem,
} from "@/components/types";
import {
  NotificationBadge,
  QuotaBar,
  RoleBadge,
  StatusBadge,
  SubscriptionBadge,
} from "@/components/status-badge";

const PAGE_SIZE = 5;

interface ProviderSectionProps {
  provider: ProviderSummary;
  services: ServiceItem[];
  globalSearch: string;
  globalServiceCode: string;
  refreshTick: number;
  highlightToken: number;
}

export function ProviderSection({
  provider,
  services,
  globalSearch,
  globalServiceCode,
  refreshTick,
  highlightToken,
}: ProviderSectionProps) {
  const [localSearch, setLocalSearch] = useState("");
  const [localServiceOverride, setLocalServiceOverride] = useState<string>("");
  const [page, setPage] = useState(1);

  const [items, setItems] = useState<ProviderLeadItem[]>(
    provider.leads?.items ?? []
  );
  const [total, setTotal] = useState<number>(
    provider.leads?.total ?? provider.totalLeadsReceived ?? 0
  );
  const [totalPages, setTotalPages] = useState<number>(
    provider.leads?.totalPages ?? 1
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const [freshIds, setFreshIds] = useState<Set<string>>(new Set());

  const prevIdsRef = useRef<Set<string>>(
    new Set((provider.leads?.items ?? []).map((l) => l.assignmentId))
  );
  const hasLoadedOnceRef = useRef(Boolean(provider.leads));
  const lastHighlightTokenRef = useRef(highlightToken);
  const prevGlobalSearchRef = useRef(globalSearch);
  const prevGlobalServiceRef = useRef(globalServiceCode);
  const [debouncedLocalSearch, setDebouncedLocalSearch] = useState("");

  useEffect(() => {
    const t = setTimeout(() => setDebouncedLocalSearch(localSearch.trim()), 250);
    return () => clearTimeout(t);
  }, [localSearch]);

  // Reset to page 1 when global filters change.
  useEffect(() => {
    if (
      prevGlobalSearchRef.current !== globalSearch ||
      prevGlobalServiceRef.current !== globalServiceCode
    ) {
      prevGlobalSearchRef.current = globalSearch;
      prevGlobalServiceRef.current = globalServiceCode;
      setPage(1);
    }
  }, [globalSearch, globalServiceCode]);

  const effectiveSearch = debouncedLocalSearch || globalSearch.trim();
  const effectiveService =
    localServiceOverride === "__ALL__"
      ? ""
      : localServiceOverride || globalServiceCode;

  const fetchLeads = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams();
        params.set("page", String(page));
        params.set("pageSize", String(PAGE_SIZE));
        if (effectiveSearch) params.set("search", effectiveSearch);
        if (effectiveService) params.set("serviceCode", effectiveService);

        const res = await fetch(
          `/api/providers/${encodeURIComponent(provider.id)}/leads?${params.toString()}`,
          { cache: "no-store", signal }
        );
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const data = await res.json();
        const nextItems: ProviderLeadItem[] = Array.isArray(data.items)
          ? data.items
          : [];
        const nextTotal =
          typeof data.total === "number" ? data.total : nextItems.length;
        const nextTotalPages =
          typeof data.totalPages === "number" && data.totalPages >= 1
            ? data.totalPages
            : Math.max(1, Math.ceil(nextTotal / PAGE_SIZE));

        // Detect newly arrived assignments only when highlightToken actually incremented.
        const isRealtimeIncrement =
          highlightToken > lastHighlightTokenRef.current;
        if (isRealtimeIncrement) {
          lastHighlightTokenRef.current = highlightToken;
        }
        if (hasLoadedOnceRef.current && isRealtimeIncrement) {
          const arrivals = nextItems
            .filter((item) => !prevIdsRef.current.has(item.assignmentId))
            .map((item) => item.assignmentId);
          if (arrivals.length > 0) {
            setFreshIds((prev) => {
              const merged = new Set(prev);
              for (const id of arrivals) merged.add(id);
              return merged;
            });
            setTimeout(() => {
              setFreshIds((prev) => {
                const next = new Set(prev);
                for (const id of arrivals) next.delete(id);
                return next;
              });
            }, 3400);
          }
        }

        prevIdsRef.current = new Set(nextItems.map((l) => l.assignmentId));
        hasLoadedOnceRef.current = true;
        setItems(nextItems);
        setTotal(nextTotal);
        setTotalPages(nextTotalPages);
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setError("Failed to load leads.");
      } finally {
        setLoading(false);
      }
    },
    [provider.id, page, effectiveSearch, effectiveService, highlightToken]
  );

  useEffect(() => {
    const controller = new AbortController();
    void fetchLeads(controller.signal);
    return () => controller.abort();
  }, [fetchLeads, refreshTick]);

  const toggleExpand = (assignmentId: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(assignmentId)) next.delete(assignmentId);
      else next.add(assignmentId);
      return next;
    });
  };

  const hasLocalOverride =
    localSearch.trim().length > 0 || localServiceOverride.length > 0;
  const remaining =
    typeof provider.remainingQuota === "number"
      ? provider.remainingQuota
      : Math.max(0, provider.monthlyQuota - provider.leadsUsedInPeriod);

  return (
    <section
      id={provider.code}
      className="scroll-mt-20 overflow-hidden rounded-[6px] border border-[#e4e4e7] bg-white"
    >
      <div className="border-b border-[#e4e4e7] bg-[#fafaf9] px-4 py-3.5 sm:px-5">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex h-6 items-center rounded-[4px] border border-[#d4d4d8] bg-white px-1.5 font-mono text-[11px] font-semibold text-[#18181b]">
                {shortProviderCode(provider.code)}
              </span>
              <h2 className="text-[15px] font-semibold text-[#18181b]">
                {provider.name}
              </h2>
              <StatusBadge
                label={provider.isActive ? "Active" : "Inactive"}
                tone={provider.isActive ? "emerald" : "red"}
              />
              <SubscriptionBadge status={provider.subscriptionStatus} />
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-[12px] text-[#52525b]">
              <span className="mr-0.5 text-[11px] uppercase tracking-[0.04em] text-[#71717a]">
                Services:
              </span>
              {provider.services.map((svc) => (
                <span
                  key={svc.code}
                  className={cn(
                    "inline-flex items-center gap-1 rounded-[4px] border px-1.5 py-0.5 text-[11px]",
                    svc.isMandatory
                      ? "border-[#bfd8d8] bg-[#edf5f5] font-medium text-[#0f5c5c]"
                      : "border-[#e4e4e7] bg-white text-[#3f3f46]"
                  )}
                  title={
                    svc.isMandatory
                      ? `${svc.name} — mandatory assignment`
                      : `${svc.name} — rotating pool`
                  }
                >
                  <span className="font-mono">{shortServiceCode(svc.code)}</span>
                  {svc.isMandatory && (
                    <span className="text-[10px] font-semibold uppercase tracking-[0.03em]">
                      Mandatory
                    </span>
                  )}
                </span>
              ))}
              {typeof provider.failedNotificationCount === "number" &&
                provider.failedNotificationCount > 0 && (
                  <StatusBadge
                    label={`${provider.failedNotificationCount} email failed`}
                    tone="amber"
                    className="ml-1"
                  />
                )}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-x-5 gap-y-2 sm:grid-cols-4 lg:w-auto lg:shrink-0">
            <div>
              <div className="text-[10px] font-medium uppercase tracking-[0.04em] text-[#71717a]">
                Quota
              </div>
              <div className="font-mono text-[14px] font-semibold tabular-nums text-[#18181b]">
                {provider.monthlyQuota}
              </div>
            </div>
            <div>
              <div className="text-[10px] font-medium uppercase tracking-[0.04em] text-[#71717a]">
                Used
              </div>
              <div className="font-mono text-[14px] font-semibold tabular-nums text-[#18181b]">
                {provider.leadsUsedInPeriod}
                <span className="text-[11px] font-normal text-[#71717a]">
                  {" "}
                  / {provider.monthlyQuota}
                </span>
              </div>
            </div>
            <div>
              <div className="text-[10px] font-medium uppercase tracking-[0.04em] text-[#71717a]">
                Remaining
              </div>
              <div
                className={cn(
                  "font-mono text-[14px] font-semibold tabular-nums",
                  remaining === 0 ? "text-red-700" : "text-[#0f5c5c]"
                )}
              >
                {remaining}
              </div>
            </div>
            <div>
              <div className="text-[10px] font-medium uppercase tracking-[0.04em] text-[#71717a]">
                All-time
              </div>
              <div className="font-mono text-[14px] font-semibold tabular-nums text-[#18181b]">
                {provider.totalLeadsReceived}
              </div>
            </div>
            <div className="col-span-2 pt-0.5 sm:col-span-4">
              <QuotaBar
                used={provider.leadsUsedInPeriod}
                quota={provider.monthlyQuota}
              />
            </div>
          </div>
        </div>

        <div className="mt-3 flex flex-col gap-2 border-t border-[#ececea] pt-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-1 flex-wrap items-center gap-2">
            <div className="relative min-w-[200px] flex-1 sm:max-w-[260px]">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#71717a]"
                strokeWidth={1.75}
              />
              <input
                type="text"
                value={localSearch}
                onChange={(e) => {
                  setLocalSearch(e.target.value);
                  setPage(1);
                }}
                placeholder={`Filter ${shortProviderCode(provider.code)} leads...`}
                aria-label={`Search leads for ${provider.name}`}
                className="w-full rounded-[4px] border border-[#d4d4d8] bg-white py-1.5 pl-8 pr-2.5 text-[12px] text-[#18181b] placeholder:text-[#a1a1aa] focus:border-[#0f5c5c] focus:outline-none"
              />
            </div>

            <select
              value={localServiceOverride}
              onChange={(e) => {
                setLocalServiceOverride(e.target.value);
                setPage(1);
              }}
              aria-label={`Filter service for ${provider.name}`}
              className="rounded-[4px] border border-[#d4d4d8] bg-white px-2.5 py-1.5 text-[12px] text-[#18181b] focus:border-[#0f5c5c] focus:outline-none"
            >
              <option value="">
                {globalServiceCode
                  ? `Service: ${shortServiceCode(globalServiceCode)} (global)`
                  : "Service: Inherit (All)"}
              </option>
              <option value="__ALL__">All services</option>
              {services.map((svc) => (
                <option key={svc.code} value={svc.code}>
                  {svc.name}
                </option>
              ))}
            </select>

            {hasLocalOverride && (
              <button
                type="button"
                onClick={() => {
                  setLocalSearch("");
                  setLocalServiceOverride("");
                  setPage(1);
                }}
                className="inline-flex items-center gap-1 rounded-[4px] px-2 py-1 text-[11px] font-medium text-[#52525b] hover:bg-[#e4e4e7]/60 hover:text-[#18181b]"
              >
                <X className="h-3 w-3" strokeWidth={1.75} />
                Clear
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 font-mono text-[11px] tabular-nums text-[#71717a]">
            {loading ? (
              <span>Syncing...</span>
            ) : (
              <span>
                {total} matching {total === 1 ? "lead" : "leads"}
              </span>
            )}
          </div>
        </div>
      </div>

      {error ? (
        <div className="px-5 py-4 text-[12px] text-red-700">{error}</div>
      ) : items.length === 0 ? (
        <div className="px-5 py-6 text-center text-[13px] text-[#71717a]">
          {effectiveSearch || effectiveService
            ? "No leads match the current search or service filter."
            : "No leads assigned to this provider yet."}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] border-collapse text-left text-[12px]">
            <thead>
              <tr className="border-b border-[#e4e4e7] bg-[#f8f8f7] text-[10px] font-medium uppercase tracking-[0.04em] text-[#52525b]">
                <th className="px-4 py-2">Customer</th>
                <th className="px-3 py-2">Mobile</th>
                <th className="px-3 py-2">City</th>
                <th className="px-3 py-2">Service</th>
                <th className="px-3 py-2">Description</th>
                <th className="px-3 py-2">Role</th>
                <th className="px-3 py-2">Email</th>
                <th className="px-4 py-2 text-right">Received</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#ececea]">
              {items.map((lead) => {
                const isExpanded = expandedIds.has(lead.assignmentId);
                const isFresh = freshIds.has(lead.assignmentId);
                const longDesc = lead.description.length > 64;
                return (
                  <tr
                    key={lead.assignmentId}
                    className={cn(
                      "align-top transition-colors hover:bg-[#fafaf9]",
                      isFresh && "lead-row-new"
                    )}
                  >
                    <td className="px-4 py-2.5 font-medium text-[#18181b]">
                      {lead.customerName}
                    </td>
                    <td className="px-3 py-2.5 font-mono tabular-nums text-[#3f3f46]">
                      {lead.mobileNumber}
                    </td>
                    <td className="px-3 py-2.5 text-[#3f3f46]">{lead.city}</td>
                    <td className="px-3 py-2.5 whitespace-nowrap text-[#3f3f46]">
                      {lead.serviceName}
                    </td>
                    <td className="max-w-[260px] px-3 py-2.5 text-[#52525b]">
                      <div
                        className={cn(isExpanded ? "whitespace-normal" : "truncate")}
                        title={lead.description}
                      >
                        {lead.description}
                      </div>
                      {longDesc && (
                        <button
                          type="button"
                          onClick={() => toggleExpand(lead.assignmentId)}
                          className="mt-0.5 text-[11px] font-medium text-[#0f5c5c] hover:underline"
                        >
                          {isExpanded ? "Show less" : "Expand"}
                        </button>
                      )}
                    </td>
                    <td className="px-3 py-2.5">
                      <RoleBadge role={lead.assignmentRole} />
                    </td>
                    <td className="px-3 py-2.5">
                      <div title={lead.notificationError ?? undefined}>
                        <NotificationBadge
                          status={lead.notificationStatus}
                          attempts={lead.notificationAttempts}
                        />
                      </div>
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono text-[11px] whitespace-nowrap tabular-nums text-[#71717a]">
                      {formatDate(lead.dateReceived)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {totalPages > 1 && (
        <div className="flex items-center justify-between border-t border-[#ececea] bg-[#fafaf9] px-4 py-2 text-[12px] sm:px-5">
          <span className="font-mono text-[11px] tabular-nums text-[#71717a]">
            Page {page} of {totalPages}
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={page <= 1 || loading}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="inline-flex items-center gap-1 rounded-[4px] border border-[#d4d4d8] bg-white px-2.5 py-1 text-[11px] font-medium text-[#3f3f46] hover:bg-[#f3f3f1] disabled:cursor-not-allowed disabled:opacity-45"
            >
              <ChevronLeft className="h-3 w-3" strokeWidth={1.75} />
              Prev
            </button>
            <button
              type="button"
              disabled={page >= totalPages || loading}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="inline-flex items-center gap-1 rounded-[4px] border border-[#d4d4d8] bg-white px-2.5 py-1 text-[11px] font-medium text-[#3f3f46] hover:bg-[#f3f3f1] disabled:cursor-not-allowed disabled:opacity-45"
            >
              Next
              <ChevronRight className="h-3 w-3" strokeWidth={1.75} />
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
