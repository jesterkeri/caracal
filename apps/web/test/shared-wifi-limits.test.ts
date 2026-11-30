// Shared Wi-Fi (Joshua's decision, 30 Nov, before the Lagos showcase): guests on one Wi-Fi share one public address,
// so the relay, the Money page's payments read and the tax estimate count requests per address AND wallet, with a
// looser per-address count and the per-process count as the outer bounds.
// Real: the three routes, the relay's policy (checkPayload, actorsOf), clientKey on Vercel (VERCEL=1). Faked: the
// chain's answers (every contract reads as a Caracal passkey wallet; the fee account cannot be loaded, so a relay
// request that passed its counts ends in a 503 before anything is built), and the payments and estimate reads
// (an RPC that never answers until the caller goes away).
import { Address, rpc, StrKey, xdr } from "@stellar/stellar-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { actorsOf, WindowLimiter } from "../src/lib/relay/policy";
import { SMART_ACCOUNT, TOKENS } from "../src/lib/stellar/config";
import { SHARED_DEPLOYER, SPLIT_ID, transferArgs } from "./relay-fixtures";

beforeEach(() => {
  vi.resetModules(); // fresh routes: their counts start empty
  vi.stubEnv("VERCEL", "1");
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const wallet = (i: number) => StrKey.encodeContract(Buffer.alloc(32, i + 1));
const from = (ip: string) => ({ "x-forwarded-for": ip });

/** A USDC transfer from `w`, signed (in shape) by `w`: what the relay's policy lets through to the fee account. */
function transferBy(w: string): string {
  const func = xdr.HostFunction.hostFunctionTypeInvokeContract(
    new xdr.InvokeContractArgs({ contractAddress: Address.fromString(TOKENS.usdc).toScAddress(), functionName: "transfer", args: transferArgs(w, SPLIT_ID) }),
  );
  const auth = new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
      new xdr.SorobanAddressCredentials({ address: Address.fromString(w).toScAddress(), nonce: xdr.Int64.fromString("9"), signatureExpirationLedger: 1000, signature: xdr.ScVal.scvVoid() }),
    ),
    rootInvocation: new xdr.SorobanAuthorizedInvocation({ function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(func.invokeContract()), subInvocations: [] }),
  });
  return JSON.stringify({ func: func.toXDR("base64"), auth: [auth.toXDR("base64")] });
}

/** Every contract reads as a Caracal passkey wallet; the fee account cannot be loaded (nothing is built or sent). */
function chainOfWallets() {
  vi.spyOn(rpc.Server.prototype, "getLedgerEntries").mockImplementation((async (...keys: xdr.LedgerKey[]) => ({
    entries: keys.map((k) => {
      const inst = new xdr.ScContractInstance({ executable: xdr.ContractExecutable.contractExecutableWasm(Buffer.from(SMART_ACCOUNT.accountWasmHash, "hex")), storage: null });
      const data = new xdr.ContractDataEntry({
        ext: new xdr.ExtensionPoint(0),
        contract: k.contractData().contract(),
        key: xdr.ScVal.scvLedgerKeyContractInstance(),
        durability: xdr.ContractDataDurability.persistent(),
        val: xdr.ScVal.scvContractInstance(inst),
      });
      return { val: xdr.LedgerEntryData.contractData(data) };
    }),
  })) as never);
  vi.spyOn(rpc.Server.prototype, "getAccount").mockRejectedValue(new Error("Account not found: fee account"));
}

async function relay() {
  const { POST } = await import("../src/app/api/relay/route");
  return async (ip: string, w: string) => {
    const res = await POST(new Request("https://caracal.test/api/relay", { method: "POST", headers: from(ip), body: transferBy(w) }));
    return { status: res.status, error: ((await res.json()) as { error?: string }).error ?? "" };
  };
}

