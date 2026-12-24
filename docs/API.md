# API Reference

All routes are Next.js 15 App Router handlers under `src/app/api/**` configured with `export const dynamic = "force-dynamic"`.

## Conventions

### Error Format

Errors return JSON in a consistent structure:

```json
{
  "error": "Human-readable message",
  "code": "MACHINE_READABLE_CODE",
  "details": []
}
```

### Authentication

Endpoints marked **Admin** require one of:
- Header: `x-admin-token: <ADMIN_TEST_TOKEN>`
- Cookie: `prowider_admin_session` (HTTP-only HMAC-signed session cookie issued by `POST /api/test-auth/login`)

Unauthorized requests return `401` with `code: "UNAUTHORIZED"`.

### Currency Units

`SubscriptionPayment.amount` is stored as an integer in minor currency units (paise for `INR`). The default subscription amount is `99900` (`₹999.00`).

---

## Health & Metadata

### `GET /api/health`

Auth: Public

Verifies PostgreSQL connectivity (`SELECT 1`) and returns aggregate row counts.

- **200 OK**
  ```json
  {
    "status": "ok",
    "db": "connected",
    "timestamp": "2026-12-24T06:20:00.000Z",
    "counts": { "services": 3, "providers": 8, "leads": 0 }
  }
  ```
- **503 Service Unavailable**
  ```json
  {
    "status": "error",
    "db": "disconnected",
    "error": "Database connectivity check failed",
    "code": "DB_UNAVAILABLE"
  }
  ```

### `GET /api/services`

Auth: Public

Lists all services ordered by `code`, including mandatory and rotating provider pools and the current `AllocationState` cursor.

- **200 OK**
  ```json
  {
    "items": [
      {
        "id": "svc_...",
        "code": "SERVICE_1",
        "name": "Service 1",
        "description": "...",
        "requiredRemainingCount": 2,
        "mandatoryProviders": [{ "id": "...", "code": "PROVIDER_1", "name": "Provider 1", "email": "...", "isActive": true, "subscriptionStatus": "ACTIVE", "monthlyQuota": 10, "leadsUsedInPeriod": 0, "remainingQuota": 10 }],
        "rotatingProviders": [{ "id": "...", "code": "PROVIDER_2", "...": "..." }],
        "allocationState": { "lastProviderCode": null, "rotationCount": 0, "updatedAt": "..." }
      }
    ],
    "total": 3
  }
  ```

---

## Leads & Distribution

### `POST /api/leads`

Auth: Public

Creates a lead and atomically distributes it to mandatory providers plus `requiredRemainingCount` round-robin rotating providers inside a PostgreSQL transaction. Notifications are dispatched post-commit.

- **Request Body** (`createLeadSchema`)
  | Field | Type | Required | Notes |
  | --- | --- | --- | --- |
  | `customerName` | string | Yes | 2–120 chars |
  | `mobileNumber` | string | Yes | Normalized to 10 digits (strips non-digits, leading `91` on 12-digit, leading `0` on 11-digit) |
  | `city` | string | Yes | 2–80 chars |
  | `serviceId` | string | One of `serviceId` or `serviceCode` | Service primary key |
  | `serviceCode` | string | One of `serviceId` or `serviceCode` | e.g. `SERVICE_1`, `SERVICE_2`, `SERVICE_3` |
  | `description` | string | Yes | 1–2000 chars. Containing `[FAIL_EMAIL]` deterministically simulates SMTP failure. |
  | `forceFailEmail` | boolean | No | If `true`, forces notification failure for this dispatch |

