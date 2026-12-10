/**
 * Ported from apps/shared-ui/src/platform.js - see that file for the full
 * original design-rationale comments (pure fetch, no data-fetching
 * library, Decimal-as-string handling for money fields, the documented
 * gateway deviation). This is NOT a fork meant to diverge - if the real
 * shared-ui file changes, re-sync this one by hand (no build tooling
 * currently shares code between the Vite web workspace and this Expo app -
 * see this app's AGENTS.md for why apps/borewell-native is deliberately
 * excluded from the root npm workspace).
 *
 * Every function body below is copied verbatim from shared-ui/platform.js
 * - confirmed there is no browser-only API anywhere in it (no window,
 * document, localStorage) before porting, so this was a mechanical copy,
 * not a rewrite. The ONLY real adaptation is the env var section below:
 * Vite's `import.meta.env.VITE_*` doesn't exist in Expo's bundler at all
 * (it's not just unavailable at runtime - it's a build-time syntax error
 * in this environment). Expo's actual convention is
 * `process.env.EXPO_PUBLIC_*` - any env var prefixed EXPO_PUBLIC_ in a
 * .env file at the project root is inlined at build time. See
 * https://docs.expo.dev/guides/environment-variables/ (verify against
 * current docs before relying on this - Expo's own scaffolded AGENTS.md
 * in this same directory says exactly that: "Expo HAS CHANGED, read
 * versioned docs before writing code").
 */

import { requestJson } from "./http";

export const PLATFORM_SPINE_URL =
  process.env.EXPO_PUBLIC_PLATFORM_SPINE_URL || "http://localhost:8001";
export const QUOTATION_URL =
  process.env.EXPO_PUBLIC_QUOTATION_URL || "http://localhost:8002";
export const RESOURCE_NETWORK_URL =
  process.env.EXPO_PUBLIC_RESOURCE_NETWORK_URL || "http://localhost:8003";
export const PAYMENTS_URL =
  process.env.EXPO_PUBLIC_PAYMENTS_URL || "http://localhost:8004";

/**
 * Demo mode: an in-memory stand-in for the four services, so the app can be
 * opened and clicked through without any backend (services/demo.js).
 *
 * In DEVELOPMENT (Expo Go, `npm run web`) it is on by default when no backend
 * URL is configured, because the "localhost" default below cannot reach a
 * backend from a simulator or a phone anyway - an app that shows a connection
 * error on first launch would just look broken. EXPO_PUBLIC_DEMO=0 forces the
 * real services, EXPO_PUBLIC_DEMO=1 forces demo mode.
 *
 * In a RELEASE build it is never implicit: only EXPO_PUBLIC_DEMO=1 turns it
 * on. The demo backend accepts any email with no password and fakes payments,
 * so a store build that merely forgot its backend URL must fail loudly (see
 * assertReleaseConfig) rather than ship that. Every screen shows a DEMO chip
 * while it is on.
 */
export const DEMO_MODE =
  process.env.EXPO_PUBLIC_DEMO === "1" ||
  (__DEV__ &&
    process.env.EXPO_PUBLIC_DEMO !== "0" &&
    !process.env.EXPO_PUBLIC_PLATFORM_SPINE_URL);

/**
 * Fail-fast configuration check for release builds (runs at import time).
 *  - every backend URL must be set explicitly (no silent "localhost" default);
 *  - every backend URL must be https:// - passwords and session tokens cross
 *    this connection - unless the build opts in with
 *    EXPO_PUBLIC_ALLOW_INSECURE_HTTP=1 (the "lan" EAS profile does, for
 *    testing against a dev machine on the same network).
 * Pure function of its inputs so it can be reasoned about without a device.
 */
export function assertReleaseConfig({ isDev, demo, allowInsecure, urls }) {
  if (isDev || demo) return;
  for (const [name, url] of Object.entries(urls)) {
    if (!url) {
      throw new Error(
        `Release build is missing ${name}. Set it in the EAS build profile ` +
          "(see eas.json); a release build never falls back to demo mode or localhost."
      );
    }
    if (!allowInsecure && !/^https:\/\//i.test(url)) {
      throw new Error(
        `${name} must start with https:// in a release build (got "${url}"). ` +
          "Set EXPO_PUBLIC_ALLOW_INSECURE_HTTP=1 only for a LAN test build."
      );
    }
  }
}

