/**
 * Shared JSON transport for the native app's four backend services.
 *
 * Implements:
 * - Genuine request timeout handling using AbortController with automatic
 *   timer and listener cleanup, with fallback cancellation for environments
 *   without AbortController.
 * - Clear distinction between timeout errors, caller cancellation, network
 *   failures, HTTP status errors, and response parsing errors.
 * - Structured ApiError with category, HTTP status, error code, user-safe message,
 *   field validation errors, trace ID, retry-after metadata, sanitized request
 *   context, and diagnostic details for development logging (without exposing
 *   database errors, stack traces, or credentials to users).
 * - Safe, bounded retry policy: only safe GET (and HEAD) requests are retried
 *   on transient network/timeout failures or transient 408/502/503/504 statuses.
 *   Mutations (POST, PATCH, PUT, DELETE) are NEVER retried. Permanent HTTP errors
 *   (400, 401, 403, 404, 409, 422) and rate-limiting (429) are NEVER auto-retried.
 *   Cancellation is strictly respected during both in-flight requests and backoff.
 */

export const DEFAULT_TIMEOUT_MS = 15000;
export const DEFAULT_GET_RETRIES = 1;
export const MAX_GET_RETRIES = 3;
export const MAX_RETRY_AFTER_MS = 3000;
export const TRANSIENT_HTTP_STATUSES = new Set([408, 502, 503, 504]);

const FIELD_LABELS = {
  email: "Email",
  password: "Password",
  phone: "Phone",
  role: "Account type",
  lat: "Latitude",
  lng: "Longitude",
  job_type: "Job type",
  customer_name: "Customer name",
  customer_phone: "Customer phone",
  amount: "Amount",
  actual_depth_ft: "Actual depth",
  actual_cost: "Actual cost",
};

const LEAKED_PATTERN =
  /traceback|psycopg|operationalerror|syntaxerror|syntax error|internal server error|relation .* does not exist|column .* does not exist|violates foreign key|integrityerror/i;

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function parseRetryAfter(value) {
  if (!value) return null;
  const str = String(value).trim();
  const seconds = Number(str);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.max(0, Math.round(seconds * 1000));
  }
  const date = Date.parse(str);
  if (!Number.isNaN(date)) {
    return Math.max(0, date - Date.now());
  }
  return null;
}

function validationIssues(payload) {
  if (Array.isArray(payload?.detail)) return payload.detail;
  if (Array.isArray(payload?.error?.details)) return payload.error.details;
  if (Array.isArray(payload?.errors)) return payload.errors;
  return [];
}

function issueField(issue) {
  if (!Array.isArray(issue?.loc)) return "";
  const parts = issue.loc.filter(
    (part) => !["body", "query", "path", "header"].includes(String(part))
  );
  return parts.length ? String(parts[parts.length - 1]) : "";
}

function issueMessage(issue) {
  const raw = String(issue?.msg || issue?.message || "").trim();
  if (raw) {
    return raw
      .replace(/^value error\s*[:,]?\s*/i, "")
      .replace(/^value\s+is\s+/i, "is ")
      .replace(/^assertion error\s*[:,]?\s*/i, "")
      .replace(/\s+/g, " ");
  }

  const type = String(issue?.type || "").toLowerCase();
  if (type.includes("too_short")) return "is too short";
  if (type.includes("too_long")) return "is too long";
  if (type.includes("email")) return "is not a valid email address";
  if (type.includes("missing")) return "is required";
  return "is not valid";
}

function buildFieldErrors(issues) {
  const fields = {};
  for (const issue of issues) {
    const field = issueField(issue);
    if (field && !fields[field]) fields[field] = issueMessage(issue);
  }
  return fields;
}

function formatValidationSummary(issues) {
  const parts = issues.slice(0, 3).map((issue) => {
    const field = issueField(issue);
    const label =
      FIELD_LABELS[field] ||
      (field
        ? field.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase())
        : "Input");
    return `${label}: ${issueMessage(issue)}`;
  });
  return parts.join("; ");
}

function defaultCodeForCategory(category) {
  switch (category) {
    case "timeout":
      return "REQUEST_TIMEOUT";
    case "cancelled":
      return "REQUEST_ABORTED";
    case "network":
      return "NETWORK_ERROR";
    case "parse":
      return "INVALID_RESPONSE";
    case "configuration":
      return "API_URL_MISSING";
    default:
      return "HTTP_ERROR";
  }
}

