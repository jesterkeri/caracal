// Google sends the user back to Supabase, and Supabase sends them here with a
// one-time `code`. Exchanging it (PKCE) sets the session cookie. Opening this
// URL by hand has no code, so it shows an error instead of signing anyone in.
// Errors go to /signin as a known code, never as upstream text.
import { NextResponse } from "next/server";
import { authErrorLabel, callbackFlowId, exchangeErrorCode, signinUrl, thrownExchangeErrorCode, upstreamErrorCode, upstreamLogLabel, type SigninErrorCode } from "@/lib/auth/signin-errors";
import { supabaseEnvOrNull } from "@/lib/supabase/env";
import { supabaseServer } from "@/lib/supabase/server";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const back = (code: SigninErrorCode) => NextResponse.redirect(signinUrl(url.origin, code));

  const upstream = upstreamErrorCode(url.searchParams);
  if (upstream) {
    console.error("sign-in error from Supabase:", upstreamLogLabel(url.searchParams.get("error_code") ?? url.searchParams.get("error")));
    return back(upstream);
  }
  const code = url.searchParams.get("code");
  if (!code) return back("not_started");
  if (!supabaseEnvOrNull()) return back("config");
  // The exchange uses the verifier of the sign-in this address names (sb_flow_id), not the latest one started in this
  // browser, so two sign-ins in two tabs each finish (Codex sign-in R2). An address without one is an older sign-in:
  // the latest verifier is used, as before. A malformed one is refused before anything is exchanged or spent.
  const flowId = callbackFlowId(url.searchParams);
  if (flowId === "invalid") return back("expired");

  let error: { code?: string; name?: string; status?: number; message: string } | null;
  try {
    const supabase = await supabaseServer();
    ({ error } = await supabase.auth.exchangeCodeForSession(code, flowId === "none" ? undefined : { flowId }));
  } catch (e) {
    // Named "unreachable" only when the throw shows the network or the 10 s
    // deadline; anything else is not blamed on the person's connection.
    console.error("sign-in code exchange threw:", authErrorLabel(e));
    return back(thrownExchangeErrorCode(e));
  }
  if (error) {
    // The error's name, code and status only, never its message (Codex sign-in R3).
    console.error("sign-in code exchange failed:", authErrorLabel(error));
    return back(exchangeErrorCode(error));
  }
  // Signed in: the guided setup works out what is left, and sends someone already set up to Home.
  return NextResponse.redirect(new URL("/setup", url.origin));
}
