// Sign-in errors reach /signin as a short code, never as free text, so a link
// cannot make attacker-chosen wording appear as a Caracal message. Only the
// messages below are ever shown.

export const SIGNIN_ERRORS = {
  not_started: "That sign-in didn't go through. Tap Continue with Google to try again.",
  cancelled: "You cancelled Google sign-in. Try again whenever you're ready.",
  expired: "That sign-in expired or was already used. Tap Continue with Google to start a fresh one.",
  config: "Sign-in isn't set up on this site yet.",
  failed: "Something went wrong while signing you in. Please try again.",
  unreachable: "We could not reach the sign-in service. Check your connection and try again.",
} as const;

/** Codes Supabase gives a code exchange that could not finish with this browser's sign-in attempt. */
const EXCHANGE_EXPIRED = new Set(["flow_state_expired", "flow_state_not_found", "flow_state_already_used", "bad_code_verifier", "bad_oauth_state", "bad_oauth_callback", "pkce_code_verifier_not_found"]);

/**
 * The message code for a failed code exchange. Only causes the error shows are
 * named: an expired or foreign sign-in attempt, or Supabase not answering
 * (no answer, the request deadline, or a 502, 503 or 504 gateway status). An
 * answer Supabase did give, such as a 500, is not "could not reach", even
 * though auth-js reports it as AuthRetryableFetchError: it gets the generic
 * message.
 */
export function exchangeErrorCode(error: { code?: string; name?: string; status?: number }): SigninErrorCode {
  if (error.code && EXCHANGE_EXPIRED.has(error.code)) return "expired";
  if (noAnswer(error)) return "unreachable";
  return "failed";
}

/** Gateway statuses: something between the browser and Supabase answered, not Supabase. */
const GATEWAY = new Set([502, 503, 504]);

/**
 * Whether auth-js reported that Supabase gave no usable answer. auth-js also
 * throws AuthRetryableFetchError, with the real status, for a 500 Supabase did
 * answer (adversary s2), so its name alone is not enough: only no status,
 * status 0 (no answer, the request deadline) or a gateway status counts.
 */
function noAnswer(error: { name?: string; status?: unknown }): boolean {
  if (error.status === 0) return true;
  if (error.name !== "AuthRetryableFetchError") return false;
  return typeof error.status !== "number" || GATEWAY.has(error.status);
}

/**
 * The message code for a code exchange that threw instead of returning an
 * error: "unreachable" only for a network failure or the request deadline,
 * anything else (a setup or program error) gets the generic message.
 */
export function thrownExchangeErrorCode(e: unknown): SigninErrorCode {
  const name = e instanceof Error || e instanceof DOMException ? e.name : "";
  if (name === "TimeoutError" || name === "AbortError") return "unreachable";
  if (name === "AuthRetryableFetchError") return noAnswer(e as { name?: string; status?: unknown }) ? "unreachable" : "failed";
  if (e instanceof TypeError && /fetch failed|Failed to fetch|NetworkError|Load failed/i.test(e.message)) return "unreachable";
  return "failed";
}

export type SigninErrorCode = keyof typeof SIGNIN_ERRORS;

/** The message for a code from the URL. Unknown codes get the generic message. */
export function signinErrorMessage(code: string | null): string | null {
  if (!code) return null;
  return Object.hasOwn(SIGNIN_ERRORS, code) ? SIGNIN_ERRORS[code as SigninErrorCode] : SIGNIN_ERRORS.failed;
}

/**
 * Maps the error Supabase or Google sends back (OAuth `error`, Supabase
 * `error_code`) to one of our codes. Returns null when there is no error.
 */
export function upstreamErrorCode(params: URLSearchParams): SigninErrorCode | null {
  const error = params.get("error");
  const errorCode = params.get("error_code");
  const description = params.get("error_description");
  if (!error && !errorCode && !description) return null;
  // "Cancelled" only when nothing more specific came with it: access_denied
  // with its own error code (a disabled sign-up, a banned user) is not a
  // cancellation, and is not claimed to be one.
  if (error === "access_denied" && (!errorCode || errorCode === "access_denied")) return "cancelled";
  // A sign-in attempt that expired, was already used (a retried or reloaded tab) or is not this browser's: start again.
  if (errorCode && EXCHANGE_EXPIRED.has(errorCode)) {
    return "expired";
  }
  return "failed";
}

