// Adversary d36: the relay's per-wallet count (10 a minute per address and wallet, "Shared Wi-Fi limits" row in
// docs/decisions.md) keys on actorOf(), which takes the FIRST auth entry signed by a passkey wallet. Nothing makes that
// entry the wallet the call is for, so a request can put a decoy wallet's entry first and have every request counted
// under a different wallet: one wallet then gets past its 10, up to the address's 60.
// Real: the relay route, checkPayload, actorsOf, clientKey on Vercel (VERCEL=1). Faked: relay-signed-harness.ts.
// Harness changed after Codex design R3 moved the wallet count after the enforcing simulation (disclosed in its row):
// this file first faked a fee account that could not be loaded, so "past the count" was a 503 before anything was
// built; the count now comes after that, so the sponsor's build is faked by who signs (wallet 0 signs, the decoys do
// not, the worst case: decoys let through) and "past the count" is a request sent (200). The assertions are unchanged.
import { StrKey } from "@stellar/stellar-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeSponsorBuild, relayFrom, signedBy, transferBody } from "./relay-signed-harness";

beforeEach(() => {
  vi.resetModules(); // a fresh route: its counts start empty
  vi.stubEnv("VERCEL", "1");
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.doUnmock("../src/lib/relay/sponsor");
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const wallet = (i: number) => StrKey.encodeContract(Buffer.alloc(32, i + 1));
const IP = "203.0.113.7";
const transferBy = (w: string, decoy?: string) => transferBody(w, decoy);

/** The relay as one address; only wallet 0 can sign. */
async function relay() {
  fakeSponsorBuild();
  signedBy.add(wallet(0));
  const post = await relayFrom();
  return async (body: string) => (await post(IP, body)).status;
}

describe("relay: the per-wallet count follows the wallet the call is for", () => {
  it("control: one wallet's requests are held to 10 a minute from one address", async () => {
    const send = await relay();
    const statuses: number[] = [];
    for (let i = 0; i < 14; i++) statuses.push(await send(transferBy(wallet(0))));
    expect(statuses.filter((s) => s === 200)).toHaveLength(10); // past the counts: sent
    expect(statuses.filter((s) => s === 429)).toHaveLength(4);
  });

  it("one wallet that signs 14 requests in a minute from one address gets no more than 10 past the count, whichever entry is first", async () => {
    const send = await relay();
    const statuses: number[] = [];
    // The same wallet (0) signs each; a different decoy wallet's entry comes first each time.
    for (let i = 0; i < 14; i++) statuses.push(await send(transferBy(wallet(0), wallet(i + 1))));
    const pastTheCount = statuses.filter((s) => s === 200).length;
    expect(pastTheCount, `statuses: ${statuses.join(",")}`).toBeLessThanOrEqual(10);
  });
});
