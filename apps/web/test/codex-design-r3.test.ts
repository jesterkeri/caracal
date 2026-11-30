// Codex design R3 (REVISE, one P2): the relay took the per-wallet count after checking the request's shape but before
// the simulation enforced its signatures, so someone on the same Wi-Fi could send ten policy-shaped requests naming a
// guest's public wallet with no valid signature and leave the guest refused for a minute. The count is now taken only
// after the simulation passes, just before sending; the per-address and per-process counts still come first.
// Harness: relay-signed-harness.ts (the sponsor's enforcing build faked by who signs; the rest of the route real).
import { StrKey } from "@stellar/stellar-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeSponsorBuild, relayFrom, signedBy, transferBody } from "./relay-signed-harness";

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("VERCEL", "1");
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.doUnmock("../src/lib/relay/sponsor");
  vi.restoreAllMocks();
});

const GUEST = StrKey.encodeContract(Buffer.alloc(32, 7));
const WIFI = "203.0.113.7";

describe("Codex design R3: requests without the wallet's signature do not use up its count", () => {
  it("ten unsigned requests naming a guest's wallet from the same Wi-Fi leave the guest's next request sent", async () => {
    fakeSponsorBuild();
    const send = await relayFrom();
    for (let i = 0; i < 10; i++) {
      const r = await send(WIFI, transferBody(GUEST));
      expect(r.status, r.error).toBe(403); // refused by the enforcing simulation, nothing sent
    }
    signedBy.add(GUEST);
    const guest = await send(WIFI, transferBody(GUEST));
    expect(guest.status, guest.error).toBe(200);
  });

  it("control: the guest's own signed requests are held to 10 a minute, the eleventh refused saying nothing was sent", async () => {
    fakeSponsorBuild();
    signedBy.add(GUEST);
    const send = await relayFrom();
    for (let i = 0; i < 10; i++) expect((await send(WIFI, transferBody(GUEST))).status).toBe(200);
    const eleventh = await send(WIFI, transferBody(GUEST));
    expect(eleventh.status).toBe(429);
    expect(eleventh.error).toMatch(/Too many requests for this wallet\. Wait a minute\. Nothing was sent\./);
  });
});
