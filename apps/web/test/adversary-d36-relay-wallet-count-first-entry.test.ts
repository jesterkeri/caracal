// Adversary d36: the relay's per-wallet count (10 a minute per address and wallet, "Shared Wi-Fi limits" row in
// docs/decisions.md) keys on actorOf(), which takes the FIRST auth entry signed by a passkey wallet. Nothing makes that
// entry the wallet the call is for, so a request can put a decoy wallet's entry first and have every request counted
// under a different wallet: one wallet then gets past its 10, up to the address's 60.
// Real: the relay route, checkPayload, actorOf, clientKey on Vercel (VERCEL=1). Faked, as in shared-wifi-limits.test.ts:
// the chain (every contract reads as a Caracal passkey wallet) and the fee account (it cannot be loaded, so a request
// that passed its counts ends in a 503 before anything is built or sent).
import { Address, rpc, StrKey, xdr } from "@stellar/stellar-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SMART_ACCOUNT, TOKENS } from "../src/lib/stellar/config";
import { SPLIT_ID, transferArgs } from "./relay-fixtures";

beforeEach(() => {
  vi.resetModules(); // a fresh route: its counts start empty
  vi.stubEnv("VERCEL", "1");
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const wallet = (i: number) => StrKey.encodeContract(Buffer.alloc(32, i + 1));
const IP = "203.0.113.7";

/** An auth entry in the shape the wallet kit sends, signed (in shape) by `signer`, for the transfer of `from`. */
function entryFor(signer: string, call: xdr.InvokeContractArgs, nonce: string): xdr.SorobanAuthorizationEntry {
  return new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
      new xdr.SorobanAddressCredentials({ address: Address.fromString(signer).toScAddress(), nonce: xdr.Int64.fromString(nonce), signatureExpirationLedger: 1000, signature: xdr.ScVal.scvVoid() }),
    ),
    rootInvocation: new xdr.SorobanAuthorizedInvocation({ function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(call), subInvocations: [] }),
  });
}

/** A USDC transfer from `w`. `decoy`: another wallet's entry placed before w's own. */
function transferBy(w: string, decoy?: string): string {
  const call = new xdr.InvokeContractArgs({ contractAddress: Address.fromString(TOKENS.usdc).toScAddress(), functionName: "transfer", args: transferArgs(w, SPLIT_ID) });
  const func = xdr.HostFunction.hostFunctionTypeInvokeContract(call);
  const entries = [...(decoy ? [entryFor(decoy, call, "7")] : []), entryFor(w, call, "9")];
  return JSON.stringify({ func: func.toXDR("base64"), auth: entries.map((e) => e.toXDR("base64")) });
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
  return async (body: string) => {
    const res = await POST(new Request("https://caracal.test/api/relay", { method: "POST", headers: { "x-forwarded-for": IP }, body }));
    return res.status;
  };
}

describe("relay: the per-wallet count follows the wallet the call is for", () => {
  it("control: one wallet's requests are held to 10 a minute from one address", async () => {
    chainOfWallets();
    const send = await relay();
    const statuses: number[] = [];
    for (let i = 0; i < 14; i++) statuses.push(await send(transferBy(wallet(0))));
    expect(statuses.filter((s) => s === 503)).toHaveLength(10); // past the counts: the fee account could not be loaded
    expect(statuses.filter((s) => s === 429)).toHaveLength(4);
  });

  it("one wallet that signs 14 requests in a minute from one address gets no more than 10 past the count, whichever entry is first", async () => {
    chainOfWallets();
    const send = await relay();
    const statuses: number[] = [];
    // The same wallet (0) signs each; a different decoy wallet's entry comes first each time.
    for (let i = 0; i < 14; i++) statuses.push(await send(transferBy(wallet(0), wallet(i + 1))));
    const pastTheCount = statuses.filter((s) => s === 503).length;
    expect(pastTheCount, `statuses: ${statuses.join(",")}`).toBeLessThanOrEqual(10);
  });
});
