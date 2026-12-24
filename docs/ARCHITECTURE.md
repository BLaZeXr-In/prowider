# Architecture

Prowider is a Next.js 15 (App Router) and PostgreSQL application for collecting service enquiries and distributing each lead to three eligible service providers under strict quota, fairness, concurrency, and payment-webhook guarantees.

This document summarizes the key design decisions and where they live in the codebase.

## 1. Database Schema and Constraints

Defined in [prisma/schema.prisma](../prisma/schema.prisma) and materialized in [prisma/migrations/0001_init/migration.sql](../prisma/migrations/0001_init/migration.sql).

### Entity Summary

```mermaid
erDiagram
    Service ||--o| AllocationState : tracks_rotation
    Service ||--o{ ProviderService : configures
    ServiceProvider ||--o{ ProviderService : offers
    Service ||--o{ Lead : receives
    Lead ||--o{ LeadAssignment : distributes_to
    ServiceProvider ||--o{ LeadAssignment : assigned
    ServiceProvider ||--o{ SubscriptionPayment : pays
```

Standalone operational tables:
- `PaymentWebhookEvent`: append-only audit log of every received webhook call (valid, duplicate, invalid signature, malformed, failed).
- `RealtimeEvent`: persisted event log read by the Server-Sent Events (SSE) stream.

### Key Unique Constraints and Why They Exist

| Table | Constraint | Purpose |
| --- | --- | --- |
| `Lead` | `UNIQUE (mobileNumber, serviceId)` | Enforces duplicate-lead prevention at the database level so concurrent requests with the same normalized 10-digit mobile number and service cannot slip past application checks. Submitting the same mobile number for a *different* service remains allowed. |
| `LeadAssignment` | `UNIQUE (leadId, providerId)` | Guarantees a provider can never be assigned the same lead twice, including under retries or concurrent execution. |
| `ProviderService` | `UNIQUE (providerId, serviceId)` | Prevents duplicate rule rows for a provider-service pair and stores whether the mapping is mandatory (`isMandatory`). |
| `AllocationState` | `UNIQUE (serviceId)` | Ensures each service has a single persistent round-robin cursor (`lastProviderCode`, `rotationCount`). |
| `SubscriptionPayment` | `UNIQUE (orderId)` | Provides a canonical order key for payment webhooks and prevents duplicate orders with the same identifier. |
| `PaymentWebhookEvent` | `UNIQUE (eventId)` | Enforces webhook idempotency at the database layer; replayed webhooks hit PostgreSQL `P2002` and are recorded/returned as `DUPLICATE_IGNORED`. |

Supporting indexes cover foreign keys, `createdAt`, `allocationStatus`, `notificationStatus`, `mobileNumber`, `orderId`, `status`, and `(type, createdAt)` on `RealtimeEvent`.

## 2. Lead Distribution Rules and Concurrency Model

Core implementation: [src/lib/distribution.ts](../src/lib/distribution.ts).

### Routing Matrix (Seeded in [prisma/seed.ts](../prisma/seed.ts))

| Service | Mandatory Providers | Rotating Pool | Picked From Rotating Pool | Total Per Lead |
| --- | --- | --- | --- | --- |
| `SERVICE_1` | P1 | P2, P3, P4 | 2 | 3 |
| `SERVICE_2` | P5 | P6, P7, P8 | 2 | 3 |
| `SERVICE_3` | P1, P4 | P2, P3, P5, P6, P7, P8 | 1 | 3 |

Each provider starts with `monthlyQuota = 10`, `leadsUsedInPeriod = 0`, `isActive = true`, and `subscriptionStatus = ACTIVE`.

### Locking Strategy

Every lead creation and allocation retry runs inside a single `prisma.$transaction` (`maxWait: 10s`, `timeout: 15s`) with three layers of protection:

1. **Service-scoped advisory lock**:
   ```sql
   SELECT pg_advisory_xact_lock(hashtext('prowider:alloc:' || service.id))
   ```
   Serializes allocation cursor updates for the same service across serverless instances or multiple Node workers.