assertReleaseConfig({
  isDev: __DEV__,
  demo: DEMO_MODE,
  allowInsecure: process.env.EXPO_PUBLIC_ALLOW_INSECURE_HTTP === "1",
  urls: {
    EXPO_PUBLIC_PLATFORM_SPINE_URL: process.env.EXPO_PUBLIC_PLATFORM_SPINE_URL,
    EXPO_PUBLIC_QUOTATION_URL: process.env.EXPO_PUBLIC_QUOTATION_URL,
    EXPO_PUBLIC_RESOURCE_NETWORK_URL: process.env.EXPO_PUBLIC_RESOURCE_NETWORK_URL,
    EXPO_PUBLIC_PAYMENTS_URL: process.env.EXPO_PUBLIC_PAYMENTS_URL,
  },
});

// "localhost" above will NOT reach your backend from a real device or
// even the iOS Simulator/Android Emulator in many setups - localhost
// inside the emulator/simulator/device refers to ITSELF, not your
// development machine. For local development against `make up`'s dev
// stack, set these in a .env file at this app's root (gitignored, same
// as .env.prod is at the repo root - see that file's own .gitignore
// entry for the pattern) to your machine's real LAN IP, e.g.
// EXPO_PUBLIC_PLATFORM_SPINE_URL=http://192.168.1.50:8001 - not
// something this file can detect or default correctly on its own.

const request = requestJson;

// --- platform-spine: jobs ---

export async function createJob(platformSpineUrl, token, { lat, lng, jobType }) {
  return request(platformSpineUrl, "/v1/jobs", {
    method: "POST",
    token,
    body: { location: { lat, lng }, job_type: jobType },
  });
}

/**
 * A contractor opens a job for a customer who came in person and has no
 * account (contractor/admin only). The server gives the job its own customer
 * id and marks it walk_in; the contractor then approves the quote for the
 * customer and records the cash (recordWalkInCash). POST /v1/jobs/walk-in.
 */
export async function createWalkInJob(
  platformSpineUrl,
  token,
  { customerName, customerPhone, lat, lng, jobType }
) {
  return request(platformSpineUrl, "/v1/jobs/walk-in", {
    method: "POST",
    token,
    body: {
      customer_name: customerName,
      customer_phone: customerPhone,
      location: { lat, lng },
      job_type: jobType,
    },
  });
}

export async function listMyJobs(platformSpineUrl, token) {
  return request(platformSpineUrl, "/v1/jobs", { token });
}

export async function getJob(platformSpineUrl, token, jobId) {
  return request(platformSpineUrl, `/v1/jobs/${jobId}`, { token });
}

export async function updateJobStatus(platformSpineUrl, token, jobId, newStatus) {
  return request(platformSpineUrl, `/v1/jobs/${jobId}/status`, {
    method: "PATCH",
    token,
    body: { status: newStatus },
  });
}

// --- platform-spine: administration (admin only) ---

export async function listUsers(platformSpineUrl, token, { role, limit } = {}) {
  const params = new URLSearchParams();
  if (role) params.set("role", role);
  if (limit) params.set("limit", String(limit));
  const query = params.toString();
  return request(platformSpineUrl, `/v1/admin/users${query ? `?${query}` : ""}`, { token });
}

export async function updateUser(platformSpineUrl, token, userId, updates) {
  return request(platformSpineUrl, `/v1/admin/users/${userId}`, {
    method: "PATCH",
    token,
    body: updates,
  });
}

export async function createContractor(platformSpineUrl, token, { email, password, phone }) {
  return request(platformSpineUrl, "/v1/admin/contractors", {
    method: "POST",
    token,
    body: { email, password, phone: phone || undefined },
  });
}

export async function listContractorApplications(platformSpineUrl, token) {
  return request(platformSpineUrl, "/v1/admin/contractor-applications", { token });
}

export async function approveContractorApplication(platformSpineUrl, token, userId) {
  return request(platformSpineUrl, `/v1/admin/contractor-applications/${userId}/approve`, { method: "POST", token });
}

export async function rejectContractorApplication(platformSpineUrl, token, userId) {
  return request(platformSpineUrl, `/v1/admin/contractor-applications/${userId}/reject`, { method: "POST", token });
}

// --- quotation: pricing rules (contractor only) ---

export async function upsertPricingRule(quotationUrl, token, rule) {
  return request(quotationUrl, "/v1/pricing-rules", {
    method: "POST",
    token,
    body: rule,
  });
}

