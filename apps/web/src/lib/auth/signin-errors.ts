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
 * (auth-js reports that as AuthRetryableFetchError: no answer, the request
 * deadline, or a gateway status). An answer Supabase did give, such as a 500,
 * is not "could not reach": it gets the generic message.
 */
export function exchangeErrorCode(error: { code?: string; name?: string; status?: number }): SigninErrorCode {
  if (error.code && EXCHANGE_EXPIRED.has(error.code)) return "expired";
  if (error.name === "AuthRetryableFetchError" || error.status === 0) return "unreachable";
  return "failed";
}

/**
 * The message code for a code exchange that threw instead of returning an
 * error: "unreachable" only for a network failure or the request deadline,
 * anything else (a setup or program error) gets the generic message.
 */
export function thrownExchangeErrorCode(e: unknown): SigninErrorCode {
  const name = e instanceof Error || e instanceof DOMException ? e.name : "";
  if (name === "TimeoutError" || name === "AbortError" || name === "AuthRetryableFetchError") return "unreachable";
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

/** Same-origin /signin URL carrying an error code. */
export function signinUrl(origin: string, code: SigninErrorCode | null): URL {
  const to = new URL("/signin", origin);
  if (code) to.searchParams.set("error", code);
  return to;
}
