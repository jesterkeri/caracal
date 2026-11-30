// POST /money/earnings: the payments a passkey wallet's split contract recorded, valued at CBN rates, for the
// Money page. Like /tax/estimate it runs on the server (CBN's rate list allows no browser requests), reads only
// public data and returns no secret, so it needs no sign-in, and it has the same per-client and per-process limits.

import { clientKey, readBounded, WindowLimiter } from "@/lib/relay/policy";
import { NETWORK } from "@/lib/stellar/config";
import { fetchNfemTable } from "@/lib/tax/cbn-rates";
import { rpcChainReader } from "@/lib/tax/chain-payments";
import { ESTIMATE_DEADLINE_MS, deadlineSignal, fetchUntil } from "@/lib/tax/deadline";
import { parseEarningsRequest, readEarnings } from "@/lib/money/earnings";

const MAX_BODY_BYTES = 1_000;
// Guests on one Wi-Fi share one address, so the count that matters is per address and wallet (6 a minute, checked once
// the request is read); the per-address count only stops one address flooding the route, and the per-process count
// bounds everything.
const perClient = new WindowLimiter(60, 60_000);
const perWallet = new WindowLimiter(6, 60_000);
const perInstance = new WindowLimiter(120, 60_000);

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });

export async function POST(request: Request): Promise<Response> {
  const client = clientKey(request, process.env);
  if (!perClient.take(client)) return json({ error: "Too many requests came from this address. Wait a minute and try again." }, 429);
  if (!perInstance.take("all")) return json({ error: "Caracal is answering too many requests right now. Try again in a minute." }, 429);
  const deadline = deadlineSignal();
  const stop = AbortSignal.any([request.signal, deadline.signal]);
  const until = fetchUntil(stop);
  const stopped = () =>
    deadline.signal.aborted
      ? json({ status: "unavailable", message: `Reading your payments took longer than ${ESTIMATE_DEADLINE_MS / 1000} seconds, so Caracal stopped. Try again.` })
      : json({ error: "The request was cancelled." }, 400);
  try {
    let text: string;
    try {
      const read = await readBounded(request, MAX_BODY_BYTES, stop);
      if (read === null) return json({ error: "The request was too large." }, 400);
      text = read;
    } catch {
      if (stop.aborted) return stopped();
      return json({ error: "The request could not be read." }, 400);
    }
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      return json({ error: "The request was not valid JSON." }, 400);
    }
    const parsed = parseEarningsRequest(body);
    if (!parsed.ok) return json({ error: parsed.message }, 400);
    if (!perWallet.take(`${client} ${parsed.wallet}`)) return json({ error: "Too many requests came for this wallet from this address. Wait a minute and try again." }, 429);
    if (!/^https:\/\//i.test(NETWORK.rpcUrl)) return json({ error: "This server's Stellar RPC setting must be an https address." }, 500);
    const outcome = await readEarnings(parsed.wallet, {
      chain: rpcChainReader(NETWORK.rpcUrl, until),
      rateTable: () => fetchNfemTable(until),
      now: () => new Date(),
    });
    if (stop.aborted) return stopped();
    return json(outcome);
  } catch (e) {
    if (stop.aborted) return stopped();
    console.error("earnings read failed:", e instanceof Error ? e.message : String(e));
    return json({ error: "Reading your payments failed unexpectedly." }, 500);
  } finally {
    deadline.clear();
  }
}
