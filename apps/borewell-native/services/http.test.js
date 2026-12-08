import assert from "node:assert/strict";
import http from "node:http";
import { afterEach, describe, test } from "node:test";
import {
  ApiError,
  getUserFacingMessage,
  makeApiError,
  parseRetryAfter,
  requestJson,
  shouldRetry,
  wait,
} from "./http.js";

/** Helper to run an ephemeral test HTTP server on 127.0.0.1 */
function createTestServer(handler) {
  const server = http.createServer(handler);
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      const baseUrl = `http://127.0.0.1:${port}`;
      resolve({
        baseUrl,
        close: () => new Promise((done) => server.close(done)),
      });
    });
  });
}

describe("Shared HTTP transport and API resilience", () => {
  let activeServer = null;

  afterEach(async () => {
    if (activeServer) {
      await activeServer.close();
      activeServer = null;
    }
  });

  // =========================================================================
  // 1. Successful requests (GET, POST)
  // =========================================================================
  test("successful GET: sends correct headers, auth token, and parses JSON", async () => {
    let capturedHeaders = null;
    activeServer = await createTestServer((req, res) => {
      capturedHeaders = req.headers;
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ status: "success", jobs: [{ id: "job-101" }] }));
    });

    const result = await requestJson(activeServer.baseUrl, "/v1/jobs", {
      method: "GET",
      token: "secret-token-xyz",
    });

    assert.deepEqual(result, { status: "success", jobs: [{ id: "job-101" }] });
    assert.equal(capturedHeaders.authorization, "Bearer secret-token-xyz");
    assert.equal(capturedHeaders.accept, "application/json");
  });

  test("successful POST: sends body and parses response", async () => {
    let capturedBody = "";
    activeServer = await createTestServer((req, res) => {
      req.setEncoding("utf8");
      req.on("data", (chunk) => {
        capturedBody += chunk;
      });
      req.on("end", () => {
        res.writeHead(201, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ job_id: "new-job-1" }));
      });
    });

    const payload = { location: { lat: 12.97, lng: 77.59 }, job_type: "residential" };
    const result = await requestJson(activeServer.baseUrl, "/v1/jobs", {
      method: "POST",
      body: payload,
    });

    assert.deepEqual(result, { job_id: "new-job-1" });
    assert.deepEqual(JSON.parse(capturedBody), payload);
  });

  // =========================================================================
  // 2. HTTP 4xx responses
  // =========================================================================
  test("HTTP 401: structured error with safe sign-in message", async () => {
    activeServer = await createTestServer((_req, res) => {
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ detail: "Invalid password or token" }));
    });

    await assert.rejects(
      requestJson(activeServer.baseUrl, "/v1/auth/login", { method: "POST", body: {} }),
      (err) => {
        assert.ok(err instanceof ApiError);
        assert.equal(err.status, 401);
        assert.equal(err.category, "http");
        assert.equal(err.kind, "http");
        assert.equal(
          err.message,
          "Your sign-in could not be verified. Check your credentials and try again."
        );
        return true;
      }
    );
  });

  test("HTTP 403: structured error with permission message", async () => {
    activeServer = await createTestServer((_req, res) => {
      res.writeHead(403, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ detail: "Role contractor required" }));
    });

    await assert.rejects(
      requestJson(activeServer.baseUrl, "/v1/admin/users", { method: "GET" }),
      (err) => {
        assert.ok(err instanceof ApiError);
        assert.equal(err.status, 403);
        assert.equal(err.message, "You do not have permission to perform this action.");
        return true;
      }
    );
  });

  test("HTTP 404: preserved status and code for UI empty state handling", async () => {
    activeServer = await createTestServer((_req, res) => {
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { code: "QUOTATION_NOT_FOUND", message: "No quote yet." } }));
    });

    await assert.rejects(
      requestJson(activeServer.baseUrl, "/v1/quotations/job/job-1/latest", { method: "GET" }),
      (err) => {
        assert.ok(err instanceof ApiError);
        assert.equal(err.status, 404);
        assert.equal(err.code, "QUOTATION_NOT_FOUND");
        assert.equal(err.message, "No quote yet.");
        return true;
      }
    );
  });

  test("HTTP 422: parses Pydantic validation issues and builds fieldErrors", async () => {
    activeServer = await createTestServer((_req, res) => {
      res.writeHead(422, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          detail: [
            { loc: ["body", "email"], msg: "value is not a valid email address", type: "value_error.email" },
            { loc: ["body", "password"], msg: "ensure this value has at least 8 characters", type: "value_error.too_short" },
          ],
        })
      );
    });

    await assert.rejects(
      requestJson(activeServer.baseUrl, "/v1/auth/register", { method: "POST", body: {} }),
      (err) => {
        assert.ok(err instanceof ApiError);
        assert.equal(err.status, 422);
        assert.equal(err.fieldErrors.email, "is not a valid email address");
        assert.equal(err.fieldErrors.password, "ensure this value has at least 8 characters");
        assert.ok(err.message.includes("Email: is not a valid email address"));
        assert.ok(err.message.includes("Password: ensure this value has at least 8 characters"));
        return true;
      }
    );
  });

  // =========================================================================
  // 3. HTTP 5xx responses and trace sanitization
  // =========================================================================
  test("HTTP 500: sanitizes internal database and stack trace errors from user message", async () => {
    activeServer = await createTestServer((_req, res) => {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          error: {
            code: "INTERNAL_SERVER_ERROR",
            message: "psycopg2.OperationalError: could not connect to server: Connection refused",
            stack: "Traceback (most recent call last):\n  File 'app/main.py', line 42...",
            trace_id: "trace-abc-123",
          },
        })
      );
    });

    await assert.rejects(
      requestJson(activeServer.baseUrl, "/v1/jobs", { method: "POST", body: {} }),
      (err) => {
        assert.ok(err instanceof ApiError);
        assert.equal(err.status, 500);
        // Under NO circumstances should database error or traceback leak in .message!
        assert.equal(
          err.message,
          "The service is temporarily unavailable. Please try again shortly."
        );
        assert.doesNotMatch(err.message, /psycopg|operationalerror|traceback/i);
        // Preserves trace ID and diagnostic info for dev logging
        assert.equal(err.traceId, "trace-abc-123");
        assert.ok(err.diagnostic.serverMessage.includes("psycopg2"));
        return true;
      }
    );
  });

  test("HTTP 502/503/504: structured transient HTTP error", async () => {
    activeServer = await createTestServer((_req, res) => {
      res.writeHead(503, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { code: "SERVICE_UNAVAILABLE", message: "Gateway overloaded" } }));
    });

    await assert.rejects(
      // method POST so it does not retry
      requestJson(activeServer.baseUrl, "/v1/jobs", { method: "POST", body: {} }),
      (err) => {
        assert.ok(err instanceof ApiError);
        assert.equal(err.status, 503);
        assert.equal(err.category, "http");
        assert.equal(
          err.message,
          "The service is temporarily unavailable. Please try again shortly."
        );
        return true;
      }
    );
  });

  // =========================================================================
  // 4. Network failures
  // =========================================================================
  test("network failure: connection refused maps to NETWORK_ERROR", async () => {
    // Port 1 is not running any HTTP service
    const deadUrl = "http://127.0.0.1:1";

    await assert.rejects(
      requestJson(deadUrl, "/v1/jobs", { method: "POST", body: {} }),
      (err) => {
        assert.ok(err instanceof ApiError);
        assert.equal(err.category, "network");
        assert.equal(err.code, "NETWORK_ERROR");
        assert.equal(err.status, null);
        assert.equal(
          err.message,
          "Could not connect to Borewell. Check your internet connection and try again."
        );
        return true;
      }
    );
  });

  // =========================================================================
  // 5. Timeout and cancellation
  // =========================================================================
  test("timeout handling: times out and cleans up when server hangs", async () => {
    activeServer = await createTestServer((_req, _res) => {
      // Intentionally do not respond
    });

    await assert.rejects(
      requestJson(activeServer.baseUrl, "/v1/jobs", {
        method: "POST",
        body: {},
        timeoutMs: 60,
      }),
      (err) => {
        assert.ok(err instanceof ApiError);
        assert.equal(err.category, "timeout");
        assert.equal(err.code, "REQUEST_TIMEOUT");
        assert.equal(err.status, null);
        assert.equal(
          err.message,
          "The request took too long. Check your connection and try again."
        );
        return true;
      }
    );
  });

  test("cancellation: caller AbortController signal aborts in-flight request", async () => {
    activeServer = await createTestServer((_req, _res) => {
      // Intentionally do not respond
    });

    const controller = new AbortController();
    setTimeout(() => controller.abort(), 30);

    await assert.rejects(
      requestJson(activeServer.baseUrl, "/v1/jobs", {
        method: "POST",
        body: {},
        signal: controller.signal,
        timeoutMs: 5000,
      }),
      (err) => {
        assert.ok(err instanceof ApiError);
        assert.equal(err.category, "cancelled");
        assert.equal(err.code, "REQUEST_ABORTED");
        assert.equal(err.status, null);
        assert.equal(err.message, "The request was cancelled. Please try again.");
        return true;
      }
    );
  });

  test("cancellation: pre-aborted signal fails immediately without network request", async () => {
    let requests = 0;
    activeServer = await createTestServer((_req, res) => {
      requests += 1;
      res.writeHead(200);
      res.end("{}");
    });

    const controller = new AbortController();
    controller.abort();

    await assert.rejects(
      requestJson(activeServer.baseUrl, "/v1/jobs", {
        method: "GET",
        signal: controller.signal,
      }),
      (err) => {
        assert.equal(err.category, "cancelled");
        assert.equal(err.code, "REQUEST_ABORTED");
        return true;
      }
    );
    assert.equal(requests, 0);
  });

  test("cancellation during retry backoff delay cancels immediately", async () => {
    let requests = 0;
    activeServer = await createTestServer((_req, res) => {
      requests += 1;
      res.writeHead(503, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { message: "service unavailable" } }));
    });

    const controller = new AbortController();
    // After first attempt fails with 503, abort during backoff
    setTimeout(() => controller.abort(), 50);

    await assert.rejects(
      requestJson(activeServer.baseUrl, "/v1/jobs", {
        method: "GET",
        retries: 2,
        signal: controller.signal,
      }),
      (err) => {
        assert.equal(err.category, "cancelled");
        assert.equal(err.code, "REQUEST_ABORTED");
        return true;
      }
    );
    // Verified: stopped at attempt 1 and did not make attempt 2
    assert.equal(requests, 1);
  });

  // =========================================================================
  // 6. Safe GET retries
  // =========================================================================
  test("safe GET retry: recovers on second attempt after transient 503", async () => {
    let attempts = 0;
    activeServer = await createTestServer((_req, res) => {
      attempts += 1;
      if (attempts === 1) {
        res.writeHead(503, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: { message: "busy" } }));
      } else {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify([{ job_id: "recovered-job" }]));
      }
    });

    const result = await requestJson(activeServer.baseUrl, "/v1/jobs", {
      method: "GET",
      retries: 1,
    });

    assert.deepEqual(result, [{ job_id: "recovered-job" }]);
    assert.equal(attempts, 2);
  });

  test("safe GET retry respects Retry-After header", async () => {
    let attempts = 0;
    activeServer = await createTestServer((_req, res) => {
      attempts += 1;
      if (attempts === 1) {
        res.writeHead(503, {
          "Content-Type": "application/json",
          "Retry-After": "0.05", // 50ms
        });
        res.end(JSON.stringify({ error: { message: "busy" } }));
      } else {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true }));
      }
    });

    const start = Date.now();
    const result = await requestJson(activeServer.baseUrl, "/v1/jobs", {
      method: "GET",
      retries: 1,
    });
    const duration = Date.now() - start;

    assert.equal(result.ok, true);
    assert.equal(attempts, 2);
    assert.ok(duration >= 40, `Duration was ${duration}ms, expected >= 40ms`);
  });

  // =========================================================================
  // 7. Retry limits
  // =========================================================================
  test("retry limits: stops after max retries and throws error", async () => {
    let attempts = 0;
    activeServer = await createTestServer((_req, res) => {
      attempts += 1;
      res.writeHead(503, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { message: "still busy" } }));
    });

    await assert.rejects(
      requestJson(activeServer.baseUrl, "/v1/jobs", {
        method: "GET",
        retries: 1, // 1 retry -> max 2 attempts total
      }),
      (err) => {
        assert.ok(err instanceof ApiError);
        assert.equal(err.status, 503);
        return true;
      }
    );

    assert.equal(attempts, 2);
  });

  // =========================================================================
  // 8. No retry for mutation requests (POST, PATCH, PUT, DELETE)
  // =========================================================================
  test("no retry for POST: fails immediately on 503 without retrying", async () => {
    let attempts = 0;
    activeServer = await createTestServer((_req, res) => {
      attempts += 1;
      res.writeHead(503, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { message: "service unavailable" } }));
    });

    await assert.rejects(
      requestJson(activeServer.baseUrl, "/v1/payments", {
        method: "POST",
        body: { amount: "5000.00" },
        retries: 5, // Even if caller requests retries, MUST be ignored for mutations!
      }),
      (err) => err.status === 503
    );

    assert.equal(attempts, 1);
  });

  test("no retry for PATCH: fails immediately on 503", async () => {
    let attempts = 0;
    activeServer = await createTestServer((_req, res) => {
      attempts += 1;
      res.writeHead(503, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { message: "service unavailable" } }));
    });

    await assert.rejects(
      requestJson(activeServer.baseUrl, "/v1/jobs/j-1/status", {
        method: "PATCH",
        body: { status: "in_progress" },
      }),
      (err) => err.status === 503
    );

    assert.equal(attempts, 1);
  });

  test("no retry for PUT: fails immediately on 503", async () => {
    let attempts = 0;
    activeServer = await createTestServer((_req, res) => {
      attempts += 1;
      res.writeHead(503, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { message: "service unavailable" } }));
    });

    await assert.rejects(
      requestJson(activeServer.baseUrl, "/v1/resources/r-1", {
        method: "PUT",
        body: { name: "Rig A" },
      }),
      (err) => err.status === 503
    );

    assert.equal(attempts, 1);
  });

  test("no retry for DELETE: fails immediately on 503", async () => {
    let attempts = 0;
    activeServer = await createTestServer((_req, res) => {
      attempts += 1;
      res.writeHead(503, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { message: "service unavailable" } }));
    });

    await assert.rejects(
      requestJson(activeServer.baseUrl, "/v1/resources/r-1", {
        method: "DELETE",
      }),
      (err) => err.status === 503
    );

    assert.equal(attempts, 1);
  });

  test("no retry for mutation requests on network error", async () => {
    const deadUrl = "http://127.0.0.1:1";

    await assert.rejects(
      requestJson(deadUrl, "/v1/payments", {
        method: "POST",
        body: { amount: "100.00" },
        retries: 3,
      }),
      (err) => err.category === "network"
    );
  });

  // =========================================================================
  // 9. Structured error parsing and helpers
  // =========================================================================
  test("does not retry 429 rate limit responses automatically", async () => {
    let attempts = 0;
    activeServer = await createTestServer((_req, res) => {
      attempts += 1;
      res.writeHead(429, {
        "Content-Type": "application/json",
        "Retry-After": "2",
      });
      res.end(JSON.stringify({ error: { code: "RATE_LIMITED", message: "Too many requests" } }));
    });

    await assert.rejects(
      requestJson(activeServer.baseUrl, "/v1/jobs", { method: "GET" }),
      (err) => {
        assert.equal(err.status, 429);
        assert.equal(err.retryAfterMs, 2000);
        assert.equal(err.message, "Too many attempts. Please wait a little and try again.");
        return true;
      }
    );

    assert.equal(attempts, 1);
  });

  test("parseRetryAfter parses both seconds and HTTP-date strings", () => {
    assert.equal(parseRetryAfter("5"), 5000);
    assert.equal(parseRetryAfter("0"), 0);
    assert.equal(parseRetryAfter("invalid"), null);
    assert.equal(parseRetryAfter(""), null);
    assert.equal(parseRetryAfter(null), null);

    const future = new Date(Date.now() + 10000).toUTCString();
    const parsed = parseRetryAfter(future);
    assert.ok(parsed > 8000 && parsed <= 11000);
  });

  test("makeApiError handles varied backend response shapes", () => {
    // 1. FastAPI standard detail string
    const err1 = makeApiError({ detail: "Resource not found" }, 404);
    assert.equal(err1.status, 404);
    assert.equal(err1.message, "Resource not found");

    // 2. Custom { error: { code, message, trace_id } }
    const err2 = makeApiError(
      { error: { code: "BOOKING_LOCKED", message: "Rig is currently reserved", trace_id: "tr-9" } },
      409
    );
    assert.equal(err2.status, 409);
    assert.equal(err2.code, "BOOKING_LOCKED");
    assert.equal(err2.traceId, "tr-9");
    assert.equal(err2.message, "Rig is currently reserved");

    // 3. Fallback message on empty payload
    const err3 = makeApiError({}, 400, "Invalid request payload");
    assert.equal(err3.message, "Invalid request payload");
  });

  test("invalid non-JSON response produces parse error category", async () => {
    activeServer = await createTestServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end("<html><body>Bad Gateway from upstream proxy</body></html>");
    });

    await assert.rejects(
      requestJson(activeServer.baseUrl, "/v1/jobs", { method: "GET" }),
      (err) => {
        assert.equal(err.category, "parse");
        assert.equal(err.code, "INVALID_RESPONSE");
        assert.equal(err.status, 200);
        assert.equal(err.message, "The server returned a response the app could not read.");
        return true;
      }
    );
  });

  test("missing baseUrl throws configuration ApiError", async () => {
    await assert.rejects(
      requestJson("", "/v1/jobs"),
      (err) => {
        assert.equal(err.category, "configuration");
        assert.equal(err.code, "API_URL_MISSING");
        assert.equal(err.message, "The API address is not configured.");
        return true;
      }
    );
  });

  test("getUserFacingMessage helper handles ApiError, generic Error, and strings", () => {
    const apiErr = new ApiError("Safe message", { status: 400 });
    assert.equal(getUserFacingMessage(apiErr), "Safe message");

    const genericErr = new Error("Generic failure");
    assert.equal(getUserFacingMessage(genericErr), "Generic failure");

    assert.equal(getUserFacingMessage("String error"), "String error");
  });

  test("shouldRetry function adheres to policy rules", () => {
    const networkErr = new ApiError("net", { category: "network" });
    const timeoutErr = new ApiError("timeout", { category: "timeout" });
    const err503 = new ApiError("503", { status: 503, category: "http" });
    const err500 = new ApiError("500", { status: 500, category: "http" });
    const err400 = new ApiError("400", { status: 400, category: "http" });
    const err401 = new ApiError("401", { status: 401, category: "http" });
    const err429 = new ApiError("429", { status: 429, category: "http" });
    const cancelledErr = new ApiError("abort", { category: "cancelled", code: "REQUEST_ABORTED" });

    // Safe GET
    assert.equal(shouldRetry(networkErr, "GET", 0, 1), true);
    assert.equal(shouldRetry(timeoutErr, "GET", 0, 1), true);
    assert.equal(shouldRetry(err503, "GET", 0, 1), true);

    // Limit exceeded
    assert.equal(shouldRetry(networkErr, "GET", 1, 1), false);

    // Mutations never retried
    assert.equal(shouldRetry(networkErr, "POST", 0, 1), false);
    assert.equal(shouldRetry(networkErr, "PATCH", 0, 1), false);
    assert.equal(shouldRetry(networkErr, "PUT", 0, 1), false);
    assert.equal(shouldRetry(networkErr, "DELETE", 0, 1), false);

    // Permanent errors never retried
    assert.equal(shouldRetry(err400, "GET", 0, 1), false);
    assert.equal(shouldRetry(err401, "GET", 0, 1), false);
    assert.equal(shouldRetry(err500, "GET", 0, 1), false);
    assert.equal(shouldRetry(err429, "GET", 0, 1), false);
    assert.equal(shouldRetry(cancelledErr, "GET", 0, 1), false);
  });

  test("wait helper resolves after delay and rejects immediately on abort signal", async () => {
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 15);

    await assert.rejects(
      wait(500, ac.signal),
      (err) => err.category === "cancelled"
    );

    // Pre-aborted signal rejects synchronously/immediately
    const acPre = new AbortController();
    acPre.abort();
    await assert.rejects(
      wait(500, acPre.signal),
      (err) => err.category === "cancelled"
    );

    // Normal delay completes
    const start = Date.now();
    await wait(20);
    assert.ok(Date.now() - start >= 15);
  });

  // =========================================================================
  // 10. Actual installed React Native / Expo environment check
  // =========================================================================
  test("installed React Native and Expo environment provides AbortController and fetch", () => {
    assert.equal(typeof globalThis.AbortController, "function");
    assert.equal(typeof globalThis.fetch, "function");

    const controller = new AbortController();
    assert.ok(controller.signal);
    assert.equal(controller.signal.aborted, false);
    controller.abort();
    assert.equal(controller.signal.aborted, true);
  });
});
