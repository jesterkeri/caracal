// A relay test harness for the per-wallet count (Codex design R3): the fee sponsor's build, which simulates with every
// signature enforced, is faked so a request passes it only when a wallet in `signedBy` signs it, as a real passkey
// signature would. A wallet entry with no valid signature, alone, is refused there, as the real simulation refuses
// it. Entries of other wallets beside a valid one are let through, the worst case for the count (whether the host
// checks an unused entry is not assumed). Everything else in the route is real; Channels is the local fake from
// setup-relay-server.ts, which confirms. Every contract reads as a Caracal passkey wallet.
import { Address, rpc, xdr } from "@stellar/stellar-sdk";
import { vi } from "vitest";
import { SMART_ACCOUNT, TOKENS } from "../src/lib/stellar/config";
import { SPLIT_ID, transferArgs } from "./relay-fixtures";

export const signedBy = new Set<string>();

/** The passkey wallets that sign a request's auth entries. */
function signers(body: { auth: string[] }): string[] {
  return body.auth.flatMap((a) => {
    const cr = xdr.SorobanAuthorizationEntry.fromXDR(a, "base64").credentials();
    if (cr.switch().name !== "sorobanCredentialsAddress") return [];
    const s = Address.fromScAddress(cr.address().address()).toString();
    return s.startsWith("C") ? [s] : [];
  });
}

/** Call before importing the route. */
export function fakeSponsorBuild() {
  signedBy.clear();
  vi.doMock("../src/lib/relay/sponsor", async () => {
    const actual = await vi.importActual<typeof import("../src/lib/relay/sponsor")>("../src/lib/relay/sponsor");
    return {
      ...actual,
      buildSponsoredTx: async (body: { func: string; auth: string[] }) =>
        signers(body).some((s) => signedBy.has(s))
          ? { ok: true as const, xdr: "AAAA", latestLedger: 1000 }
          : { ok: false as const, status: 403, error: "The wallet's signature did not verify in simulation. Nothing was sent." },
    };
  });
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
}

function entryFor(signer: string, call: xdr.InvokeContractArgs, nonce: string): xdr.SorobanAuthorizationEntry {
  return new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
      new xdr.SorobanAddressCredentials({ address: Address.fromString(signer).toScAddress(), nonce: xdr.Int64.fromString(nonce), signatureExpirationLedger: 1000, signature: xdr.ScVal.scvVoid() }),
    ),
    rootInvocation: new xdr.SorobanAuthorizedInvocation({ function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(call), subInvocations: [] }),
  });
}

/** A USDC transfer from `w`, with an entry for `w`. `decoy`: another wallet's entry placed before it. */
export function transferBody(w: string, decoy?: string): string {
  const call = new xdr.InvokeContractArgs({ contractAddress: Address.fromString(TOKENS.usdc).toScAddress(), functionName: "transfer", args: transferArgs(w, SPLIT_ID) });
  const func = xdr.HostFunction.hostFunctionTypeInvokeContract(call);
  const entries = [...(decoy ? [entryFor(decoy, call, "7")] : []), entryFor(w, call, "9")];
  return JSON.stringify({ func: func.toXDR("base64"), auth: entries.map((e) => e.toXDR("base64")) });
}

/** The real relay route, posting as `ip`. */
export async function relayFrom() {
  const { POST } = await import("../src/app/api/relay/route");
  return async (ip: string, body: string) => {
    const res = await POST(new Request("https://caracal.test/api/relay", { method: "POST", headers: { "x-forwarded-for": ip }, body }));
    return { status: res.status, error: ((await res.json()) as { error?: string }).error ?? "" };
  };
}