function friendlyMessageForCategory(category, code, status) {
  if (category === "timeout" || code === "REQUEST_TIMEOUT") {
    return "The request took too long. Check your connection and try again.";
  }
  if (category === "cancelled" || code === "REQUEST_ABORTED") {
    return "The request was cancelled. Please try again.";
  }
  if (category === "network" || code === "NETWORK_ERROR") {
    return "Could not connect to Borewell. Check your internet connection and try again.";
  }
  if (category === "parse" || code === "INVALID_RESPONSE") {
    return "The server returned a response the app could not read.";
  }
  if (category === "configuration") {
    return "The API address is not configured.";
  }
  if (status === 401) {
    return "Your sign-in could not be verified. Check your credentials and try again.";
  }
  if (status === 403) {
    return "You do not have permission to perform this action.";
  }
  if (status === 429) {
    return "Too many attempts. Please wait a little and try again.";
  }
  if (status && status >= 500) {
    return "The service is temporarily unavailable. Please try again shortly.";
  }
  return "The request could not be completed.";
}

/**
 * Predictable structured API error format.
 *
 * Exposes user-safe message on .message for UI display, while preserving
 * diagnostic details (.diagnostic, .context) for development logging.
 */
export class ApiError extends Error {
  constructor(messageOrOptions, maybeOptions = {}) {
    let message = "";
    let opts = {};
    if (
      typeof messageOrOptions === "object" &&
      messageOrOptions !== null &&
      !(messageOrOptions instanceof Error)
    ) {
      opts = messageOrOptions;
      message = opts.message || opts.userMessage || "";
    } else {
      message = String(messageOrOptions || "");
      opts = maybeOptions || {};
    }

    const category =
      opts.category || opts.kind || (opts.status ? "http" : "network");
    const code = opts.code || defaultCodeForCategory(category);
    const safeMessage =
      message || friendlyMessageForCategory(category, code, opts.status);

    super(safeMessage);
    this.name = "ApiError";
    this.category = category;
    this.kind = category; // backwards-compatible alias
    this.status = opts.status ?? null;
    this.code = code;
    this.fieldErrors =
      opts.fieldErrors && typeof opts.fieldErrors === "object"
        ? opts.fieldErrors
        : {};
    this.traceId = opts.traceId ?? null;
    this.retryAfterMs = opts.retryAfterMs ?? null;
    this.context = opts.context ? { ...opts.context } : null;
    this.diagnostic = opts.diagnostic ? { ...opts.diagnostic } : null;
    if (opts.cause !== undefined) {
      this.cause = opts.cause;
    }
  }
}

export function getUserFacingMessage(error) {
  if (typeof error === "string") return error;
  if (error instanceof ApiError) return error.message;
  return error?.message || "The request could not be completed.";
}

/**
 * Builds a structured ApiError from an HTTP response payload.
 *
 * Guaranteed not to leak internal stack traces or database errors in .message.
 */
export function makeApiError(
  payload,
  status,
  fallbackMessage = "The request could not be completed.",
  context = {}
) {
  const errorPayload = isObject(payload?.error)
    ? payload.error
    : isObject(payload)
      ? payload
      : {};
  const issues = validationIssues(payload);
  const fieldErrors = buildFieldErrors(issues);
  const traceId = errorPayload.trace_id || payload?.trace_id || null;
  const serverCode =
    errorPayload.code ||
    (isObject(payload?.detail) ? payload.detail.code : null) ||
    null;

  const serverMessage =
    (typeof errorPayload.message === "string" && errorPayload.message.trim()) ||
    (typeof payload?.detail === "string" && payload.detail.trim()) ||
    (isObject(payload?.detail) &&
      typeof payload.detail.message === "string" &&
      payload.detail.message.trim()) ||
    (typeof payload?.message === "string" && payload.message.trim()) ||
    "";

  let message;
  if (status >= 500) {
    // Never expose database traces or backend internal errors to users.
    message =
      "The service is temporarily unavailable. Please try again shortly.";
  } else if (status === 422 && issues.length) {
    const summary = formatValidationSummary(issues);
    message = summary
      ? `Please check your details: ${summary}.`
      : "Please check the information you entered.";
  } else if (status === 401) {
    message =
      "Your sign-in could not be verified. Check your credentials and try again.";
  } else if (status === 403) {
    message = "You do not have permission to perform this action.";
  } else if (status === 429) {
    message = "Too many attempts. Please wait a little and try again.";
  } else if (serverMessage) {
    // Sanitize any accidental sensitive leaks in 4xx error messages
    message = LEAKED_PATTERN.test(serverMessage)
      ? fallbackMessage
      : serverMessage;
  } else {
    message = fallbackMessage;
  }

  return new ApiError(message, {
    category: "http",
    code: serverCode || "HTTP_ERROR",
    status,
    fieldErrors,
    traceId,
    retryAfterMs: context.retryAfterMs ?? null,
    context: {
      method: context.method,
      url: context.url,
      path: context.path,
      status,
    },
    diagnostic: {
      serverMessage: serverMessage || null,
      rawPayload: payload,
    },
  });
}