- **201 Created**
  ```json
  {
    "lead": {
      "id": "lead_...",
      "customerName": "Asha Rao",
      "mobileNumber": "9876543210",
      "city": "Bengaluru",
      "serviceId": "svc_...",
      "description": "...",
      "allocationStatus": "ALLOCATED",
      "allocationReason": null,
      "service": { "id": "svc_...", "code": "SERVICE_1", "name": "Service 1", "requiredRemainingCount": 2 },
      "createdAt": "...",
      "updatedAt": "..."
    },
    "allocated": true,
    "allocationStatus": "ALLOCATED",
    "allocationReason": null,
    "lastProviderCode": "PROVIDER_3",
    "assignments": [
      {
        "id": "asg_...",
        "leadId": "lead_...",
        "providerId": "prov_...",
        "assignmentRole": "MANDATORY",
        "notificationStatus": "SENT",
        "notificationError": null,
        "notificationAttempts": 1,
        "lastAttemptAt": "...",
        "createdAt": "...",
        "provider": { "id": "...", "code": "PROVIDER_1", "name": "Provider 1", "email": "...", "isActive": true, "subscriptionStatus": "ACTIVE", "monthlyQuota": 10, "leadsUsedInPeriod": 1 }
      }
    ],
    "notificationSummary": { "total": 3, "sent": 3, "failed": 0, "pending": 0 },
    "notifications": [ ... ]
  }
  ```
  When mandatory or rotating providers cannot fulfill the rule, still returns `201` with `allocated: false`, `allocationStatus: "PENDING_ALLOCATION"`, `assignments: []`, and a descriptive `allocationReason`.

- **Error Statuses:** `400` (`VALIDATION_ERROR` / `INVALID_JSON`), `404` (`SERVICE_NOT_FOUND`), `409` (`DUPLICATE_LEAD` with `{ mobileNumber, serviceId, serviceCode }`, or `ALLOCATION_CONFLICT`).

### `GET /api/leads`

Auth: Public

Lists leads ordered newest first with filtering and pagination.

- **Query Parameters**
  | Param | Default | Notes |
  | --- | --- | --- |
  | `page` | `1` | Integer >= 1 |
  | `pageSize` | `20` | Integer 1–100 |
  | `serviceCode` | — | Filter by service code |
  | `serviceId` | — | Filter by service ID (takes precedence over `serviceCode`) |
  | `allocationStatus` | — | `ALLOCATED` or `PENDING_ALLOCATION` (alias: `status`) |
  | `notificationStatus` | — | `PENDING`, `SENT`, or `FAILED` |
  | `mobileNumber` | — | Substring match on normalized digits |
  | `search` | — | Case-insensitive match across `customerName`, `mobileNumber`, `city`, `description` |

- **200 OK:** `{ items, total, page, pageSize, totalPages }`

### `GET /api/leads/[id]`

Auth: Public

Returns a single lead with `service` and `assignments` (including provider `remainingQuota` and notification error/attempt metadata).

- **200 OK** / **404 Not Found** (`LEAD_NOT_FOUND`)

### `POST /api/leads/[id]/retry-allocation`

Auth: **Admin**

Retries transactional allocation for a lead in `PENDING_ALLOCATION` status using the same advisory lock, `FOR UPDATE` row locks, quota checks, and round-robin state. Returns `retried: false` without duplicating assignments if the lead is already `ALLOCATED`.

- **Optional Body:** `{ "forceFailEmail": false }`
- **200 OK:** `{ retried, allocated, allocationStatus, allocationReason, lastProviderCode, lead, assignments, notifications }`
- **Error Statuses:** `400`, `401`, `404` (`LEAD_NOT_FOUND`), `409` (`ALLOCATION_CONFLICT`)

### `POST /api/leads/[id]/retry-notifications`

Auth: **Admin**

Retries `FAILED` or `PENDING` notifications for a lead (optionally scoped to one `assignmentId`). Updates existing `LeadAssignment` rows in place; never creates new assignments or increments quota.

- **Optional Body:** `{ "assignmentId": "asg_...", "forceFailEmail": false }`
- **200 OK:** `{ matchedCount, attemptedCount, succeededCount, failedCount, results }`
- **Error Statuses:** `400`, `401`, `404` (`LEAD_NOT_FOUND`)

---

## Providers & Dashboard

### `GET /api/providers`

Auth: Public

Returns providers ordered by `code` with quota metrics, services offered, all-time lead counts, failed notification counts, and (by default) paginated leads per provider.

