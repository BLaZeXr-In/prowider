"use client";

import { useState } from "react";
import { ChevronDown, ChevronUp, Loader2, Play } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  shortProviderCode,
  type AllocationStatus,
  type ServiceItem,
} from "@/components/types";
import { StatusBadge } from "@/components/status-badge";

interface BulkAssignedProvider {
  code: string;
  role?: string;
  notificationStatus?: string;
}

interface BulkResultItem {
  index?: number;
  status?: string;
  httpStatus?: number;
  leadId?: string;
  mobileNumber?: string;
  serviceCode?: string;
  allocationStatus?: AllocationStatus;
  allocationReason?: string | null;
  assignedProviders?: Array<string | BulkAssignedProvider>;
  emailFailures?: number;
  error?: string | null;
}

interface BulkSummary {
  requested: number;
  durationMs: number;
  allocated: number;
  pending: number;
  duplicates: number;
  failed: number;
  emailFailures: number;
  results: BulkResultItem[];
}

interface BulkLeadsPanelProps {
  services: ServiceItem[];
  onLog: (action: string, httpStatus: number, message: string, ok: boolean) => void;
  onDataChanged: () => void;
}

export function BulkLeadsPanel({
  services,
  onLog,
  onDataChanged,
}: BulkLeadsPanelProps) {
  const [serviceChoice, setServiceChoice] = useState<string>("SERVICE_1");
  const [forceFailEmail, setForceFailEmail] = useState(false);
  const [mobileOverride, setMobileOverride] = useState("");
  const [runningCount, setRunningCount] = useState<number | null>(null);
  const [lastSummary, setLastSummary] = useState<BulkSummary | null>(null);
  const [showDetails, setShowDetails] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const runBurst = async (count: 1 | 10 | 20) => {
    setRunningCount(count);
    setError(null);
    const t0 = performance.now();
    try {
      const payload: Record<string, unknown> = {
        count,
        serviceCode: serviceChoice,
        forceFailEmail,
      };
      if (mobileOverride.trim()) {
        payload.mobileOverride = mobileOverride.trim();
      }

      const res = await fetch("/api/test/bulk-leads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = await res.json().catch(() => ({}));
      const elapsed = Math.round(performance.now() - t0);

      if (!res.ok) {
        const msg = body.error || `Bulk lead request failed (HTTP ${res.status})`;
        setError(msg);
        onLog(`Bulk leads (${count})`, res.status, msg, false);
        return;
      }

      const summaryObj = body.summary ?? body;
      const results: BulkResultItem[] = Array.isArray(body.results)
        ? body.results
        : Array.isArray(body.items)
          ? body.items
          : [];

      const normalized: BulkSummary = {
        requested: count,
        durationMs:
          typeof body.durationMs === "number"
            ? body.durationMs
            : typeof summaryObj.durationMs === "number"
              ? summaryObj.durationMs
              : elapsed,
        allocated: Number(summaryObj.allocated ?? 0),
        pending: Number(summaryObj.pending ?? 0),
        duplicates: Number(summaryObj.duplicates ?? 0),
        failed: Number(summaryObj.failed ?? summaryObj.errors ?? 0),
        emailFailures: Number(summaryObj.emailFailures ?? 0),
        results,
      };

      setLastSummary(normalized);
      onLog(
        `Bulk leads (${count} × ${serviceChoice})`,
        res.status,
        `${normalized.allocated} allocated, ${normalized.pending} pending, ${normalized.duplicates} duplicate, ${normalized.emailFailures} email failures in ${normalized.durationMs}ms`,
        true
      );
      onDataChanged();
    } catch {
      const msg = "Network error while triggering bulk lead burst.";
      setError(msg);
      onLog(`Bulk leads (${count})`, 0, msg, false);
    } finally {
      setRunningCount(null);
    }
  };

  return (
    <section className="overflow-hidden rounded-[6px] border border-[#e4e4e7] bg-white">
      <div className="border-b border-[#e4e4e7] bg-[#fafaf9] px-5 py-3.5">
        <h2 className="text-[14px] font-semibold text-[#18181b]">
          1. Lead Generation &amp; Concurrency Tests
        </h2>
        <p className="mt-0.5 text-[12px] text-[#52525b]">
          Fire concurrent lead requests against the atomic PostgreSQL allocation
          engine. Use description marker{" "}
          <code className="rounded bg-[#ececea] px-1 font-mono text-[11px]">
            [FAIL_EMAIL]
          </code>{" "}
          on the public form or check the box below to simulate notification
          failures.
        </p>
      </div>

      <div className="space-y-4 p-5">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <div className="space-y-1.5">
            <label
              htmlFor="bulk-service"
              className="block text-[12px] font-medium text-[#18181b]"
            >
              Service target
            </label>
            <select
              id="bulk-service"
              value={serviceChoice}
              onChange={(e) => setServiceChoice(e.target.value)}
              className="w-full rounded-[5px] border border-[#d4d4d8] bg-white px-3 py-1.5 text-[13px] text-[#18181b] focus:border-[#0f5c5c] focus:outline-none"
            >
              {services.map((svc) => (
                <option key={svc.code} value={svc.code}>
                  {svc.name} ({svc.code})
                </option>
              ))}
              <option value="MIXED">Mixed (Service 1, 2, 3)</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="bulk-mobile"
              className="block text-[12px] font-medium text-[#18181b]"
            >
              Custom mobile override (optional)
            </label>
            <input
              id="bulk-mobile"
              type="text"
              value={mobileOverride}
              onChange={(e) => setMobileOverride(e.target.value)}
              placeholder="Leave blank for unique numbers"
              className="w-full rounded-[5px] border border-[#d4d4d8] bg-white px-3 py-1.5 font-mono text-[13px] text-[#18181b] placeholder:font-sans placeholder:text-[#a1a1aa] focus:border-[#0f5c5c] focus:outline-none"
            />
          </div>

          <div className="flex items-end pb-1">
            <label className="inline-flex cursor-pointer items-center gap-2 text-[13px] text-[#3f3f46]">
              <input
                type="checkbox"
                checked={forceFailEmail}
                onChange={(e) => setForceFailEmail(e.target.checked)}
                className="h-4 w-4 rounded border-[#d4d4d8] accent-[#0f5c5c]"
              />
              Simulate email notification failure
            </label>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {([1, 10, 20] as const).map((n) => (
            <button
              key={n}
              type="button"
              disabled={runningCount !== null}
              onClick={() => void runBurst(n)}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-[5px] px-3.5 py-1.5 text-[13px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60",
                n === 1
                  ? "border border-[#d4d4d8] bg-white text-[#18181b] hover:bg-[#f3f3f1]"
                  : "bg-[#0f5c5c] text-white hover:bg-[#0d4a4a]"
              )}
            >
              {runningCount === n ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2} />
              ) : (
                <Play className="h-3 w-3" strokeWidth={2} />
              )}
              {n === 1
                ? "Generate 1 Test Lead"
                : `Generate ${n} Simultaneously`}
            </button>
          ))}
        </div>

        {error && (
          <div className="rounded-[5px] border border-red-200 bg-red-50/80 px-3.5 py-2.5 text-[12px] text-red-900">
            {error}
          </div>
        )}

        {lastSummary && (
          <div className="space-y-3 rounded-[5px] border border-[#e4e4e7] bg-[#fafaf9] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-3 font-mono text-[12px] tabular-nums">
                <span className="font-semibold text-[#18181b]">
                  {lastSummary.durationMs}ms elapsed
                </span>
                <StatusBadge
                  label={`Allocated: ${lastSummary.allocated}`}
                  tone="emerald"
                />
                <StatusBadge
                  label={`Pending: ${lastSummary.pending}`}
                  tone="amber"
                />
                <StatusBadge
                  label={`Duplicates: ${lastSummary.duplicates}`}
                  tone={lastSummary.duplicates > 0 ? "amber" : "neutral"}
                />
                <StatusBadge
                  label={`Email Failures: ${lastSummary.emailFailures}`}
                  tone={lastSummary.emailFailures > 0 ? "red" : "neutral"}
                />
                <StatusBadge
                  label={`Errors: ${lastSummary.failed}`}
                  tone={lastSummary.failed > 0 ? "red" : "neutral"}
                />
              </div>

              <div className="flex items-center gap-3">
                {lastSummary.results.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowDetails((prev) => !prev)}
                    className="inline-flex items-center gap-1 text-[12px] font-medium text-[#0f5c5c] hover:underline"
                  >
                    {showDetails ? (
                      <>
                        Hide requests <ChevronUp className="h-3.5 w-3.5" />
                      </>
                    ) : (
                      <>
                        Show {lastSummary.results.length} requests{" "}
                        <ChevronDown className="h-3.5 w-3.5" />
                      </>
                    )}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setLastSummary(null)}
                  className="text-[11px] font-medium text-[#71717a] hover:text-[#18181b]"
                >
                  Clear
                </button>
              </div>
            </div>

            {showDetails && lastSummary.results.length > 0 && (
              <div className="overflow-x-auto rounded-[4px] border border-[#e4e4e7] bg-white">
                <table className="w-full min-w-[680px] border-collapse text-left text-[12px]">
                  <thead>
                    <tr className="border-b border-[#e4e4e7] bg-[#f3f3f1] text-[10px] font-medium uppercase tracking-[0.04em] text-[#52525b]">
                      <th className="px-3 py-1.5">#</th>
                      <th className="px-3 py-1.5">Mobile</th>
                      <th className="px-3 py-1.5">Service</th>
                      <th className="px-3 py-1.5">Outcome</th>
                      <th className="px-3 py-1.5">Providers</th>
                      <th className="px-3 py-1.5">Details</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#ececea]">
                    {lastSummary.results.map((r, i) => {
                      const outcome =
                        r.allocationStatus ?? r.status ?? "ERROR";
                      const tone =
                        outcome === "ALLOCATED"
                          ? "emerald"
                          : outcome === "PENDING_ALLOCATION"
                            ? "amber"
                            : "red";
                      return (
                        <tr key={`${r.leadId ?? i}-${i}`}>
                          <td className="px-3 py-1.5 font-mono tabular-nums text-[#71717a]">
                            {r.index ?? i + 1}
                          </td>
                          <td className="px-3 py-1.5 font-mono tabular-nums text-[#3f3f46]">
                            {r.mobileNumber ?? "—"}
                          </td>
                          <td className="px-3 py-1.5 font-mono text-[11px] text-[#52525b]">
                            {r.serviceCode ?? "—"}
                          </td>
                          <td className="px-3 py-1.5">
                            <StatusBadge label={outcome} tone={tone} />
                          </td>
                          <td className="px-3 py-1.5 font-mono text-[11px] text-[#3f3f46]">
                            {Array.isArray(r.assignedProviders) &&
                            r.assignedProviders.length > 0
                              ? r.assignedProviders
                                  .map((p) =>
                                    typeof p === "string"
                                      ? shortProviderCode(p)
                                      : `${shortProviderCode(p.code)}${p.role === "MANDATORY" ? "*" : ""}`
                                  )
                                  .join(", ")
                              : "—"}
                          </td>
                          <td className="max-w-[300px] truncate px-3 py-1.5 text-[11px] text-[#52525b]">
                            {r.error ??
                              r.allocationReason ??
                              (typeof r.emailFailures === "number" &&
                              r.emailFailures > 0
                                ? `${r.emailFailures} email failed`
                                : r.leadId
                                  ? `Lead ${r.leadId}`
                                  : "OK")}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
