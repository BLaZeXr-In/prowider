"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Loader2,
  XCircle,
} from "lucide-react";
import {
  FALLBACK_SERVICES,
  shortProviderCode,
  type AllocationStatus,
  type AssignmentRole,
  type NotificationStatus,
  type ServiceItem,
} from "@/components/types";
import { NotificationBadge, RoleBadge } from "@/components/status-badge";
import { normalizeMobileNumber } from "@/lib/phone";

interface LeadAssignmentResponse {
  id?: string;
  providerId?: string;
  providerCode?: string;
  providerName?: string;
  assignmentRole: AssignmentRole;
  notificationStatus: NotificationStatus;
  notificationError?: string | null;
  provider?: {
    id: string;
    code: string;
    name: string;
  };
}

interface LeadSubmitSuccess {
  id: string;
  customerName: string;
  mobileNumber: string;
  city: string;
  serviceCode: string;
  serviceName: string;
  allocationStatus: AllocationStatus;
  allocationReason: string | null;
  assignments: LeadAssignmentResponse[];
  failedNotificationCount: number;
}

interface FieldErrors {
  customerName?: string;
  mobileNumber?: string;
  city?: string;
  serviceCode?: string;
  description?: string;
}

export default function RequestServicePage() {
  const [services, setServices] = useState<ServiceItem[]>(FALLBACK_SERVICES);
  const [customerName, setCustomerName] = useState("");
  const [mobileNumber, setMobileNumber] = useState("");
  const [city, setCity] = useState("");
  const [serviceCode, setServiceCode] = useState("");
  const [description, setDescription] = useState("");

  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [submitting, setSubmitting] = useState(false);
  const [duplicateError, setDuplicateError] = useState<string | null>(null);
  const [generalError, setGeneralError] = useState<string | null>(null);
  const [submittedLead, setSubmittedLead] = useState<LeadSubmitSuccess | null>(
    null
  );

  useEffect(() => {
    let active = true;
    const loadServices = async () => {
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
        if (active && items.length > 0) {
          setServices(items);
        }
      } catch {
        // Keep fallback labels if services endpoint is temporarily unavailable.
      }
    };
    void loadServices();
    return () => {
      active = false;
    };
  }, []);

  const normalizedPreview = useMemo(() => {
    if (!mobileNumber.trim()) return "";
    return normalizeMobileNumber(mobileNumber);
  }, [mobileNumber]);

  const validate = (): FieldErrors => {
    const errs: FieldErrors = {};
    if (customerName.trim().length < 2) {
      errs.customerName = "Enter at least 2 characters for customer name.";
    }
    if (!/^\d{10}$/.test(normalizedPreview)) {
      errs.mobileNumber =
        "Enter a valid 10-digit mobile number (optional +91 or leading 0 is stripped).";
    }
    if (city.trim().length < 2) {
      errs.city = "Enter at least 2 characters for city.";
    }
    if (!serviceCode) {
      errs.serviceCode = "Select a service type before submitting.";
    }
    if (description.trim().length < 1) {
      errs.description = "Describe what you need so providers can respond.";
    }
    return errs;
  };

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setDuplicateError(null);
    setGeneralError(null);

    const errs = validate();
    setFieldErrors(errs);
    if (Object.keys(errs).length > 0) return;

    setSubmitting(true);
    try {
      const res = await fetch("/api/leads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customerName: customerName.trim(),
          mobileNumber: mobileNumber.trim(),
          city: city.trim(),
          serviceCode,
          description: description.trim(),
        }),
      });

      const body = await res.json().catch(() => ({}));

      if (res.status === 409) {
        setDuplicateError(
          body.error ||
            "An enquiry with this mobile number already exists for the selected service."
        );
        return;
      }

      if (!res.ok) {
        setGeneralError(
          body.error || `Unable to submit enquiry (HTTP ${res.status}).`
        );
        return;
      }

      const lead = body.lead ?? body;
      const assignments: LeadAssignmentResponse[] = Array.isArray(body.assignments)
        ? body.assignments
        : Array.isArray(lead.assignments)
          ? lead.assignments
          : [];
      const selectedService = services.find((s) => s.code === serviceCode);

      const failedCount =
        typeof body.notifications?.failed === "number"
          ? body.notifications.failed
          : typeof body.notificationSummary?.failed === "number"
            ? body.notificationSummary.failed
            : assignments.filter((a) => a.notificationStatus === "FAILED").length;

      setSubmittedLead({
        id: lead.id ?? body.leadId ?? "unknown",
        customerName: lead.customerName ?? customerName.trim(),
        mobileNumber: lead.mobileNumber ?? normalizedPreview,
        city: lead.city ?? city.trim(),
        serviceCode: lead.service?.code ?? body.service?.code ?? serviceCode,
        serviceName:
          lead.service?.name ??
          body.service?.name ??
          selectedService?.name ??
          serviceCode,
        allocationStatus:
          body.allocationStatus ?? lead.allocationStatus ?? "PENDING_ALLOCATION",
        allocationReason:
          body.allocationReason ?? lead.allocationReason ?? null,
        assignments,
        failedNotificationCount: failedCount,
      });
    } catch {
      setGeneralError(
        "Network error while submitting your enquiry. Please try again."
      );
    } finally {
      setSubmitting(false);
    }
  };

  const resetForm = () => {
    setSubmittedLead(null);
    setDuplicateError(null);
    setGeneralError(null);
    setFieldErrors({});
    setCustomerName("");
    setMobileNumber("");
    setCity("");
    setServiceCode("");
    setDescription("");
  };

  return (
    <div className="mx-auto max-w-[680px] space-y-6">
      <header className="border-b border-[#e4e4e7] pb-4">
        <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-[#18181b]">
          Request a Service
        </h1>
        <p className="mt-1 text-[13px] text-[#52525b]">
          Submit your requirement once. No account or provider selection is
          needed — we automatically route your enquiry to up to 3 eligible
          providers.
        </p>
      </header>

      {submittedLead ? (
        <section
          aria-live="polite"
          className="overflow-hidden rounded-[6px] border border-[#e4e4e7] bg-white"
        >
          {submittedLead.allocationStatus === "ALLOCATED" ? (
            <div className="border-b border-emerald-200 bg-emerald-50/70 px-5 py-4">
              <div className="flex items-start gap-3">
                <CheckCircle2
                  className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700"
                  strokeWidth={1.75}
                />
                <div className="space-y-1">
                  <h2 className="text-[15px] font-semibold text-emerald-950">
                    Enquiry submitted and allocated to{" "}
                    {submittedLead.assignments.length} providers
                  </h2>
                  <p className="text-[13px] text-emerald-900/90">
                    Lead ID{" "}
                    <span className="font-mono font-medium">
                      {submittedLead.id}
                    </span>{" "}
                    for {submittedLead.serviceName}.
                  </p>
                </div>
              </div>
            </div>
          ) : (
            <div className="border-b border-amber-200 bg-amber-50/80 px-5 py-4">
              <div className="flex items-start gap-3">
                <AlertTriangle
                  className="mt-0.5 h-5 w-5 shrink-0 text-amber-700"
                  strokeWidth={1.75}
                />
                <div className="space-y-1">
                  <h2 className="text-[15px] font-semibold text-amber-950">
                    Enquiry saved — pending allocation
                  </h2>
                  <p className="text-[13px] text-amber-900">
                    Lead ID{" "}
                    <span className="font-mono font-medium">
                      {submittedLead.id}
                    </span>{" "}
                    was stored safely, but could not be routed without violating
                    provider rules.
                  </p>
                  {submittedLead.allocationReason && (
                    <p className="mt-2 rounded-[4px] border border-amber-200 bg-white/80 px-3 py-2 text-[12px] text-amber-950">
                      <span className="font-medium">Reason:</span>{" "}
                      {submittedLead.allocationReason}
                    </p>
                  )}
                </div>
              </div>
            </div>
          )}

          <div className="space-y-5 p-5">
            <dl className="grid grid-cols-1 gap-3 border-b border-[#ececea] pb-4 text-[13px] sm:grid-cols-2">
              <div>
                <dt className="text-[11px] font-medium uppercase tracking-[0.04em] text-[#71717a]">
                  Customer
                </dt>
                <dd className="mt-0.5 font-medium text-[#18181b]">
                  {submittedLead.customerName}
                </dd>
              </div>
              <div>
                <dt className="text-[11px] font-medium uppercase tracking-[0.04em] text-[#71717a]">
                  Mobile
                </dt>
                <dd className="mt-0.5 font-mono tabular-nums text-[#18181b]">
                  {submittedLead.mobileNumber}
                </dd>
              </div>
              <div>
                <dt className="text-[11px] font-medium uppercase tracking-[0.04em] text-[#71717a]">
                  City
                </dt>
                <dd className="mt-0.5 text-[#18181b]">{submittedLead.city}</dd>
              </div>
              <div>
                <dt className="text-[11px] font-medium uppercase tracking-[0.04em] text-[#71717a]">
                  Service
                </dt>
                <dd className="mt-0.5 text-[#18181b]">
                  {submittedLead.serviceName}{" "}
                  <span className="font-mono text-[11px] text-[#71717a]">
                    ({submittedLead.serviceCode})
                  </span>
                </dd>
              </div>
            </dl>

            {submittedLead.failedNotificationCount > 0 && (
              <div className="flex items-start gap-2.5 rounded-[5px] border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-[12px] text-amber-900">
                <AlertTriangle
                  className="mt-0.5 h-4 w-4 shrink-0 text-amber-700"
                  strokeWidth={1.75}
                />
                <p>
                  {submittedLead.failedNotificationCount} email{" "}
                  {submittedLead.failedNotificationCount === 1
                    ? "notification"
                    : "notifications"}{" "}
                  failed to send. Your lead and provider assignments are safely
                  saved and can be retried from the admin workbench.
                </p>
              </div>
            )}

            {submittedLead.assignments.length > 0 && (
              <div className="space-y-2">
                <h3 className="text-[12px] font-semibold uppercase tracking-[0.04em] text-[#52525b]">
                  Assigned providers
                </h3>
                <div className="overflow-hidden rounded-[5px] border border-[#e4e4e7]">
                  <table className="w-full border-collapse text-left text-[13px]">
                    <thead>
                      <tr className="border-b border-[#e4e4e7] bg-[#f3f3f1] text-[11px] font-medium uppercase tracking-[0.04em] text-[#52525b]">
                        <th className="px-3 py-2">Provider</th>
                        <th className="px-3 py-2">Role</th>
                        <th className="px-3 py-2 text-right">Email status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#ececea]">
                      {submittedLead.assignments.map((a, idx) => {
                        const code = a.provider?.code ?? a.providerCode ?? "";
                        const name =
                          a.provider?.name ?? a.providerName ?? code ?? "Provider";
                        return (
                          <tr key={a.id ?? `${code}-${idx}`}>
                            <td className="px-3 py-2.5 font-medium text-[#18181b]">
                              {name}
                              {code && (
                                <span className="ml-2 font-mono text-[11px] font-normal text-[#71717a]">
                                  {shortProviderCode(code)}
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-2.5">
                              <RoleBadge role={a.assignmentRole} />
                            </td>
                            <td className="px-3 py-2.5 text-right">
                              <NotificationBadge status={a.notificationStatus} />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <button
                type="button"
                onClick={resetForm}
                className="inline-flex items-center rounded-[5px] bg-[#0f5c5c] px-4 py-2 text-[13px] font-medium text-white transition-colors hover:bg-[#0d4a4a]"
              >
                Submit another enquiry
              </button>
              <Link
                href="/dashboard"
                className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#0f5c5c] hover:underline"
              >
                View on provider dashboard
                <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.85} />
              </Link>
            </div>
          </div>
        </section>
      ) : (
        <form
          onSubmit={handleSubmit}
          noValidate
          className="space-y-5 rounded-[6px] border border-[#e4e4e7] bg-white p-5 sm:p-6"
        >
          {duplicateError && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-[5px] border border-red-200 bg-red-50/80 px-3.5 py-3 text-[13px] text-red-900"
            >
              <XCircle
                className="mt-0.5 h-4 w-4 shrink-0 text-red-600"
                strokeWidth={1.75}
              />
              <div className="space-y-1">
                <p className="font-medium">Duplicate enquiry blocked</p>
                <p className="text-[12px] text-red-800">{duplicateError}</p>
                <p className="text-[12px] text-red-800">
                  Submitting an enquiry for a different service with the same
                  mobile number is still allowed.
                </p>
              </div>
            </div>
          )}

          {generalError && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-[5px] border border-red-200 bg-red-50/80 px-3.5 py-3 text-[13px] text-red-900"
            >
              <XCircle
                className="mt-0.5 h-4 w-4 shrink-0 text-red-600"
                strokeWidth={1.75}
              />
              <p>{generalError}</p>
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label
                htmlFor="customerName"
                className="block text-[13px] font-medium text-[#18181b]"
              >
                Customer Name <span className="text-red-600">*</span>
              </label>
              <input
                id="customerName"
                name="customerName"
                type="text"
                autoComplete="name"
                value={customerName}
                onChange={(e) => {
                  setCustomerName(e.target.value);
                  if (fieldErrors.customerName) {
                    setFieldErrors((p) => ({ ...p, customerName: undefined }));
                  }
                }}
                placeholder="e.g. Rohan Kulkarni"
                className="w-full rounded-[5px] border border-[#d4d4d8] bg-white px-3 py-2 text-[14px] text-[#18181b] placeholder:text-[#a1a1aa] focus:border-[#0f5c5c] focus:outline-none focus:ring-1 focus:ring-[#0f5c5c]"
              />
              {fieldErrors.customerName && (
                <p className="text-[12px] text-red-700">
                  {fieldErrors.customerName}
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="mobileNumber"
                className="block text-[13px] font-medium text-[#18181b]"
              >
                Mobile Number <span className="text-red-600">*</span>
              </label>
              <input
                id="mobileNumber"
                name="mobileNumber"
                type="tel"
                autoComplete="tel"
                value={mobileNumber}
                onChange={(e) => {
                  setMobileNumber(e.target.value);
                  setDuplicateError(null);
                  if (fieldErrors.mobileNumber) {
                    setFieldErrors((p) => ({ ...p, mobileNumber: undefined }));
                  }
                }}
                placeholder="e.g. 9876543210 or +91 98765 43210"
                className="w-full rounded-[5px] border border-[#d4d4d8] bg-white px-3 py-2 font-mono text-[14px] tabular-nums text-[#18181b] placeholder:font-sans placeholder:text-[#a1a1aa] focus:border-[#0f5c5c] focus:outline-none focus:ring-1 focus:ring-[#0f5c5c]"
              />
              {fieldErrors.mobileNumber ? (
                <p className="text-[12px] text-red-700">
                  {fieldErrors.mobileNumber}
                </p>
              ) : (
                <p className="text-[11px] text-[#71717a]">
                  Normalized to 10 digits
                  {normalizedPreview && /^\d+$/.test(normalizedPreview) ? (
                    <>
                      :{" "}
                      <span className="font-mono font-medium text-[#52525b]">
                        {normalizedPreview}
                      </span>
                    </>
                  ) : (
                    "."
                  )}
                </p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label
                htmlFor="city"
                className="block text-[13px] font-medium text-[#18181b]"
              >
                City <span className="text-red-600">*</span>
              </label>
              <input
                id="city"
                name="city"
                type="text"
                autoComplete="address-level2"
                value={city}
                onChange={(e) => {
                  setCity(e.target.value);
                  if (fieldErrors.city) {
                    setFieldErrors((p) => ({ ...p, city: undefined }));
                  }
                }}
                placeholder="e.g. Pune"
                className="w-full rounded-[5px] border border-[#d4d4d8] bg-white px-3 py-2 text-[14px] text-[#18181b] placeholder:text-[#a1a1aa] focus:border-[#0f5c5c] focus:outline-none focus:ring-1 focus:ring-[#0f5c5c]"
              />
              {fieldErrors.city && (
                <p className="text-[12px] text-red-700">{fieldErrors.city}</p>
              )}
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="serviceCode"
                className="block text-[13px] font-medium text-[#18181b]"
              >
                Service Type <span className="text-red-600">*</span>
              </label>
              <select
                id="serviceCode"
                name="serviceCode"
                value={serviceCode}
                onChange={(e) => {
                  setServiceCode(e.target.value);
                  setDuplicateError(null);
                  if (fieldErrors.serviceCode) {
                    setFieldErrors((p) => ({ ...p, serviceCode: undefined }));
                  }
                }}
                className="w-full rounded-[5px] border border-[#d4d4d8] bg-white px-3 py-2 text-[14px] text-[#18181b] focus:border-[#0f5c5c] focus:outline-none focus:ring-1 focus:ring-[#0f5c5c]"
              >
                <option value="">Select a service...</option>
                {services.map((svc) => (
                  <option key={svc.code} value={svc.code}>
                    {svc.name} ({svc.code})
                  </option>
                ))}
              </select>
              {fieldErrors.serviceCode && (
                <p className="text-[12px] text-red-700">
                  {fieldErrors.serviceCode}
                </p>
              )}
            </div>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="description"
              className="block text-[13px] font-medium text-[#18181b]"
            >
              Description of the Requirement{" "}
              <span className="text-red-600">*</span>
            </label>
            <textarea
              id="description"
              name="description"
              rows={4}
              value={description}
              onChange={(e) => {
                setDescription(e.target.value);
                if (fieldErrors.description) {
                  setFieldErrors((p) => ({ ...p, description: undefined }));
                }
              }}
              placeholder="Share scope, timeline, location notes, or specific requirements."
              className="w-full rounded-[5px] border border-[#d4d4d8] bg-white px-3 py-2 text-[14px] text-[#18181b] placeholder:text-[#a1a1aa] focus:border-[#0f5c5c] focus:outline-none focus:ring-1 focus:ring-[#0f5c5c]"
            />
            {fieldErrors.description ? (
              <p className="text-[12px] text-red-700">
                {fieldErrors.description}
              </p>
            ) : (
              <p className="text-[11px] text-[#71717a]">
                Email delivery notifications are dispatched automatically to
                each assigned provider after allocation.
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#ececea] pt-4">
            <p className="text-[12px] text-[#71717a]">
              One submission per mobile number per service.
            </p>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-2 rounded-[5px] bg-[#0f5c5c] px-4 py-2 text-[13px] font-medium text-white transition-colors hover:bg-[#0d4a4a] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {submitting && (
                <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2} />
              )}
              {submitting ? "Submitting enquiry..." : "Submit enquiry"}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