- **Query Parameters**
  | Param | Default | Notes |
  | --- | --- | --- |
  | `includeLeads` | `true` | Set `false` to omit embedded `leads` object |
  | `serviceCode` | — | Filter providers (and embedded leads) by service code |
  | `serviceId` | — | Filter providers (and embedded leads) by service ID |
  | `isActive` | — | `true` or `false` |
  | `subscriptionStatus` | — | `ACTIVE`, `PENDING`, `EXPIRED`, `FAILED` |
  | `search` | — | Filters embedded leads |
  | `page` | `1` | Embedded leads page |
  | `pageSize` | `5` | Embedded leads per page (1–50) |

- **200 OK**
  ```json
  {
    "items": [
      {
        "id": "prov_...",
        "code": "PROVIDER_1",
        "name": "Provider 1",
        "email": "provider1@prowider.local",
        "isActive": true,
        "subscriptionStatus": "ACTIVE",
        "monthlyQuota": 10,
        "leadsUsedInPeriod": 0,
        "remainingQuota": 10,
        "quotaPeriodStart": "...",
        "createdAt": "...",
        "updatedAt": "...",
        "services": [{ "id": "...", "code": "SERVICE_1", "name": "Service 1", "isMandatory": true }],
        "totalLeadsReceived": 0,
        "failedNotificationCount": 0,
        "leads": { "items": [], "total": 0, "page": 1, "pageSize": 5, "totalPages": 1 }
      }
    ],
    "total": 8,
    "meta": { "includeLeads": true, "page": 1, "pageSize": 5 }
  }
  ```

### `GET /api/providers/[id]/leads`

Auth: Public

Returns paginated, searchable, service-filterable leads assigned to a single provider.

- **Query Parameters:** `search`, `serviceId`, `serviceCode`, `notificationStatus`, `page` (default `1`), `pageSize` (default `5`, max `50`).
- **200 OK:** `{ provider, items, total, page, pageSize, totalPages }`
  Each item contains `assignmentId`, `leadId`, `customerName`, `mobileNumber`, `city`, `serviceId`, `serviceCode`, `serviceName`, `description`, `dateReceived`, `assignmentRole`, `allocationStatus`, `notificationStatus`, `notificationError`, `notificationAttempts`, `lastAttemptAt`.
- **Error Statuses:** `400`, `404` (`PROVIDER_NOT_FOUND`)

### `PATCH /api/providers/[id]`

Auth: **Admin**

Updates provider fields and emits a `PROVIDER_UPDATED` realtime event.

- **Request Body** (`providerPatchSchema`, at least one field required):
  `{ name?, email?, isActive?, monthlyQuota?, leadsUsedInPeriod?, subscriptionStatus? }`
- **200 OK:** `{ provider }`
- **Error Statuses:** `400`, `401`, `404` (`PROVIDER_NOT_FOUND`)

---

## Real-Time Events (SSE)

### `GET /api/events`

Auth: Public

Streams rows from the PostgreSQL `RealtimeEvent` table as Server-Sent Events (`Content-Type: text/event-stream; charset=utf-8`).

- **Cursor Support:** Query param `?afterId=<eventId>` or HTTP header `Last-Event-ID`. If omitted, anchors at the latest existing event so only new events are streamed.
- **Keepalive:** Emits `: ping` comment every 15s and polls Postgres every 1.5s.
- **Initial Frame:**
  ```text
  event: ready
  data: {"status":"connected","afterId":"...","timestamp":"..."}
  ```
- **Event Frame:**
  ```text
  id: evt_...
  event: LEAD_ALLOCATED
  data: {"id":"evt_...","type":"LEAD_ALLOCATED","payload":{...},"createdAt":"..."}
  ```

---

## Subscriptions & Payment Webhooks

### `POST /api/subscribe`

Auth: Public

Creates a `PENDING` `SubscriptionPayment` order. Does **not** activate the subscription or reset quota; activation requires a verified `payment.succeeded` webhook.

- **Request Body** (`subscribeRequestSchema`):
  `{ providerId? | providerCode?, amount? (int paise, default 99900), currency? (ISO 3-letter, default "INR") }`
- **201 Created:** `{ payment, provider, message }`
- **Error Statuses:** `400`, `404` (`PROVIDER_NOT_FOUND`)