export async function listPricingRules(quotationUrl, token) {
  return request(quotationUrl, "/v1/pricing-rules", { token });
}

// --- quotation: generation (contractor only) ---

export async function generateQuotation(quotationUrl, token, { jobId, lat, lng, jobType }) {
  return request(quotationUrl, "/v1/quotations", {
    method: "POST",
    token,
    body: { job_id: jobId, location: { lat, lng }, job_type: jobType },
  });
}

// --- quotation ---

// 404 (QUOTATION_NOT_FOUND) is an expected, common case here - a job that
// was just created has no quotation yet, until the contractor generates
// one. Callers should catch this and treat it as "not quoted yet", not as
// an error to surface.
export async function getLatestQuotationForJob(quotationUrl, token, jobId) {
  return request(quotationUrl, `/v1/quotations/job/${jobId}/latest`, { token });
}

export async function approveQuotation(quotationUrl, token, quotationId) {
  return request(quotationUrl, `/v1/quotations/${quotationId}/approve`, {
    method: "POST",
    token,
  });
}

export async function rejectQuotation(quotationUrl, token, quotationId) {
  return request(quotationUrl, `/v1/quotations/${quotationId}/reject`, {
    method: "POST",
    token,
  });
}

// --- payments-data ---

export async function createPayment(
  paymentsUrl,
  token,
  { jobId, quotationId, amount, idempotencyKey }
) {
  // amount is passed through as whatever string/number the caller already
  // has from the quotation response - do not coerce this to Number()
  // before sending it back; both quotation and payments-data compare it
  // for EXACT equality against a Decimal-as-string value (see the money-
  // precision comments in the backend services' schemas.py files).
  return request(paymentsUrl, "/v1/payments", {
    method: "POST",
    token,
    body: {
      job_id: jobId,
      quotation_id: quotationId,
      amount,
      idempotency_key: idempotencyKey,
    },
  });
}

export async function getPayment(paymentsUrl, token, paymentId) {
  return request(paymentsUrl, `/v1/payments/${paymentId}`, { token });
}

// --- resource-network: resources (owned by resource_owner) ---

export async function createResource(resourceNetworkUrl, token, resource) {
  // resource: { resource_type, name, notes?, lat?, lng?, hourly_rate?, vehicle_type? }
  return request(resourceNetworkUrl, "/v1/resources", {
    method: "POST",
    token,
    body: resource,
  });
}

export async function listMyResources(resourceNetworkUrl, token, statusFilter) {
  const query = statusFilter ? `?status_filter=${encodeURIComponent(statusFilter)}` : "";
  return request(resourceNetworkUrl, `/v1/resources${query}`, { token });
}

export async function updateResource(resourceNetworkUrl, token, resourceId, updates) {
  return request(resourceNetworkUrl, `/v1/resources/${resourceId}`, {
    method: "PATCH",
    token,
    body: updates,
  });
}

// --- resource-network: marketplace search (contractor only) ---

export async function matchResources(
  resourceNetworkUrl,
  token,
  { lat, lng, resourceType, maxResults }
) {
  return request(resourceNetworkUrl, "/v1/resources/match", {
    method: "POST",
    token,
    body: {
      lat,
      lng,
      resource_type: resourceType,
      max_results: maxResults || 5,
    },
  });
}

// --- resource-network: booking requests ---

export async function createBookingRequest(
  resourceNetworkUrl,
  token,
  { resourceId, jobId, message }
) {
  return request(resourceNetworkUrl, "/v1/bookings", {
    method: "POST",
    token,
    body: { resource_id: resourceId, job_id: jobId, message },
  });
}

export async function listBookings(resourceNetworkUrl, token, statusFilter) {
  const query = statusFilter ? `?status_filter=${encodeURIComponent(statusFilter)}` : "";
  return request(resourceNetworkUrl, `/v1/bookings${query}`, { token });
}

export async function acceptBooking(resourceNetworkUrl, token, bookingId) {
  return request(resourceNetworkUrl, `/v1/bookings/${bookingId}/accept`, {
    method: "POST",
    token,
  });
}

export async function releaseBooking(resourceNetworkUrl, token, bookingId) {
  return request(resourceNetworkUrl, `/v1/bookings/${bookingId}/release`, { method: "POST", token });
}

