// Tax and split merge (2026-11-28): the tax branch pinned the split wasm with the constructor's `created` event
// (ca6bef...) and kept the 2026-11-25 wasm (b97d71...) as earlier, callable through the relay so a split deployed
// from it never strands its USDC. loadSplit (from the split branch) accepted only SPLIT.wasmHash, so after the merge
// such a split read as "does not run Caracal's split code" and showed no balance and offered no withdrawal, although
// the relay would still sponsor its calls (Codex tax R5: loadSplit must accept SPLIT_CALLABLE_WASM). The pots and
// settings answers are the real ones captured from testnet (see split-chain.test.ts).
import { Address, nativeToScVal, rpc, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { loadSplit } from "../src/lib/split/actions";
import { SPLIT, SPLIT_CALLABLE_WASM } from "../src/lib/stellar/config";
import { splitAddressFor } from "../src/lib/stellar/split-address";
import { WALLET } from "./relay-fixtures";

const BALANCES_RETVAL = "AAAAEAAAAAEAAAADAAAACgAAAAAAAAAAAAAAAAAAJxAAAAAKAAAAAAAAAAAAAAAAAAA6mAAAAAoAAAAAAAAAAAAAAAAAAST4";
const USDC = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
const EARLIER = "b97d71c33aa88dbc12bacb07f4903590e2a0ad4fc4729219e8e9c94d6c2f8c58";
const OTHER = "ab".repeat(32);

const ok = (v: xdr.ScVal) => ({ result: { retval: v, auth: [] }, latestLedger: 1 }) as unknown as rpc.Api.SimulateTransactionResponse;
const config = xdr.ScVal.scvVec([nativeToScVal(Address.fromString(WALLET)), nativeToScVal(Address.fromString(USDC)), xdr.ScVal.scvU32(1000), xdr.ScVal.scvU32(1500)]);

/** A network whose split instance runs `wasm`, owned by WALLET. */
function network(wasm: string) {
  const split = splitAddressFor(WALLET);
  const entry = xdr.LedgerEntryData.contractData(
    new xdr.ContractDataEntry({
      ext: new xdr.ExtensionPoint(0),
      contract: new Address(split).toScAddress(),
      key: xdr.ScVal.scvLedgerKeyContractInstance(),
      durability: xdr.ContractDataDurability.persistent(),
      val: xdr.ScVal.scvContractInstance(new xdr.ScContractInstance({ executable: xdr.ContractExecutable.contractExecutableWasm(Buffer.from(wasm, "hex")), storage: null })),
    }),
  );
  return {
    async simulateTransaction(tx: { operations: { func: xdr.HostFunction }[] }) {
      const fn = tx.operations[0].func.invokeContract().functionName().toString();
      if (fn === "balances") return ok(xdr.ScVal.fromXDR(BALANCES_RETVAL, "base64"));
      if (fn === "config") return ok(config);
      throw new Error(`unexpected call ${fn}`);
    },
    async getLedgerEntries() {
      return { entries: [{ liveUntilLedgerSeq: 500, val: entry }], latestLedger: 100 };
    },
  } as never;
}

describe("loadSplit after the tax and split merge", () => {
  it("the earlier wasm is one the relay still calls", () => {
    expect(SPLIT_CALLABLE_WASM).toContain(EARLIER);
    expect(SPLIT.wasmHash).not.toBe(EARLIER);
  });

  it("a split deployed from the earlier wasm is shown, with its pots and settings", async () => {
    const l = await loadSplit(network(EARLIER), WALLET);
    expect(l.kind).toBe("present");
    if (l.kind === "present") expect(l.pots.spend).toBe(BigInt(75_000));
  });

  it("control: a split from the current wasm is shown", async () => {
    expect((await loadSplit(network(SPLIT.wasmHash), WALLET)).kind).toBe("present");
  });

  it("control: a contract running other code is still refused", async () => {
    const l = await loadSplit(network(OTHER), WALLET);
    expect(l.kind === "error" && l.message).toMatch(/does not run Caracal's split code/);
  });
});