### `POST /api/webhook/payment-success`

Auth: HMAC-SHA256 signature in header `x-webhook-signature` (raw hex or `sha256=<hex>` over exact raw request body)

Processes `payment.succeeded` and `payment.failed` events atomically and idempotently.

- **Request Body:**
  ```json
  {
    "eventId": "evt_123",
    "eventType": "payment.succeeded",
    "orderId": "ord_...",
    "paymentId": "pay_...",
    "amount": 99900,
    "currency": "INR",
    "timestamp": "2026-12-24T06:20:00.000Z",
    "metadata": {}
  }
  ```
- **Response Body:**
  ```json
  {
    "ok": true,
    "status": "PROCESSED",
    "duplicate": false,
    "quotaReset": true,
    "eventId": "evt_123",
    "orderId": "ord_...",
    "paymentId": "pay_...",
    "paymentStatus": "SUCCEEDED",
    "webhookEventId": "we_...",
    "error": null
  }
  ```
- **Status Codes:**
  - `200` — Processed, duplicate ignored (`DUPLICATE_IGNORED` for repeated `eventId`, already-succeeded `orderId`, or late `payment.failed`), or `payment.failed` recorded (`quotaReset: false`).
  - `400` — Malformed JSON or schema validation failure (`ERROR`).
  - `401` — Missing or invalid HMAC signature (`INVALID_SIGNATURE`; audited without mutating state).
  - `404` — Unknown `orderId` (`FAILED`).
  - `500` — Unexpected internal error.

---

## Test Auth & Testing Panel API

### `POST /api/test-auth/login`

Auth: Public

- **Body:** `{ "token": "<ADMIN_TEST_TOKEN>" }`
- **200 OK:** `{ "authenticated": true, "method": "cookie" }` and sets `HttpOnly`, `SameSite=Lax`, `Secure` (production) cookie `prowider_admin_session`.
- **401 Unauthorized:** Invalid token.

### `POST /api/test-auth/logout`

Auth: Public

- **200 OK:** `{ "authenticated": false, "method": null }` and clears `prowider_admin_session`.

### `GET /api/test-auth/status`

Auth: Public

- **200 OK:** `{ "authenticated": boolean, "method": "header" | "cookie" | null }`

### `POST /api/test/bulk-leads`

Auth: **Admin**

Dispatches `1`, `10`, or `20` concurrent `createAndDistributeLead` calls via `Promise.allSettled`.

- **Body:**
  `{ count: 1 | 10 | 20, serviceCode?: "SERVICE_1" | "SERVICE_2" | "SERVICE_3" | "MIXED", forceFailEmail?: boolean, mobileOverride?: string, city?: string, customerPrefix?: string }`
- **200 OK:** `{ durationMs, summary: { requested, allocated, pending, duplicates, failed, emailFailures }, results }`

### `POST /api/test/simulate-webhook`

Auth: **Admin**

Runs `processPaymentWebhook` server-side using the configured `WEBHOOK_SECRET` without ever exposing the secret to the client.

- **Body:**
  `{ scenario: "valid_success" | "failed_payment" | "duplicate_event" | "invalid_signature", orderId: string, eventId?: string, amount?: number, currency?: string }`
- **200 OK:**
  `{ scenario, simulatedEventId, simulatedOrderId, signatureMode, result: { ok, httpStatus, status, duplicate, quotaReset, eventId, orderId, paymentId, paymentStatus, webhookEventId, error } }`

### `GET /api/test/payments`

Auth: **Admin**

- **Query:** `limit` (default `30`, max `100`)
- **200 OK:** `{ payments, webhookEvents }`

### `GET /api/test/pending`

Auth: **Admin**

- **200 OK:** `{ pendingLeads, failedNotifications, counts: { pendingLeads, failedNotifications } }`

### `POST /api/test/retry-all-notifications`

Auth: **Admin**

Retries all `LeadAssignment` rows with `notificationStatus` in `FAILED` or `PENDING`.

- **Optional Body:** `{ "forceFailEmail": false }`
- **200 OK:** `{ matchedCount, attemptedCount, succeededCount, failedCount, results }`