/**
 * Error names Supabase Auth or an OAuth provider sends back that may be written to a log. A link can put anything in
 * `error` or `error_code`, a token included, so only these names are ever logged (Codex sign-in R1).
 */
const LOGGABLE_UPSTREAM = new Set([
  ...EXCHANGE_EXPIRED,
  // OAuth 2.0 authorization error responses (RFC 6749 4.1.2.1).
  "access_denied",
  "invalid_request",
  "unauthorized_client",
  "unsupported_response_type",
  "invalid_scope",
  "server_error",
  "temporarily_unavailable",
  // Supabase Auth error codes a sign-in may come back with.
  "signup_disabled",
  "user_banned",
  "provider_disabled",
  "oauth_provider_not_supported",
  "email_not_confirmed",
  "provider_email_needs_verification",
  "identity_already_exists",
  "validation_failed",
  "unexpected_failure",
  "over_request_rate_limit",
  "request_timeout",
  "otp_expired",
]);

/** What a log line may say about an error name from an address: the name if it is a known one, otherwise a fixed label. */
export function upstreamLogLabel(value: string | null): string {
  if (value === null) return "(none)";
  return LOGGABLE_UPSTREAM.has(value) ? value : "unrecognized";
}

/** Error class names a log line may carry: auth-js 2.119.2's (lib/errors.ts) and the platform's. */
const LOGGABLE_NAMES = new Set([
  "AuthError",
  "AuthApiError",
  "AuthUnknownError",
  "AuthRetryableFetchError",
  "AuthSessionMissingError",
  "AuthInvalidTokenResponseError",
  "AuthInvalidCredentialsError",
  "AuthImplicitGrantRedirectError",
  "AuthPKCEGrantCodeExchangeError",
  "AuthPKCECodeVerifierMissingError",
  "AuthRefreshDiscardedError",
  "AuthInvalidJwtError",
  "AuthWeakPasswordError",
  "Error",
  "TypeError",
  "RangeError",
  "SyntaxError",
  "TimeoutError",
  "AbortError",
  "SecurityError",
  "QuotaExceededError",
  "InvalidStateError",
  "NotAllowedError",
  "NetworkError",
]);

/** Error codes a log line may carry: the address codes above, the expired-exchange ones, and session ones. */
const LOGGABLE_CODES = new Set([
  ...LOGGABLE_UPSTREAM,
  ...EXCHANGE_EXPIRED,
  "session_not_found",
  "session_expired",
  "refresh_token_not_found",
  "refresh_token_already_used",
  "bad_jwt",
  "no_authorization",
  "user_not_found",
  "unexpected_audience",
]);

/**
 * What a log line may say about an error from Supabase Auth or a throw on a sign-in path (Codex sign-in R3): its class
 * name and code if they are known ones, otherwise a fixed label, and its HTTP status. Never its message, which carries
 * whatever the upstream answer held.
 */
export function authErrorLabel(e: unknown): string {
  if (typeof e !== "object" || e === null) return "unrecognized error";
  const o = e as { name?: unknown; code?: unknown; status?: unknown };
  const parts = [typeof o.name === "string" && LOGGABLE_NAMES.has(o.name) ? o.name : "unrecognized error"];
  if (typeof o.code === "string") parts.push(`code ${LOGGABLE_CODES.has(o.code) ? o.code : "unrecognized"}`);
  if (typeof o.status === "number" && Number.isInteger(o.status) && o.status >= 0 && o.status <= 599) parts.push(`status ${o.status}`);
  return parts.join(", ");
}

/** The shape auth-js gives a PKCE flow id (auth-js 2.119.2 lib/helpers.ts PKCE_FLOW_ID_PATTERN). */
const FLOW_ID = /^[a-zA-Z0-9_-]{8,64}$/;

/**
 * The sign-in's flow id from a callback address (sb_flow_id): the id itself, "none" when the address has none, or
 * "invalid" for a value auth-js would not accept (Codex sign-in R2).
 */
export function callbackFlowId(params: URLSearchParams): string | "none" | "invalid" {
  const v = params.get("sb_flow_id");
  if (v === null) return "none";
  return FLOW_ID.test(v) ? v : "invalid";
}

/** Same-origin /signin URL carrying an error code. */
export function signinUrl(origin: string, code: SigninErrorCode | null): URL {
  const to = new URL("/signin", origin);
  if (code) to.searchParams.set("error", code);
  return to;
}