2. **Deadlock-free row locking on candidate providers**:
   ```sql
   SELECT "id", "code", "name", "email", "isActive", "monthlyQuota", "leadsUsedInPeriod", "subscriptionStatus"
   FROM "ServiceProvider"
   WHERE "id" = ANY($1::text[])
   ORDER BY "code" ASC
   FOR UPDATE
   ```
   Because `SERVICE_1`, `SERVICE_2`, and `SERVICE_3` share providers (for example, P1 and P4 serve both S1 and S3), locking strictly in ascending `code` order guarantees a total lock ordering and prevents cross-service deadlocks under concurrent bursts.

3. **Defense-in-depth conditional quota update**:
   Each selected provider is incremented using `updateMany` with `isActive: true` and `leadsUsedInPeriod: { lt: provider.monthlyQuota }`. If `count !== 1`, the transaction throws `AllocationConflictError` and rolls back completely.

### Persistent Round-Robin Rotation

The rotating pool is sorted by `code ASC`. Selection starts strictly after `AllocationState.lastProviderCode`, wraps back to index `0`, skips mandatory providers and any provider that is inactive or at quota, and stops once `requiredRemainingCount` providers are selected. When the allocation succeeds, `lastProviderCode` is updated to the last rotated provider chosen and `rotationCount` is incremented inside the same transaction. Because the cursor lives in PostgreSQL, rotation order survives restarts and deployments.

### Zero Partial Allocations

Before any `LeadAssignment` row is created or any quota counter is incremented, the transaction validates:
- Every mandatory provider is active and has `leadsUsedInPeriod < monthlyQuota`.
- At least `requiredRemainingCount` eligible rotating providers exist.

If either check fails, the lead is saved with `allocationStatus = PENDING_ALLOCATION` and a human-readable `allocationReason` explaining which providers were inactive or exhausted. No partial assignments are created and no provider quotas are consumed. Once capacity or status is restored, `retryLeadAllocation(leadId)` re-runs the exact same transactional allocation logic (locking the `Lead` row `FOR UPDATE` to avoid double-retry races).

### Duplicate Mobile Handling

Mobile numbers are normalized in [src/lib/validation.ts](../src/lib/validation.ts) (stripping non-digits, leading `91` on 12-digit numbers, or leading `0` on 11-digit numbers) to 10 digits before insert. A concurrent duplicate insert raises PostgreSQL unique violation `P2002`, which is mapped to `DuplicateLeadError` (HTTP `409`).

## 3. Webhook Security, Idempotency, and Protected Routes

Core implementations: [src/lib/payments.ts](../src/lib/payments.ts), [src/lib/webhook-security.ts](../src/lib/webhook-security.ts), and [src/lib/auth.ts](../src/lib/auth.ts).

### Pending Subscription Creation

Creating a subscription order (`POST /api/subscribe`) only inserts a `SubscriptionPayment` row with `status = PENDING`. It does not set `subscriptionStatus = ACTIVE` and does not reset `leadsUsedInPeriod`. Quota resets happen strictly inside verified webhook processing.

### Signature Verification

Incoming requests to `POST /api/webhook/payment-success` are read as the raw text body before JSON parsing:
1. Read `x-webhook-signature` (supports raw 64-character lowercase/uppercase hex or `sha256=<hex>`).
2. Compute HMAC-SHA256 over the raw body with `WEBHOOK_SECRET`.
3. Compare raw digest bytes using `crypto.timingSafeEqual`.
4. If missing or invalid, write an audit row to `PaymentWebhookEvent` with `signatureValid = false` and `status = INVALID_SIGNATURE`, emit `WEBHOOK_INVALID_SIGNATURE`, and return HTTP `401` without touching `SubscriptionPayment` or `ServiceProvider`.

When logging an invalid-signature event that includes a payload `eventId`, a random suffix (`__invalid_<uuid>`) is appended to the stored `eventId`. This prevents an unauthenticated caller from poisoning the unique `eventId` column and blocking a later legitimate webhook with the same ID.

