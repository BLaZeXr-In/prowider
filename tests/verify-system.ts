/**
 * End-to-end verification script for Prowider covering all 11 evaluation criteria.
 *
 * Usage:
 *   BASE_URL=http://localhost:3000 \
 *   ADMIN_TEST_TOKEN=<token> \
 *   WEBHOOK_SECRET=<secret> \
 *   npx tsx tests/verify-system.ts
 *
 * NOTE: Creates test leads, toggles provider quotas/statuses, and submits
 * test payments/webhooks against the target server's database. Run only
 * against a local or disposable test database.
 */

import assert from "node:assert/strict";
import { createHmac, randomInt, randomUUID } from "node:crypto";

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:3000").replace(
  /\/+$/,
  ""
);
const ADMIN_TEST_TOKEN = process.env.ADMIN_TEST_TOKEN?.trim();
const WEBHOOK_SECRET = process.env.WEBHOOK_SECRET?.trim();

if (!ADMIN_TEST_TOKEN) {
  console.error("ERROR: ADMIN_TEST_TOKEN environment variable is required.");
  process.exit(1);
}
if (!WEBHOOK_SECRET) {
  console.error("ERROR: WEBHOOK_SECRET environment variable is required.");
  process.exit(1);
}

interface ProviderSummary {
  id: string;
  code: string;
  name: string;
  email: string;
  isActive: boolean;
  subscriptionStatus: "ACTIVE" | "PENDING" | "EXPIRED" | "FAILED";
  monthlyQuota: number;
  leadsUsedInPeriod: number;
  remainingQuota: number;
  totalLeadsReceived: number;
  failedNotificationCount: number;
}

interface LeadAssignmentDto {
  id: string;
  leadId: string;
  providerId: string;
  assignmentRole: "MANDATORY" | "ROTATED";
  notificationStatus: "PENDING" | "SENT" | "FAILED";
  notificationError: string | null;
  notificationAttempts: number;
  provider: {
    id: string;
    code: string;
    name: string;
    email: string;
  };
}

interface CreateLeadResponse {
  lead: {
    id: string;
    customerName: string;
    mobileNumber: string;
    city: string;
    serviceId: string;
    allocationStatus: "ALLOCATED" | "PENDING_ALLOCATION";
    allocationReason: string | null;
    service: { code: string; name: string };
  };
  allocated: boolean;
  allocationStatus: "ALLOCATED" | "PENDING_ALLOCATION";
  allocationReason: string | null;
  lastProviderCode: string | null;
  assignments: LeadAssignmentDto[];
  notificationSummary: {
    total: number;
    sent: number;
    failed: number;
    pending: number;
  };
}

interface WebhookResponse {
  ok: boolean;
  status: string;
  duplicate: boolean;
  quotaReset: boolean;
  eventId: string;
  orderId: string | null;
  paymentId: string | null;
  paymentStatus: string | null;
  webhookEventId: string | null;
  error: string | null;
}

interface TestResult {
  name: string;
  passed: boolean;
  detail: string;
  durationMs: number;
}

const runTag = randomInt(100_000, 999_999);
let mobileSeq = 0;

function nextMobile(): string {
  mobileSeq += 1;
  // Valid 10-digit Indian-style mobile: 9 + 6-digit runTag + 3-digit sequence
  return `9${String(runTag).padStart(6, "0")}${String(mobileSeq).padStart(3, "0")}`;
}

function signBody(rawBody: string): string {
  return createHmac("sha256", WEBHOOK_SECRET!)
    .update(rawBody)
    .digest("hex");
}

async function apiJson<T>(
  path: string,
  init: RequestInit & { admin?: boolean } = {}
): Promise<{ status: number; data: T }> {
  const { admin = false, headers, ...rest } = init;
  const mergedHeaders = new Headers(headers);
  if (rest.body && !mergedHeaders.has("content-type")) {
    mergedHeaders.set("content-type", "application/json");
  }
  if (admin) {
    mergedHeaders.set("x-admin-token", ADMIN_TEST_TOKEN!);
  }

  const res = await fetch(`${BASE_URL}${path}`, {
    ...rest,
    headers: mergedHeaders,
  });

  const text = await res.text();
  let data: T;
  try {
    data = JSON.parse(text) as T;
  } catch {
    throw new Error(
      `Expected JSON from ${path} (HTTP ${res.status}), got: ${text.slice(0, 200)}`
    );
  }
  return { status: res.status, data };
}

