# Prowider

Service enquiry intake and automated 3-provider lead distribution built with Next.js 15, TypeScript, Prisma, and PostgreSQL (NeonDB).

- **Live Demo:** https://prowider-beta.vercel.app
- **GitHub Repository:** https://github.com/BLaZeXr-In/prowider
- **Routes:** [Overview](https://prowider-beta.vercel.app/) · [Request Service](https://prowider-beta.vercel.app/request-service) · [Dashboard](https://prowider-beta.vercel.app/dashboard) · [Test Tools](https://prowider-beta.vercel.app/test-tools) *(protected by `ADMIN_TEST_TOKEN`)*

## Overview

Prowider accepts public service enquiries without requiring login or provider selection, deduplicates submissions per mobile number and service, routes each lead to exactly 3 providers (mandatory providers plus round-robin rotating providers within monthly quota), logs email delivery attempts, supports signed and idempotent payment webhooks for quota resets, and updates the shared provider dashboard in real time.

### Application Routes

- `/` — Overview hub with the current routing rules from the database.
- `/request-service` — Public customer enquiry form (no authentication required).
- `/dashboard` — Shared dashboard for all 8 providers with search, service filtering, per-provider pagination, quota usage, and live SSE/polling updates.
- `/test-tools` — Protected testing panel (requires `ADMIN_TEST_TOKEN`) for single/concurrent lead generation, provider active toggles, subscription creation, signed/duplicate/invalid webhook simulation, pending allocation retries, failed notification retries, and webhook audit history.

### Routing Rules (Seeded)

| Service | Mandatory Providers | Rotating Pool | Picked (Round-Robin) | Total Assigned |
| --- | --- | --- | --- | --- |
| Service 1 (`SERVICE_1`) | Provider 1 | Providers 2, 3, 4 | 2 | 3 |
| Service 2 (`SERVICE_2`) | Provider 5 | Providers 6, 7, 8 | 2 | 3 |
| Service 3 (`SERVICE_3`) | Providers 1, 4 | Providers 2, 3, 5, 6, 7, 8 | 1 | 3 |

Each provider has a default monthly quota of `10` leads.

## Tech Stack

- **Framework:** Next.js 15 (App Router), React 19, TypeScript
- **Styling:** Tailwind CSS v4, Lucide icons
- **Database:** PostgreSQL with Prisma ORM 6 (`prisma/schema.prisma` + SQL migration)
- **Validation:** Zod
- **Real-time:** PostgreSQL-backed `RealtimeEvent` table streamed via Server-Sent Events (SSE) with polling fallback
- **Security:** HMAC-SHA256 webhook verification (`crypto.timingSafeEqual`), HMAC-signed HTTP-only session cookie + `x-admin-token` header for protected endpoints

## Local Setup

### Prerequisites

- Node.js 20+ and npm
- PostgreSQL 15+ (NeonDB recommended; local PostgreSQL or Docker also works)

### 1. Install dependencies

```bash
cd prowider
npm install
```

### 2. Configure environment variables

Copy `.env.example` to `.env` and fill in your values:

```bash
cp .env.example .env
```

On Windows PowerShell:

```powershell
Copy-Item .env.example .env
```

Generate strong random secrets for `WEBHOOK_SECRET` and `ADMIN_TEST_TOKEN`:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

### Environment Variables

| Variable | Required | Description |
| --- | --- | --- |
| `DATABASE_URL` | Yes | PostgreSQL connection string used at runtime (pooled NeonDB URL with `-pooler`). |
| `DIRECT_URL` | Recommended | Direct (non-pooled) PostgreSQL connection string for Prisma migrations/`db push` on NeonDB. Can match `DATABASE_URL` locally. |
| `WEBHOOK_SECRET` | Yes | HMAC-SHA256 secret used to sign and verify `x-webhook-signature` on `POST /api/webhook/payment-success`. |
| `ADMIN_TEST_TOKEN` | Yes | Secret token required to sign into `/test-tools` and call protected admin/test routes via `x-admin-token`. |
| `NEXT_PUBLIC_APP_URL` | No | Public base URL of the app (defaults to `http://localhost:3000`). |

### 3. Set up and seed the database

Run the combined setup script (generates Prisma Client, pushes the schema, and seeds Services 1–3, Providers 1–8, mappings, and `AllocationState`):

```bash
npm run db:setup
```

Or run the steps individually:

```bash
npm run db:generate
npm run db:push
npm run db:seed
```

To apply the versioned SQL migration instead of `db push` on a fresh database:

```bash
npx prisma migrate deploy
npm run db:seed
```

Re-running `npm run db:seed` is idempotent and preserves live provider quotas, active flags, subscription statuses, and round-robin rotation pointers.

### 4. Start the development server

```bash
npm run dev
```

Open `http://localhost:3000`.

### 5. Verification scripts

```bash
npm run typecheck
npm run build
```

End-to-end verification against a running server and PostgreSQL database:

```bash
BASE_URL=http://localhost:3000 ADMIN_TEST_TOKEN=your-token WEBHOOK_SECRET=your-secret npx tsx tests/verify-system.ts
```

Note: the verification script creates test leads, toggles providers during quota/pending checks, and tests payments/webhooks against the target database. Run it against a disposable local or staging database.

## Deployment (Vercel + NeonDB)

1. Provision a **NeonDB** database (any standard PostgreSQL 15+ host also works).
2. Configure connection strings from the Neon dashboard:
   - Set `DATABASE_URL` to the **pooled** connection string (hostname contains `-pooler`).
   - Set `DIRECT_URL` to the **direct (unpooled)** connection string for Prisma schema pushes and migrations.
3. Run schema setup and seed once against the target database:
   ```bash
   npx prisma migrate deploy
   npm run db:seed
   ```
4. Deploy the `prowider` folder to Vercel (set **Root Directory** to `prowider` if deploying from a parent repository) with these environment variables:
   - `DATABASE_URL`
   - `DIRECT_URL`
   - `WEBHOOK_SECRET`
   - `ADMIN_TEST_TOKEN`
   - `NEXT_PUBLIC_APP_URL` (your deployed `https://...` URL)
5. Confirm health at `GET /api/health` (`{ "status": "ok", "db": "connected", ... }`).
6. On serverless hosts where long-lived SSE connections may hit execution limits, the dashboard automatically falls back to polling without dropping updates.

## Assumptions

- **Service Type on the public form:** The public enquiry form (`/request-service`) requires no login and no provider selection. It does include a **Service Type** selector (`Service 1`, `Service 2`, or `Service 3`) because both duplicate prevention (`UNIQUE [mobileNumber, serviceId]`) and the 3-provider mandatory/rotating allocation rules depend on which service was requested.
- **Email notifications:** Notification delivery is simulated in [src/lib/notifications.ts](src/lib/notifications.ts) and logged per `LeadAssignment`. Including `[FAIL_EMAIL]` in the lead description (or passing `forceFailEmail: true` from `/test-tools`) deterministically simulates an SMTP failure so recovery and retry flows can be evaluated without external email credentials.
- **Payment currency units:** `SubscriptionPayment.amount` is stored in minor currency units (paise for `INR`). The default subscription amount is `99900` (`₹999.00`).
- **Quota period reset:** A verified `payment.succeeded` webhook marks the payment `SUCCEEDED`, sets the provider's `subscriptionStatus` to `ACTIVE`, resets `leadsUsedInPeriod` to `0`, and updates `quotaPeriodStart`.

## Documentation

- [Architecture](docs/ARCHITECTURE.md) — Schema constraints, locking/concurrency model, round-robin persistence, webhook security, SSE fallback, and notification recovery.
- [API Reference](docs/API.md) — Exact endpoints, request/response shapes, status codes, and authentication rules.

## Submission Checklist

- [x] `.env` configured locally with PostgreSQL (NeonDB), `WEBHOOK_SECRET`, and `ADMIN_TEST_TOKEN` (not committed)
- [x] `npm run db:setup` executed cleanly on target PostgreSQL database
- [x] `npm run typecheck` and `npm run build` pass with zero errors
- [x] `GET /api/health` returns `200` with `db: "connected"`
- [x] Public form `/request-service` submits enquiries and rejects duplicate `(mobileNumber, serviceId)`
- [x] Dashboard `/dashboard` renders all 8 providers with live updates, search, filter, and pagination
- [x] `/test-tools` verifies concurrent lead bursts, quota cap of 10, invalid/duplicate/failed webhooks, and notification retry
- [x] `npx tsx tests/verify-system.ts` passes all 12/12 assertions against live production (`https://prowider-beta.vercel.app`)
