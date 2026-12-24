"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowRight, Database } from "lucide-react";
import {
  FALLBACK_SERVICES,
  shortProviderCode,
  type ServiceItem,
} from "@/components/types";
import { StatusBadge } from "@/components/status-badge";

const NAV_ROWS = [
  {
    href: "/request-service",
    title: "Request Service",
    path: "/request-service",
    description:
      "Public customer enquiry form. No login or provider selection required.",
    cta: "Open form",
  },
  {
    href: "/dashboard",
    title: "Provider Dashboard",
    path: "/dashboard",
    description:
      "Live view across all 8 providers with quotas, assigned leads, search, and pagination.",
    cta: "Open dashboard",
  },
  {
    href: "/test-tools",
    title: "Test Tools",
    path: "/test-tools",
    description:
      "Protected admin workbench for concurrency bursts, provider toggles, payment webhooks, and retries.",
    cta: "Open workbench",
  },
];

export default function HomePage() {
  const [services, setServices] = useState<ServiceItem[]>(FALLBACK_SERVICES);
  const [dbStatus, setDbStatus] = useState<"loading" | "connected" | "fallback">(
    "loading"
  );
  const [dbError, setDbError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const loadServices = async () => {
      try {
        const res = await fetch("/api/services", { cache: "no-store" });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const data = await res.json();
        const items: ServiceItem[] = Array.isArray(data)
          ? data
          : Array.isArray(data.services)
            ? data.services
            : Array.isArray(data.items)
              ? data.items
              : [];
        if (active && items.length > 0) {
          setServices(items);
          setDbStatus("connected");
          setDbError(null);
        } else if (active) {
          setDbStatus("fallback");
          setDbError("Database connected but no services are seeded yet.");
        }
      } catch (err) {
        if (!active) return;
        setDbStatus("fallback");
        setDbError(
          err instanceof Error
            ? `Database not reachable (${err.message}). Showing configured default rules.`
            : "Database not reachable. Showing configured default rules."
        );
      }
    };
    void loadServices();
    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="space-y-8">
      <section className="border-b border-[#e4e4e7] pb-6 pt-2">
        <h1 className="text-[28px] font-semibold leading-tight tracking-[-0.025em] text-[#18181b]">
          Prowider
        </h1>
        <p className="mt-1.5 max-w-2xl text-[15px] text-[#52525b]">
          Service enquiry intake and automated 3-provider lead distribution.
        </p>
      </section>

      <section aria-label="Workspace routes">
        <div className="overflow-hidden rounded-[6px] border border-[#e4e4e7] bg-white">
          <div className="divide-y divide-[#ececea]">
            {NAV_ROWS.map((row) => (
              <Link
                key={row.href}
                href={row.href}
                className="group flex flex-col gap-3 px-5 py-4 transition-colors hover:bg-[#fafaf9] sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <h2 className="text-[15px] font-semibold text-[#18181b]">
                      {row.title}
                    </h2>
                    <span className="font-mono text-[11px] text-[#71717a]">
                      {row.path}
                    </span>
                  </div>
                  <p className="text-[13px] text-[#52525b]">{row.description}</p>
                </div>
                <span className="inline-flex shrink-0 items-center gap-1.5 text-[13px] font-medium text-[#0f5c5c] transition-transform group-hover:translate-x-0.5">
                  {row.cta}
                  <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.85} />
                </span>
              </Link>
            ))}
          </div>
        </div>
      </section>

      <section aria-label="Routing rules summary" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h2 className="text-[14px] font-semibold text-[#18181b]">
              Distribution rules
            </h2>
            <span className="text-[12px] text-[#71717a]">
              Exactly 3 providers per allocated lead
            </span>
          </div>
          {dbStatus === "connected" ? (
            <StatusBadge label="Live DB" tone="emerald" />
          ) : dbStatus === "loading" ? (
            <StatusBadge label="Checking DB" tone="neutral" dot={false} />
          ) : (
            <StatusBadge label="Default rules" tone="amber" />
          )}
        </div>

        <div className="overflow-hidden rounded-[6px] border border-[#e4e4e7] bg-white">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] border-collapse text-left text-[13px]">
              <thead>
                <tr className="border-b border-[#e4e4e7] bg-[#f3f3f1] text-[11px] font-medium uppercase tracking-[0.04em] text-[#52525b]">
                  <th className="px-4 py-2.5">Service</th>
                  <th className="px-4 py-2.5">Mandatory providers</th>
                  <th className="px-4 py-2.5">Rotating pool</th>
                  <th className="px-4 py-2.5 text-right">Round-robin picks</th>
                  <th className="px-4 py-2.5 text-right">Last rotated</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#ececea]">
                {services.map((svc) => {
                  const mandatory = svc.mandatoryProviders ?? [];
                  const rotating = svc.rotatingProviders ?? [];
                  return (
                    <tr key={svc.code} className="hover:bg-[#fafaf9]">
                      <td className="px-4 py-3 font-medium text-[#18181b]">
                        <div className="flex items-center gap-2">
                          <span>{svc.name}</span>
                          <span className="font-mono text-[11px] font-normal text-[#71717a]">
                            {svc.code}
                          </span>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap gap-1.5">
                          {mandatory.length > 0 ? (
                            mandatory.map((p) => (
                              <span
                                key={p.code}
                                className="inline-flex items-center rounded-[4px] border border-[#bfd8d8] bg-[#edf5f5] px-1.5 py-0.5 font-mono text-[11px] font-medium text-[#0f5c5c]"
                              >
                                {shortProviderCode(p.code)}
                              </span>
                            ))
                          ) : (
                            <span className="text-[#71717a]">None</span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap gap-1.5">
                          {rotating.length > 0 ? (
                            rotating.map((p) => (
                              <span
                                key={p.code}
                                className="inline-flex items-center rounded-[4px] border border-[#e4e4e7] bg-[#f4f4f5] px-1.5 py-0.5 font-mono text-[11px] text-[#3f3f46]"
                              >
                                {shortProviderCode(p.code)}
                              </span>
                            ))
                          ) : (
                            <span className="text-[#71717a]">None</span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-[#18181b]">
                        {svc.requiredRemainingCount}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-[12px] text-[#52525b]">
                        {svc.allocationState?.lastProviderCode
                          ? shortProviderCode(svc.allocationState.lastProviderCode)
                          : "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {dbError && (
          <div className="flex items-start gap-2.5 rounded-[5px] border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-[12px] text-amber-900">
            <Database className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700" strokeWidth={1.75} />
            <div>
              <span className="font-medium">Database setup note:</span>{" "}
              {dbError} Run <code className="font-mono">npm run db:setup</code>{" "}
              after configuring <code className="font-mono">DATABASE_URL</code>{" "}
              in <code className="font-mono">.env</code>.
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