/**
 * Determines whether a failed request should be retried.
 *
 * Retries ONLY safe GET and HEAD requests on transient network/timeout
 * errors or transient HTTP status codes (408, 502, 503, 504).
 * Mutations, permanent HTTP errors, rate-limiting (429), and cancellations
 * are NEVER retried.
 */
export function shouldRetry(error, method, attempt, maxRetries) {
  const verb = String(method).toUpperCase();
  if (verb !== "GET" && verb !== "HEAD") return false;
  if (attempt >= maxRetries) return false;
  if (error.category === "cancelled" || error.code === "REQUEST_ABORTED") {
    return false;
  }
  if (error.status === 429) return false;
  if (error.retryAfterMs !== null && error.retryAfterMs > MAX_RETRY_AFTER_MS) {
    return false;
  }
  if (error.category === "network" || error.category === "timeout") {
    return true;
  }
  if (error.status && TRANSIENT_HTTP_STATUSES.has(error.status)) {
    return true;
  }
  return false;
}

/**
 * Abortable delay that respects cancellation.
 */
export function wait(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      return reject(
        new ApiError("The request was cancelled. Please try again.", {
          category: "cancelled",
          code: "REQUEST_ABORTED",
        })
      );
    }
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);

    const onAbort = () => {
      clearTimeout(timer);
      if (signal) signal.removeEventListener("abort", onAbort);
      reject(
        new ApiError("The request was cancelled. Please try again.", {
          category: "cancelled",
          code: "REQUEST_ABORTED",
        })
      );
    };

    if (signal) {
      signal.addEventListener("abort", onAbort, { once: true });
    }
  });
}

/**
 * Send one JSON request and return the decoded JSON body.
 *
 * Implements real timeouts via AbortController, safe bounded retries for GET,
 * structured errors with user sanitization, and guaranteed resource cleanup.
 */