async function getProviders(): Promise<ProviderSummary[]> {
  const res = await apiJson<{ items: ProviderSummary[] }>(
    "/api/providers?includeLeads=false"
  );
  assert.equal(res.status, 200, "GET /api/providers should return 200");
  return res.data.items;
}

async function getProviderByCode(code: string): Promise<ProviderSummary> {
  const providers = await getProviders();
  const found = providers.find((p) => p.code === code);
  assert.ok(found, `Provider ${code} not found`);
  return found;
}

async function resetAllProviders(providers: ProviderSummary[]): Promise<void> {
  await Promise.all(
    providers.map(async (p) => {
      const res = await apiJson(`/api/providers/${p.id}`, {
        method: "PATCH",
        admin: true,
        body: JSON.stringify({
          isActive: true,
          monthlyQuota: 10,
          leadsUsedInPeriod: 0,
          subscriptionStatus: "ACTIVE",
        }),
      });
      assert.equal(res.status, 200, `Failed to reset provider ${p.code}`);
    })
  );
}

async function submitLead(payload: {
  customerName: string;
  mobileNumber: string;
  city?: string;
  serviceCode: "SERVICE_1" | "SERVICE_2" | "SERVICE_3";
  description: string;
  forceFailEmail?: boolean;
}) {
  return apiJson<CreateLeadResponse>("/api/leads", {
    method: "POST",
    body: JSON.stringify({
      city: "Bengaluru",
      ...payload,
    }),
  });
}

async function createPendingOrder(providerCode: string) {
  const res = await apiJson<{
    payment: { id: string; orderId: string; status: string; amount: number; currency: string };
    provider: { id: string; code: string; leadsUsedInPeriod: number };
  }>("/api/subscribe", {
    method: "POST",
    body: JSON.stringify({ providerCode }),
  });
  assert.equal(res.status, 201, "POST /api/subscribe should return 201");
  assert.equal(res.data.payment.status, "PENDING");
  return res.data;
}

async function postSignedWebhook(
  payload: Record<string, unknown>,
  signatureOverride?: string
): Promise<{ status: number; data: WebhookResponse }> {
  const rawBody = JSON.stringify(payload);
  const sig = signatureOverride ?? `sha256=${signBody(rawBody)}`;
  return apiJson<WebhookResponse>("/api/webhook/payment-success", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-webhook-signature": sig,
    },
    body: rawBody,
  });
}

async function waitForSseEvent(
  triggerFn: () => Promise<void>,
  expectedTypes: Set<string>,
  timeoutMs = 10_000
): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(`${BASE_URL}/api/events`, {
      headers: { accept: "text/event-stream" },
      signal: controller.signal,
    });
    assert.equal(res.status, 200, "GET /api/events should return 200");
    assert.ok(res.body, "SSE response body must be readable");

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let triggered = false;

    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        throw new Error("SSE stream closed before expected event arrived");
      }
      buffer += decoder.decode(value, { stream: true });

      const frames = buffer.split("\n\n");
      buffer = frames.pop() ?? "";

      for (const frame of frames) {
        const eventLine = frame
          .split("\n")
          .find((line) => line.startsWith("event:"));
        if (!eventLine) continue;
        const eventType = eventLine.slice("event:".length).trim();

        if (eventType === "ready" && !triggered) {
          triggered = true;
          await triggerFn();
        } else if (expectedTypes.has(eventType)) {
          controller.abort();
          return eventType;
        }
      }
    }
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