### Dual-Layer Idempotency

After signature verification and Zod payload validation, processing runs in a transaction:

1. **Event-level idempotency (`eventId`)**: inserts the `PaymentWebhookEvent` row first. If the same `eventId` was already processed, `P2002` is caught, `WEBHOOK_DUPLICATE_IGNORED` is emitted, and the handler returns HTTP `200` with `duplicate: true` and `quotaReset: false`.
2. **Order-level idempotency (`orderId`)**: locks the `SubscriptionPayment` row `FOR UPDATE`.
   - On `payment.succeeded`: if `payment.status` is already `SUCCEEDED`, skips updating the provider and records `DUPLICATE_IGNORED` (`ORDER_ALREADY_SUCCEEDED`). This prevents double quota resets even if a gateway replays the same order under a *different* `eventId`.
   - On `payment.failed`: if `payment.status` is already `SUCCEEDED`, ignores the late failure (`LATE_FAILURE_FOR_SUCCEEDED_ORDER`). Otherwise marks the payment `FAILED` and leaves provider quota untouched.

### Protected `/test-tools` and Admin Endpoints

Administrative and testing endpoints require authentication checked by `verifyAdminRequest`:
- `x-admin-token` header matched against `ADMIN_TEST_TOKEN` using SHA-256 hashing + `crypto.timingSafeEqual`.
- Or the `prowider_admin_session` cookie containing an HMAC-SHA256 signed payload (`HttpOnly`, `SameSite=Lax`, `Secure` in production, 8-hour TTL).

Neither `WEBHOOK_SECRET` nor `ADMIN_TEST_TOKEN` is returned to clients. The `/test-tools` webhook simulator executes `processPaymentWebhook` server-side using the server's secret.

## 4. Real-Time Dashboard Updates

Core implementation: [src/lib/events.ts](../src/lib/events.ts).

Rather than relying on an in-memory pub/sub emitter (which breaks on serverless platforms and across restarts) or requiring a separate Redis broker, domain operations write rows to the PostgreSQL `RealtimeEvent` table inside the same transaction as the state change.

Events emitted:
- `LEAD_CREATED`, `LEAD_ALLOCATED`, `LEAD_PENDING_ALLOCATION`
- `LEAD_RETRY_ALLOCATED`, `LEAD_RETRY_PENDING`
- `NOTIFICATION_SENT`, `NOTIFICATION_FAILED`
- `PROVIDER_UPDATED`
- `PAYMENT_ORDER_CREATED`, `PAYMENT_SUCCEEDED`, `PAYMENT_FAILED`
- `WEBHOOK_DUPLICATE_IGNORED`, `WEBHOOK_INVALID_SIGNATURE`

`GET /api/events` streams these rows as Server-Sent Events (`text/event-stream`) using `afterId` / `Last-Event-ID` cursors with a periodic database poll and heartbeat comments. On the client, the dashboard subscribes via `EventSource` and falls back automatically to HTTP polling if the stream disconnects, so live updates continue working behind proxies or serverless timeouts.

## 5. Error Handling and Notification Recovery

Core implementation: [src/lib/notifications.ts](../src/lib/notifications.ts).

- Lead creation and provider assignments commit *before* any email notification is attempted.
- `dispatchNotificationsSafely` runs post-commit for each committed `LeadAssignment`. If a notification throws or fails deterministically (`[FAIL_EMAIL]` marker in the lead description or `forceFailEmail: true`), the error is recorded on the assignment row (`notificationStatus = FAILED`, `notificationError`, `notificationAttempts`, `lastAttemptAt`). The lead and assignments are never rolled back.
- `retryFailedNotifications` queries only existing `LeadAssignment` rows where `notificationStatus` is `FAILED` or `PENDING`, re-runs delivery, and updates the row in place. It never creates new `LeadAssignment` rows and never increments provider quota again.
- Re-running `prisma/seed.ts` preserves live `leadsUsedInPeriod`, `isActive`, `subscriptionStatus`, and `AllocationState.lastProviderCode` values.