export async function requestJson(
  baseUrl,
  path,
  {
    method = "GET",
    token,
    body,
    headers: extraHeaders = {},
    fallbackMessage,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    retries,
    signal,
  } = {}
) {
  if (!baseUrl) {
    throw new ApiError("The API address is not configured.", {
      category: "configuration",
      code: "API_URL_MISSING",
      context: { method, path },
    });
  }

  const requestMethod = String(method).toUpperCase();
  const isSafeMethod = requestMethod === "GET" || requestMethod === "HEAD";
  const requestedRetries = retries ?? DEFAULT_GET_RETRIES;
  const maxRetries = isSafeMethod
    ? Math.max(
        0,
        Math.min(Math.floor(requestedRetries), MAX_GET_RETRIES)
      )
    : 0;

  const url = `${String(baseUrl).replace(/\/+$/, "")}/${String(path).replace(/^\/+/, "")}`;
  const requestHeaders = {
    Accept: "application/json",
    "Content-Type": "application/json",
    ...extraHeaders,
  };
  if (token) {
    requestHeaders.Authorization = `Bearer ${token}`;
  }

  const reqContext = {
    method: requestMethod,
    url,
    path,
  };

  const hasAbortController = typeof AbortController !== "undefined";

  for (let attempt = 0; ; attempt += 1) {
    // If caller provided an already-aborted signal, fail immediately
    if (signal?.aborted) {
      throw new ApiError("The request was cancelled. Please try again.", {
        category: "cancelled",
        code: "REQUEST_ABORTED",
        context: reqContext,
      });
    }

    let controller = null;
    let timer = null;
    let timedOut = false;
    let externalAbortListener = null;

    if (hasAbortController) {
      controller = new AbortController();

      if (timeoutMs > 0 && Number.isFinite(timeoutMs)) {
        timer = setTimeout(() => {
          timedOut = true;
          try {
            controller.abort(new Error("Request timed out"));
          } catch {
            controller.abort();
          }
        }, timeoutMs);
      }

      if (signal) {
        externalAbortListener = () => {
          try {
            controller.abort(signal.reason);
          } catch {
            controller.abort();
          }
        };
        signal.addEventListener("abort", externalAbortListener, {
          once: true,
        });
      }
    }

    let response;
    try {
      const fetchPromise = fetch(url, {
        method: requestMethod,
        headers: requestHeaders,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: controller ? controller.signal : undefined,
      });

      if (!hasAbortController && timeoutMs > 0 && Number.isFinite(timeoutMs)) {
        const timeoutPromise = new Promise((_, reject) => {
          timer = setTimeout(() => {
            timedOut = true;
            reject(new Error("Request timed out"));
          }, timeoutMs);
        });
        response = await Promise.race([fetchPromise, timeoutPromise]);
      } else {
        response = await fetchPromise;
      }
    } catch (cause) {
      const isAbort =
        signal?.aborted ||
        cause?.name === "AbortError" ||
        /abort/i.test(String(cause?.message || ""));

      let error;
      if (
        timedOut ||
        cause?.name === "TimeoutError" ||
        /timeout|timed out/i.test(String(cause?.message || ""))
      ) {
        error = new ApiError(
          "The request took too long. Check your connection and try again.",
          {
            category: "timeout",
            code: "REQUEST_TIMEOUT",
            cause,
            context: reqContext,
            diagnostic: { causeMessage: cause?.message },
          }
        );
      } else if (isAbort) {
        error = new ApiError("The request was cancelled. Please try again.", {
          category: "cancelled",
          code: "REQUEST_ABORTED",
          cause,
          context: reqContext,
          diagnostic: { causeMessage: cause?.message },
        });
      } else {
        error = new ApiError(
          "Could not connect to Borewell. Check your internet connection and try again.",
          {
            category: "network",
            code: "NETWORK_ERROR",
            cause,
            context: reqContext,
            diagnostic: { causeMessage: cause?.message },
          }
        );
      }

      if (shouldRetry(error, requestMethod, attempt, maxRetries)) {
        const delayMs =
          error.retryAfterMs ?? Math.min(300 * Math.pow(2, attempt), 1500);
        await wait(delayMs, signal);
        continue;
      }
      throw error;
    } finally {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (signal && externalAbortListener) {
        signal.removeEventListener("abort", externalAbortListener);
      }
    }

    const retryAfterHeader =
      response.headers?.get?.("Retry-After") ||
      response.headers?.get?.("retry-after");
    const retryAfterMs = parseRetryAfter(retryAfterHeader);

    let rawText = "";
    let data = {};
    let parseFailed = false;

    try {
      rawText = await response.text();
      if (rawText && rawText.trim().length > 0) {
        try {
          data = JSON.parse(rawText);
        } catch {
          parseFailed = true;
          data = null;
        }
      } else {
        data = {};
      }
    } catch (readErr) {
      const err = new ApiError(
        "Could not connect to Borewell. Check your internet connection and try again.",
        {
          category: "network",
          code: "NETWORK_ERROR",
          cause: readErr,
          context: { ...reqContext, status: response.status },
        }
      );
      if (shouldRetry(err, requestMethod, attempt, maxRetries)) {
        const delayMs = Math.min(300 * Math.pow(2, attempt), 1500);
        await wait(delayMs, signal);
        continue;
      }
      throw err;
    }

    if (!response.ok) {
      const apiErr = makeApiError(data, response.status, fallbackMessage, {
        ...reqContext,
        retryAfterMs,
      });

      if (shouldRetry(apiErr, requestMethod, attempt, maxRetries)) {
        const delayMs =
          apiErr.retryAfterMs ?? Math.min(300 * Math.pow(2, attempt), 1500);
        await wait(delayMs, signal);
        continue;
      }
      throw apiErr;
    }

    if (parseFailed) {
      throw new ApiError(
        "The server returned a response the app could not read.",
        {
          category: "parse",
          code: "INVALID_RESPONSE",
          status: response.status,
          context: { ...reqContext, status: response.status },
          diagnostic: { rawText: rawText.slice(0, 500) },
        }
      );
    }

    return data;
  }
}

// Backwards-compatible named export
export { requestJson as apiRequest };