async function main() {
  console.log(`Running Prowider end-to-end verification against ${BASE_URL}\n`);

  const results: TestResult[] = [];
  const runTest = async (name: string, fn: () => Promise<string>) => {
    const started = Date.now();
    try {
      const detail = await fn();
      results.push({
        name,
        passed: true,
        detail,
        durationMs: Date.now() - started,
      });
      console.log(`PASS  ${name} (${Date.now() - started}ms) — ${detail}`);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      results.push({
        name,
        passed: false,
        detail,
        durationMs: Date.now() - started,
      });
      console.error(`FAIL  ${name} (${Date.now() - started}ms) — ${detail}`);
    }
  };

  // Preflight: health & admin token sanity
  const health = await apiJson<{ status: string; db: string; counts: Record<string, number> }>(
    "/api/health"
  );
  assert.equal(health.status, 200, "Health endpoint must return 200");
  assert.equal(health.data.db, "connected", "Database must be connected");
  assert.equal(health.data.counts.services, 3, "Expected 3 seeded services");
  assert.equal(health.data.counts.providers, 8, "Expected 8 seeded providers");

  const unauthRes = await apiJson("/api/test/pending");
  assert.equal(
    unauthRes.status,
    401,
    "Protected endpoint /api/test/pending must reject unauthenticated requests with 401"
  );

  const providers = await getProviders();

  try {
    const sharedMobile = nextMobile();
    let failedNotifLeadId = "";

    await runTest("1. Enquiry form submission", async () => {
      await resetAllProviders(providers);
      const res = await submitLead({
        customerName: "Verify Customer 1",
        mobileNumber: sharedMobile,
        serviceCode: "SERVICE_1",
        description: "End-to-end verification enquiry for Service 1",
      });
      assert.equal(res.status, 201);
      assert.equal(res.data.allocated, true);
      assert.equal(res.data.allocationStatus, "ALLOCATED");
      assert.equal(res.data.assignments.length, 3);
      assert.equal(res.data.notificationSummary.sent, 3);
      assert.equal(res.data.notificationSummary.failed, 0);
      return `lead=${res.data.lead.id} assigned=[${res.data.assignments
        .map((a) => `${a.provider.code}:${a.assignmentRole}`)
        .join(", ")}]`;
    });

    await runTest("2. Duplicate mobile + service blocked", async () => {
      // Include +91 formatting to verify normalization before unique check.
      const res = await submitLead({
        customerName: "Duplicate Customer",
        mobileNumber: `+91 ${sharedMobile.slice(0, 5)}-${sharedMobile.slice(5)}`,
        serviceCode: "SERVICE_1",
        description: "Should be blocked as duplicate",
      });
      assert.equal(res.status, 409);
      assert.equal((res.data as unknown as { code?: string }).code, "DUPLICATE_LEAD");
      return `rejected +91 formatted duplicate mobile ${sharedMobile} on SERVICE_1 (HTTP 409)`;
    });

    await runTest("3. Same mobile, different service allowed", async () => {
      const res = await submitLead({
        customerName: "Verify Customer 1 S2",
        mobileNumber: sharedMobile,
        serviceCode: "SERVICE_2",
        description: "Same mobile requesting Service 2",
      });
      assert.equal(res.status, 201);
      assert.equal(res.data.allocated, true);
      assert.equal(res.data.assignments.length, 3);
      return `allowed ${sharedMobile} on SERVICE_2 -> ${res.data.assignments
        .map((a) => a.provider.code)
        .join(", ")}`;
    });

    await runTest("4. Mandatory providers exact for S1/S2/S3", async () => {
      await resetAllProviders(providers);
      const s1 = await submitLead({
        customerName: "Mandatory Check S1",
        mobileNumber: nextMobile(),
        serviceCode: "SERVICE_1",
        description: "Check S1 mandatory",
      });
      const s2 = await submitLead({
        customerName: "Mandatory Check S2",
        mobileNumber: nextMobile(),
        serviceCode: "SERVICE_2",
        description: "Check S2 mandatory",
      });
      const s3 = await submitLead({
        customerName: "Mandatory Check S3",
        mobileNumber: nextMobile(),
        serviceCode: "SERVICE_3",
        description: "Check S3 mandatory",
      });

      const mandatoryCodes = (r: CreateLeadResponse) =>
        r.assignments
          .filter((a) => a.assignmentRole === "MANDATORY")
          .map((a) => a.provider.code)
          .sort();

      assert.deepEqual(mandatoryCodes(s1.data), ["PROVIDER_1"]);
      assert.deepEqual(mandatoryCodes(s2.data), ["PROVIDER_5"]);
      assert.deepEqual(mandatoryCodes(s3.data), ["PROVIDER_1", "PROVIDER_4"]);
      assert.equal(s1.data.assignments.length, 3);
      assert.equal(s2.data.assignments.length, 3);
      assert.equal(s3.data.assignments.length, 3);
      return "S1=[P1], S2=[P5], S3=[P1,P4], 3 total each";
    });

    await runTest("5. Rotating round-robin fairness", async () => {
      await resetAllProviders(providers);

      const s1Counts = new Map<string, number>([
        ["PROVIDER_2", 0],
        ["PROVIDER_3", 0],
        ["PROVIDER_4", 0],
      ]);
      for (let i = 0; i < 3; i++) {
        const res = await submitLead({
          customerName: `Rotation S1 #${i + 1}`,
          mobileNumber: nextMobile(),
          serviceCode: "SERVICE_1",
          description: "Round-robin check S1",
        });
        assert.equal(res.status, 201);
        const rotated = res.data.assignments.filter(
          (a) => a.assignmentRole === "ROTATED"
        );
        assert.equal(rotated.length, 2);
        for (const a of rotated) {
          assert.ok(s1Counts.has(a.provider.code), `Unexpected S1 rotated provider ${a.provider.code}`);
          s1Counts.set(a.provider.code, (s1Counts.get(a.provider.code) ?? 0) + 1);
        }
      }
      assert.deepEqual(Object.fromEntries(s1Counts), {
        PROVIDER_2: 2,
        PROVIDER_3: 2,
        PROVIDER_4: 2,
      });

      const s3Counts = new Map<string, number>([
        ["PROVIDER_2", 0],
        ["PROVIDER_3", 0],
        ["PROVIDER_5", 0],
        ["PROVIDER_6", 0],
        ["PROVIDER_7", 0],
        ["PROVIDER_8", 0],
      ]);
      for (let i = 0; i < 6; i++) {
        const res = await submitLead({
          customerName: `Rotation S3 #${i + 1}`,
          mobileNumber: nextMobile(),
          serviceCode: "SERVICE_3",
          description: "Round-robin check S3",
        });
        assert.equal(res.status, 201);
        const rotated = res.data.assignments.filter(
          (a) => a.assignmentRole === "ROTATED"
        );
        assert.equal(rotated.length, 1);
        const code = rotated[0].provider.code;
        assert.ok(s3Counts.has(code), `Unexpected S3 rotated provider ${code}`);
        s3Counts.set(code, (s3Counts.get(code) ?? 0) + 1);
      }
      for (const [code, count] of s3Counts.entries()) {
        assert.equal(count, 1, `Expected ${code} to get exactly 1 S3 rotated slot, got ${count}`);
      }

      return "S1 3-lead cycle: P2=2 P3=2 P4=2; S3 6-lead cycle: 1 each";
    });

    await runTest("6. Quota ceiling 10 enforced (no partial allocation)", async () => {
      await resetAllProviders(providers);
      for (let i = 0; i < 10; i++) {
        const res = await submitLead({
          customerName: `Quota Fill #${i + 1}`,
          mobileNumber: nextMobile(),
          serviceCode: "SERVICE_1",
          description: "Quota ceiling test",
        });
        assert.equal(res.status, 201);
        assert.equal(res.data.allocated, true);
      }

      const eleventh = await submitLead({
        customerName: "Quota Overflow #11",
        mobileNumber: nextMobile(),
        serviceCode: "SERVICE_1",
        description: "Should be PENDING_ALLOCATION",
      });
      assert.equal(eleventh.status, 201);
      assert.equal(eleventh.data.allocated, false);
      assert.equal(eleventh.data.allocationStatus, "PENDING_ALLOCATION");
      assert.equal(eleventh.data.assignments.length, 0);
      assert.ok(
        eleventh.data.allocationReason?.includes("PROVIDER_1"),
        `Expected reason to mention PROVIDER_1, got: ${eleventh.data.allocationReason}`
      );

      const p1 = await getProviderByCode("PROVIDER_1");
      assert.equal(p1.leadsUsedInPeriod, 10);
      return `11th lead pending (0 assignments); PROVIDER_1 stuck cleanly at 10/10`;
    });

    await runTest("7. 20 concurrent leads burst integrity", async () => {
      await resetAllProviders(providers);

      const requests = Array.from({ length: 20 }, (_, i) =>
        submitLead({
          customerName: `Burst #${i + 1}`,
          mobileNumber: nextMobile(),
          serviceCode: "SERVICE_1",
          description: `Concurrent burst lead #${i + 1}`,
        })
      );

      const outcomes = await Promise.allSettled(requests);
      let allocated = 0;
      let pending = 0;
      let unexpected = 0;

      for (const outcome of outcomes) {
        if (outcome.status !== "fulfilled" || outcome.value.status !== 201) {
          unexpected += 1;
          continue;
        }
        const body = outcome.value.data;
        if (body.allocated) {
          allocated += 1;
          assert.equal(body.assignments.length, 3, "Allocated lead must have 3 assignments");
          const uniqueCodes = new Set(body.assignments.map((a) => a.provider.code));
          assert.equal(uniqueCodes.size, 3, "Assigned providers must be distinct");
          assert.ok(uniqueCodes.has("PROVIDER_1"), "SERVICE_1 must include PROVIDER_1");
        } else {
          pending += 1;
          assert.equal(body.allocationStatus, "PENDING_ALLOCATION");
          assert.equal(body.assignments.length, 0, "Pending lead must have 0 assignments");
        }
      }

      assert.equal(unexpected, 0, `Unexpected errors in burst: ${unexpected}`);
      assert.equal(allocated, 10, `Expected exactly 10 allocated, got ${allocated}`);
      assert.equal(pending, 10, `Expected exactly 10 pending, got ${pending}`);

      const afterProviders = await getProviders();
      for (const p of afterProviders) {
        assert.ok(
          p.leadsUsedInPeriod <= p.monthlyQuota,
          `${p.code} exceeded quota: ${p.leadsUsedInPeriod}/${p.monthlyQuota}`
        );
      }
      const p1 = afterProviders.find((p) => p.code === "PROVIDER_1")!;
      assert.equal(p1.leadsUsedInPeriod, 10);
      return `10 allocated, 10 pending, 0 errors, no provider > 10`;
    });

    await runTest("8. SSE event emission (/api/events)", async () => {
      const eventType = await waitForSseEvent(
        async () => {
          await submitLead({
            customerName: "SSE Trigger",
            mobileNumber: nextMobile(),
            serviceCode: "SERVICE_2",
            description: "Should emit SSE event",
          });
        },
        new Set(["LEAD_CREATED", "LEAD_ALLOCATED", "LEAD_PENDING_ALLOCATION"]),
        10_000
      );
      return `received live SSE event: ${eventType}`;
    });

    // Shared order for Tests 9 and 10 (PROVIDER_1 starts at 10/10 after Test 7)
    const p1Order = await createPendingOrder("PROVIDER_1");
    const p1OrderId = p1Order.payment.orderId;
    const successEventId = `evt_verify_ok_${randomUUID()}`;

    await runTest("9. Invalid webhook signature rejected", async () => {
      const beforeP1 = await getProviderByCode("PROVIDER_1");
      assert.equal(beforeP1.leadsUsedInPeriod, 10, "Pending order must not reset quota");

      const res = await postSignedWebhook(
        {
          eventId: successEventId,
          eventType: "payment.succeeded",
          orderId: p1OrderId,
          amount: p1Order.payment.amount,
          currency: p1Order.payment.currency,
        },
        "sha256=" + "0".repeat(64)
      );

      assert.equal(res.status, 401);
      assert.equal(res.data.status, "INVALID_SIGNATURE");
      assert.equal(res.data.quotaReset, false);

      const afterP1 = await getProviderByCode("PROVIDER_1");
      assert.equal(afterP1.leadsUsedInPeriod, 10, "Invalid webhook must not reset quota");

      const audit = await apiJson<{
        webhookEvents: Array<{ orderId: string | null; status: string; signatureValid: boolean }>;
      }>("/api/test/payments?limit=20", { admin: true });
      assert.equal(audit.status, 200);
      assert.ok(
        audit.data.webhookEvents.some(
          (e) =>
            e.orderId === p1OrderId &&
            e.status === "INVALID_SIGNATURE" &&
            e.signatureValid === false
        ),
        "Invalid webhook attempt must be recorded in PaymentWebhookEvent"
      );

      return `rejected 401 & audited; PROVIDER_1 remained 10/10`;
    });

    await runTest("10. Duplicate & cross-eventId webhooks prevent double reset", async () => {
      // Valid first webhook (reuses successEventId to confirm invalid-sig didn't poison eventId!)
      const first = await postSignedWebhook({
        eventId: successEventId,
        eventType: "payment.succeeded",
        orderId: p1OrderId,
        amount: p1Order.payment.amount,
        currency: p1Order.payment.currency,
      });
      assert.equal(first.status, 200);
      assert.equal(first.data.status, "PROCESSED");
      assert.equal(first.data.duplicate, false);
      assert.equal(first.data.quotaReset, true);

      const afterReset = await getProviderByCode("PROVIDER_1");
      assert.equal(afterReset.leadsUsedInPeriod, 0);

      // Consume 1 lead so any double reset back to 0 is immediately detectable.
      const bump = await submitLead({
        customerName: "Post-Reset Lead",
        mobileNumber: nextMobile(),
        serviceCode: "SERVICE_1",
        description: "Verify replay does not reset quota to 0",
      });
      assert.equal(bump.status, 201);
      assert.equal(bump.data.allocated, true);
      const afterBump = await getProviderByCode("PROVIDER_1");
      assert.equal(afterBump.leadsUsedInPeriod, 1);

      // Exact same eventId replay
      const dupSameEvent = await postSignedWebhook({
        eventId: successEventId,
        eventType: "payment.succeeded",
        orderId: p1OrderId,
        amount: p1Order.payment.amount,
        currency: p1Order.payment.currency,
      });
      assert.equal(dupSameEvent.status, 200);
      assert.equal(dupSameEvent.data.status, "DUPLICATE_IGNORED");
      assert.equal(dupSameEvent.data.duplicate, true);
      assert.equal(dupSameEvent.data.quotaReset, false);

      // Different eventId for same already-SUCCEEDED orderId
      const dupDifferentEvent = await postSignedWebhook({
        eventId: `evt_verify_cross_${randomUUID()}`,
        eventType: "payment.succeeded",
        orderId: p1OrderId,
        amount: p1Order.payment.amount,
        currency: p1Order.payment.currency,
      });
      assert.equal(dupDifferentEvent.status, 200);
      assert.equal(dupDifferentEvent.data.status, "DUPLICATE_IGNORED");
      assert.equal(dupDifferentEvent.data.duplicate, true);
      assert.equal(dupDifferentEvent.data.quotaReset, false);

      // Late payment.failed for already-SUCCEEDED orderId
      const lateFailed = await postSignedWebhook({
        eventId: `evt_verify_latefail_${randomUUID()}`,
        eventType: "payment.failed",
        orderId: p1OrderId,
        amount: p1Order.payment.amount,
        currency: p1Order.payment.currency,
      });
      assert.equal(lateFailed.status, 200);
      assert.equal(lateFailed.data.duplicate, true);
      assert.equal(lateFailed.data.paymentStatus, "SUCCEEDED");
      assert.equal(lateFailed.data.quotaReset, false);

      const finalP1 = await getProviderByCode("PROVIDER_1");
      assert.equal(finalP1.leadsUsedInPeriod, 1, "Replays must never reset quota again");
      return "reset once (10->0), bumped to 1, blocked same-eventId, cross-eventId & late-failure";
    });

    await runTest("11. Failed payment leaves quota intact", async () => {
      const p5 = await getProviderByCode("PROVIDER_5");
      await apiJson(`/api/providers/${p5.id}`, {
        method: "PATCH",
        admin: true,
        body: JSON.stringify({ leadsUsedInPeriod: 4 }),
      });

      const order = await createPendingOrder("PROVIDER_5");
      const res = await postSignedWebhook({
        eventId: `evt_verify_fail_${randomUUID()}`,
        eventType: "payment.failed",
        orderId: order.payment.orderId,
        amount: order.payment.amount,
        currency: order.payment.currency,
      });

      assert.equal(res.status, 200);
      assert.equal(res.data.status, "PROCESSED");
      assert.equal(res.data.paymentStatus, "FAILED");
      assert.equal(res.data.quotaReset, false);

      const afterP5 = await getProviderByCode("PROVIDER_5");
      assert.equal(afterP5.leadsUsedInPeriod, 4, "Failed payment must leave quota intact");
      return `payment=FAILED, quotaReset=false, PROVIDER_5 stayed 4/10`;
    });

    await runTest("12. Failed notification logged & retried without duplicates", async () => {
      await resetAllProviders(providers);

      // Use forceFailEmail (without [FAIL_EMAIL] marker) so retry succeeds cleanly.
      const created = await submitLead({
        customerName: "Notif Retry Customer",
        mobileNumber: nextMobile(),
        serviceCode: "SERVICE_1",
        description: "Verify email failure logging and clean retry",
        forceFailEmail: true,
      });

      assert.equal(created.status, 201);
      assert.equal(created.data.allocated, true);
      assert.equal(created.data.assignments.length, 3);
      assert.equal(created.data.notificationSummary.failed, 3);
      failedNotifLeadId = created.data.lead.id;

      for (const a of created.data.assignments) {
        assert.equal(a.notificationStatus, "FAILED");
        assert.equal(a.notificationAttempts, 1);
        assert.ok(a.notificationError, "Expected logged notification error");
      }

      const p1BeforeRetry = await getProviderByCode("PROVIDER_1");
      assert.equal(p1BeforeRetry.leadsUsedInPeriod, 1);

      const retryRes = await apiJson<{
        matchedCount: number;
        attemptedCount: number;
        succeededCount: number;
        failedCount: number;
      }>(`/api/leads/${failedNotifLeadId}/retry-notifications`, {
        method: "POST",
        admin: true,
        body: JSON.stringify({}),
      });
      assert.equal(retryRes.status, 200);
      assert.equal(retryRes.data.matchedCount, 3);
      assert.equal(retryRes.data.succeededCount, 3);
      assert.equal(retryRes.data.failedCount, 0);

      const leadDetail = await apiJson<{
        assignments: Array<{
          notificationStatus: string;
          notificationAttempts: number;
        }>;
      }>(`/api/leads/${failedNotifLeadId}`);
      assert.equal(leadDetail.status, 200);
      assert.equal(
        leadDetail.data.assignments.length,
        3,
        "Retry must never create duplicate LeadAssignment rows"
      );
      for (const a of leadDetail.data.assignments) {
        assert.equal(a.notificationStatus, "SENT");
        assert.equal(a.notificationAttempts, 2);
      }

      const p1AfterRetry = await getProviderByCode("PROVIDER_1");
      assert.equal(
        p1AfterRetry.leadsUsedInPeriod,
        1,
        "Retry must never increment provider quota"
      );

      return "3 failed logged (attempt 1) -> retried to SENT (attempt 2), 3 assignments, quota unchanged";
    });
  } finally {
    await resetAllProviders(providers).catch((err) => {
      console.warn("Warning: failed to reset providers in finally block:", err);
    });
  }

  const passedCount = results.filter((r) => r.passed).length;
  const failedCount = results.length - passedCount;

  console.log("\n=== Verification Summary ===");
  console.log(`Total: ${results.length} | Passed: ${passedCount} | Failed: ${failedCount}`);

  if (failedCount > 0) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error("Fatal verification error:", error);
  process.exit(1);
});
