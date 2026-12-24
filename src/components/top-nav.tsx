"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { Menu, X } from "lucide-react";
import { cn } from "@/lib/utils";

const NAV_ITEMS = [
  { href: "/", label: "Overview" },
  { href: "/request-service", label: "Request Service" },
  { href: "/dashboard", label: "Dashboard" },
  { href: "/test-tools", label: "Test Tools" },
];

export function TopNav() {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <header className="sticky top-0 z-30 border-b border-[#e4e4e7] bg-white/95 backdrop-blur-[2px]">
      <div className="mx-auto flex h-14 max-w-[1280px] items-center justify-between px-4 sm:px-6 lg:px-8">
        <div className="flex items-center gap-7">
          <Link
            href="/"
            className="flex items-center gap-2.5 text-[#18181b] transition-opacity hover:opacity-80"
          >
            <span
              aria-hidden="true"
              className="flex h-6 w-6 items-center justify-center rounded-[4px] bg-[#0f5c5c]"
            >
              <span className="h-2 w-2 rounded-[1px] bg-white" />
            </span>
            <span className="text-[15px] font-semibold tracking-[-0.02em]">
              Prowider
            </span>
          </Link>

          <nav aria-label="Primary" className="hidden items-center gap-1 md:flex">
            {NAV_ITEMS.map((item) => {
              const isActive =
                item.href === "/"
                  ? pathname === "/"
                  : pathname === item.href || pathname.startsWith(`${item.href}/`);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={cn(
                    "inline-flex items-center gap-2 rounded-[5px] px-3 py-1.5 text-[13px] font-medium transition-colors",
                    isActive
                      ? "bg-[#edf5f5] text-[#0f5c5c]"
                      : "text-[#52525b] hover:bg-[#f3f3f1] hover:text-[#18181b]"
                  )}
                >
                  {item.label}
                  {item.href === "/dashboard" && (
                    <span
                      aria-hidden="true"
                      className={cn(
                        "h-1.5 w-1.5 rounded-full bg-emerald-500",
                        isActive ? "live-dot-pulse" : "opacity-75"
                      )}
                    />
                  )}
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="flex items-center gap-3">
          <span className="hidden font-mono text-[11px] text-[#71717a] sm:inline">
            Lead Routing Operations
          </span>
          <button
            type="button"
            onClick={() => setMobileOpen((prev) => !prev)}
            className="inline-flex h-8 w-8 items-center justify-center rounded-[5px] border border-[#e4e4e7] text-[#52525b] hover:bg-[#f3f3f1] hover:text-[#18181b] md:hidden"
            aria-label={mobileOpen ? "Close navigation menu" : "Open navigation menu"}
            aria-expanded={mobileOpen}
          >
            {mobileOpen ? (
              <X className="h-4 w-4" strokeWidth={1.75} />
            ) : (
              <Menu className="h-4 w-4" strokeWidth={1.75} />
            )}
          </button>
        </div>
      </div>

      {mobileOpen && (
        <nav
          aria-label="Mobile navigation"
          className="border-t border-[#e4e4e7] bg-white px-4 py-2 md:hidden"
        >
          <div className="flex flex-col gap-1">
            {NAV_ITEMS.map((item) => {
              const isActive =
                item.href === "/"
                  ? pathname === "/"
                  : pathname === item.href || pathname.startsWith(`${item.href}/`);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setMobileOpen(false)}
                  className={cn(
                    "flex items-center justify-between rounded-[5px] px-3 py-2 text-[14px] font-medium",
                    isActive
                      ? "bg-[#edf5f5] text-[#0f5c5c]"
                      : "text-[#52525b] hover:bg-[#f3f3f1] hover:text-[#18181b]"
                  )}
                >
                  <span>{item.label}</span>
                  {item.href === "/dashboard" && (
                    <span className="flex items-center gap-1.5 font-mono text-[11px] font-normal text-emerald-700">
                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                      live
                    </span>
                  )}
                </Link>
              );
            })}
          </div>
        </nav>
      )}
    </header>
  );
}
