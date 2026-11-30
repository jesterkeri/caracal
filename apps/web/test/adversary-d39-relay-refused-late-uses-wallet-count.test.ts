// Adversary d39. docs/decisions.md, "Shared Wi-Fi limits" and "Codex design R3": a request over a limit or refused is
// to use up nobody's count ("a request that was refused still uses up a wallet's count" is the failure), and Codex
// design R3 says the per-wallet count is taken "just before sending", "A request refused ... uses up no wallet's count".
// In apps/web/src/app/api/relay/route.ts the count (perWallet.takeAll) is taken after the simulation passes, and only
// AFTER it does the route check again whether the request is too late (its caller has gone, or the 60 s send deadline
// passed while the simulation ran). A request refused there ("Nothing was sent") has already used up the wallet's count,
// so ten such refusals leave the wallet's next, live request refused for a minute although nothing was ever sent.
// Harness: relay-signed-harness.ts (the route is real; the sponsor's build is faked to pass for a signing wallet).
import { StrKey } from "@stellar/stellar-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeSponsorBuild, signedBy, transferBody } from "./relay-signed-harness";

const GUEST = StrKey.encodeContract(Buffer.alloc(32, 7));
const WIFI = "203.0.113.7";

/** What the faked build does while it "simulates" one request. */
let duringBuild: () => void = () => {};

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("VERCEL", "1");
  vi.spyOn(console, "error").mockImplementation(() => {});
  // The harness fakes the chain lookups; its build is replaced by one that also runs `duringBuild`.
  fakeSponsorBuild();
  signedBy.add(GUEST);
  duringBuild = () => {};
  vi.doMock("../src/lib/relay/sponsor", async () => {
    const actual = await vi.importActual<typeof import("../src/lib/relay/sponsor")>("../src/lib/relay/sponsor");
    return {
      ...actual,
      buildSponsoredTx: async () => {
        duringBuild();
        return { ok: true as const, xdr: "AAAA", latestLedger: 1000 };
      },
    };
  });
});
afterEach(() => {
  vi.doUnmock("../src/lib/relay/sponsor");
  vi.restoreAllMocks();
});

async function sender() {
  const { POST } = await import("../src/app/api/relay/route");
  return async (signal?: AbortSignal) => {
    const res = await POST(new Request("https://caracal.test/api/relay", { method: "POST", headers: { "x-forwarded-for": WIFI }, body: transferBody(GUEST), signal }));
    return { status: res.status, error: ((await res.json()) as { error?: string }).error ?? "" };
  };
}

describe("adversary d39: a request refused as too late uses up the wallet's per-minute count", () => {
  it("control: a request whose caller went away during the simulation is refused saying nothing was sent", async () => {
    const send = await sender();
    const stop = new AbortController();
    duringBuild = () => stop.abort();
    const r = await send(stop.signal);
    expect(r.status, r.error).toBe(499);
    expect(r.error).toMatch(/Nothing was sent/);
  });

  it("ten cancelled requests (each refused, nothing sent) leave the wallet's next live request sent", async () => {
    const send = await sender();
    for (let i = 0; i < 10; i++) {
      const stop = new AbortController();
      duringBuild = () => stop.abort();
      const r = await send(stop.signal);
      expect(r.status, r.error).toBe(499);
    }
    duringBuild = () => {};
    const live = await send();
    expect(live.status, live.error).toBe(200);
  });

  it("ten requests that passed the 60 s send deadline during the simulation (refused busy) leave the wallet's next request sent", async () => {
    const send = await sender();
    let skew = 0;
    const real = performance.now.bind(performance);
    vi.spyOn(performance, "now").mockImplementation(() => real() + skew);
    for (let i = 0; i < 10; i++) {
      duringBuild = () => {
        skew += 61_000;
      };
      const r = await send();
      expect(r.status, r.error).toBe(503);
      expect(r.error).toMatch(/Nothing was sent/);
    }
    duringBuild = () => {};
    const live = await send();
    expect(live.status, live.error).toBe(200);
  });
});