export async function rejectBooking(resourceNetworkUrl, token, bookingId) {
  return request(resourceNetworkUrl, `/v1/bookings/${bookingId}/reject`, {
    method: "POST",
    token,
  });
}

// --- added for the Field Console UI (all paths exist in
// packages/contracts/openapi/*.yaml) ---

// platform-spine: completion (contractor only, job must be at "completion")
export async function logJobCompletion(platformSpineUrl, token, jobId, { actualDepthFt, actualCost }) {
  return request(platformSpineUrl, `/v1/jobs/${jobId}/completion`, {
    method: "POST",
    token,
    body: { actual_depth_ft: actualDepthFt, actual_cost: actualCost },
  });
}

// 404 = no completion record yet (expected for any job not yet closed out)
export async function getJobCompletionResult(platformSpineUrl, token, jobId) {
  return request(platformSpineUrl, `/v1/jobs/${jobId}/completion/result`, { token });
}

// quotation: edit creates a new version server-side (contractor only)
export async function editQuotation(quotationUrl, token, quotationId, { lineItems, totalEstimate }) {
  return request(quotationUrl, `/v1/quotations/${quotationId}`, {
    method: "PATCH",
    token,
    body: { line_items: lineItems, total_estimate: totalEstimate },
  });
}

// payments-data
export async function listPayments(paymentsUrl, token) {
  return request(paymentsUrl, "/v1/payments", { token });
}

export async function createRazorpayOrder(paymentsUrl, token, paymentId) {
  return request(paymentsUrl, `/v1/payments/${paymentId}/create-order`, {
    method: "POST",
    token,
  });
}

// Completes an online payment from what Razorpay Checkout handed back. The
// server checks the HMAC signature; the client never decides success.
export async function verifyRazorpayPayment(paymentsUrl, token, paymentId, result) {
  return request(paymentsUrl, `/v1/payments/${paymentId}/verify`, {
    method: "POST",
    token,
    body: {
      razorpay_order_id: result.razorpay_order_id,
      razorpay_payment_id: result.razorpay_payment_id,
      razorpay_signature: result.razorpay_signature,
    },
  });
}

// Cash: the customer chooses it, a contractor confirms (or rejects) receipt.
/**
 * Contractor/admin records the cash a WALK-IN customer handed over: the payment
 * is created already completed. Walk-in jobs only - for an app customer the
 * cash path is chooseCashPayment (customer) then confirmCashPayment (you).
 * `amount` goes back exactly as the quotation gave it (see createPayment).
 * POST /v1/payments/walk-in-cash.
 */
export async function recordWalkInCash(
  paymentsUrl,
  token,
  { jobId, quotationId, amount, idempotencyKey }
) {
  return request(paymentsUrl, "/v1/payments/walk-in-cash", {
    method: "POST",
    token,
    body: {
      job_id: jobId,
      quotation_id: quotationId,
      amount,
      idempotency_key: idempotencyKey,
    },
  });
}

export async function chooseCashPayment(paymentsUrl, token, paymentId) {
  return request(paymentsUrl, `/v1/payments/${paymentId}/choose-cash`, { method: "POST", token });
}

export async function chooseOnlinePayment(paymentsUrl, token, paymentId) {
  return request(paymentsUrl, `/v1/payments/${paymentId}/choose-online`, { method: "POST", token });
}

export async function confirmCashPayment(paymentsUrl, token, paymentId) {
  return request(paymentsUrl, `/v1/payments/${paymentId}/confirm-cash`, { method: "POST", token });
}

export async function rejectCashPayment(paymentsUrl, token, paymentId) {
  return request(paymentsUrl, `/v1/payments/${paymentId}/reject-cash`, { method: "POST", token });
}

// resource-network: pilot service areas
export async function listServiceAreas(resourceNetworkUrl, token) {
  return request(resourceNetworkUrl, "/v1/service-areas", { token });
}

export async function upsertServiceArea(resourceNetworkUrl, token, area) {
  return request(resourceNetworkUrl, "/v1/service-areas", {
    method: "POST",
    token,
    body: area,
  });
}

// 404 (outside every configured area) is the normal outcome outside the
// pilot villages - callers should treat it as "no area", not an error.
export async function lookupServiceArea(resourceNetworkUrl, token, { lat, lng }) {
  return request(
    resourceNetworkUrl,
    `/v1/service-areas/lookup?lat=${encodeURIComponent(lat)}&lng=${encodeURIComponent(lng)}`,
    { token }
  );
}