describe("shared Wi-Fi: the relay counts per address and wallet", () => {
  it("twelve guests behind one address each get their own count of 10", async () => {
    chainOfWallets();
    const send = await relay();
    for (let i = 0; i < 12; i++) {
      const r = await send("203.0.113.7", wallet(i));
      expect(r.status, `guest ${i}: ${r.error}`).toBe(503); // past the counts: the fee account could not be loaded
    }
  });

  it("one wallet's eleventh request in a minute from one address is refused, saying nothing was sent", async () => {
    chainOfWallets();
    const send = await relay();
    for (let i = 0; i < 10; i++) expect((await send("203.0.113.7", wallet(0))).status).toBe(503);
    const eleventh = await send("203.0.113.7", wallet(0));
    expect(eleventh.status).toBe(429);
    expect(eleventh.error).toMatch(/Too many requests for this wallet\. Wait a minute\. Nothing was sent\./);
    // Another guest on the same Wi-Fi, and the same wallet from another address, are not held by it.
    expect((await send("203.0.113.7", wallet(1))).status).toBe(503);
    expect((await send("198.51.100.9", wallet(0))).status).toBe(503);
  });

  it("one address is still bounded: 60 requests a minute, whatever wallets they name", async () => {
    chainOfWallets();
    const send = await relay();
    for (let i = 0; i < 60; i++) expect((await send("203.0.113.7", wallet(i))).status).toBe(503);
    const next = await send("203.0.113.7", wallet(99));
    expect(next.status).toBe(429);
    expect(next.error).toMatch(/^Too many requests\. Wait a minute\. Nothing was sent\.$/);
  });

  it("actorsOf: the signing passkey wallets; for a creation by the shared deployer alone, the deployer and the salt", () => {
    expect(actorsOf(JSON.parse(transferBy(wallet(3))))).toEqual([wallet(3)]);
    const create = (salt: number) =>
      xdr.HostFunction.hostFunctionTypeCreateContractV2(
        new xdr.CreateContractArgsV2({
          contractIdPreimage: xdr.ContractIdPreimage.contractIdPreimageFromAddress(new xdr.ContractIdPreimageFromAddress({ address: Address.fromString(SHARED_DEPLOYER).toScAddress(), salt: Buffer.alloc(32, salt) })),
          executable: xdr.ContractExecutable.contractExecutableWasm(Buffer.from(SMART_ACCOUNT.accountWasmHash, "hex")),
          constructorArgs: [],
        }),
      ).toXDR("base64");
    const [a] = actorsOf({ func: create(1), auth: [] });
    expect(a).toBe(`${SHARED_DEPLOYER}/${"01".repeat(32)}`);
    expect(actorsOf({ func: create(2), auth: [] })).not.toEqual([a]);
  });
});

describe("WindowLimiter.takeAll", () => {
  it("records every key only when all have room, so a refusal uses up nobody's count", () => {
    const l = new WindowLimiter(2, 60_000);
    expect(l.takeAll(["a", "b"], 0)).toBe(true);
    expect(l.takeAll(["a", "a"], 1)).toBe(true); // one hit, not two
    expect(l.takeAll(["a", "b"], 2)).toBe(false); // a is full
    expect(l.takeAll(["b"], 3)).toBe(true); // b kept its room
    expect(l.takeAll(["b"], 4)).toBe(false);
    expect(l.takeAll(["a", "b"], 60_000)).toBe(true); // a fresh window
  });
});

/** A read route whose chain and rate reads never answer until the caller goes away. */
async function readRoute(path: "money" | "tax") {
  vi.stubGlobal("fetch", (_u: unknown, init?: RequestInit) => new Promise((_, reject) => init?.signal?.addEventListener("abort", () => reject(new Error("aborted")))));
  const { POST } =
    path === "money" ? await import("../src/app/money/earnings/route") : await import("../src/app/tax/estimate/route");
  const url = path === "money" ? "https://caracal.test/money/earnings" : "https://caracal.test/tax/estimate";
  const callers: AbortController[] = [];
  const running: Promise<Response>[] = [];
  /** Starts one request; a request that passed every count stays waiting on the network. */
  const ask = async (ip: string, w: string): Promise<number | "reading"> => {
    const c = new AbortController();
    callers.push(c);
    const p = POST(new Request(url, { method: "POST", headers: from(ip), body: JSON.stringify(path === "money" ? { wallet: w } : { wallet: w, otherIncome: { kind: "all-in-caracal" } }), signal: c.signal }));
    running.push(p);
    const first = await Promise.race([p.then((r) => r.status), new Promise<"reading">((r) => setTimeout(() => r("reading"), 15))]);
    return first;
  };
  const end = async () => {
    callers.forEach((c) => c.abort());
    await Promise.allSettled(running);
  };
  return { ask, end };
}

describe.each(["money", "tax"] as const)("shared Wi-Fi: the %s read counts per address and wallet", (path) => {
  it("twelve guests behind one address are each read; one wallet's seventh in a minute is refused", async () => {
    const { ask, end } = await readRoute(path);
    try {
      for (let i = 0; i < 12; i++) expect(await ask("203.0.113.7", wallet(i)), `guest ${i}`).toBe("reading");
      for (let i = 0; i < 5; i++) expect(await ask("203.0.113.7", wallet(0))).toBe("reading");
      expect(await ask("203.0.113.7", wallet(0))).toBe(429);
      expect(await ask("198.51.100.9", wallet(0))).toBe("reading");
    } finally {
      await end();
    }
  });
});
