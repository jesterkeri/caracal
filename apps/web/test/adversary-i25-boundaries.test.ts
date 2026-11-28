// Adversary i25: a fresh goal-briefed pass over the whole invoices component (owner side, payer side, relay policy for
// its calls, the invoice details migration) on a520c2e. Goal 1 (the relay forwards a call it should refuse), goal 3 (a
// state or action offered while an earlier write may still land, with locks granted in later tasks) and goal 5 (odd
// values in storage).
//
// Every test here PASSES: pass i25 found no defect. They are kept as regression checks, and were not shown to fail on
// the current code. Real: src/lib/relay (the Caracal policy over the repo's relay fixtures), src/lib/invoices/confirmed.ts
// and attempt.ts. Faked: the wasm and instance lookups, Web Locks (a model of the browser's: exclusive, granted from a
// later task, `ifAvailable` answers null while another holder has the name) and localStorage (a Map).
import { Address, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CARACAL_POLICY } from "../src/lib/relay/caracal-policy";
import { checkPayload } from "../src/lib/relay/policy";
import { TOKENS } from "../src/lib/stellar/config";
import type { Locks } from "../src/lib/auth/creation-lock";
import { CONFIRMED_KEY, confirmedOf, updateConfirmed } from "../src/lib/invoices/confirmed";
import { attemptIn, beginAttempt, cancelSlot, endAttempt, paySlot } from "../src/lib/invoices/attempt";
import { CLI_OWNER, SPLIT_ID, WALLET, addr, depositArgs, lookupInstance, lookupWasm } from "./relay-fixtures";

const REF = "0123456789abcdef0123456789abcdef";
const REF2 = "fedcba9876543210fedcba9876543210";

afterEach(() => {
  vi.unstubAllGlobals();
});

// ---- relay: the invoice calls through the real Caracal policy -------------------------------------------------------
const call = (c: string, fn: string, args: xdr.ScVal[]) => new xdr.InvokeContractArgs({ contractAddress: Address.fromString(c).toScAddress(), functionName: fn, args });
const invoke = (c: string, fn: string, args: xdr.ScVal[]) => xdr.HostFunction.hostFunctionTypeInvokeContract(call(c, fn, args)).toXDR("base64");
const contractFn = (c: string, fn: string, args: xdr.ScVal[]) => xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(call(c, fn, args));
function entry(signer: string, fn: xdr.SorobanAuthorizedFunction, subs: xdr.SorobanAuthorizedInvocation[] = []) {
  return new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
      new xdr.SorobanAddressCredentials({ address: Address.fromString(signer).toScAddress(), nonce: xdr.Int64.fromString("11"), signatureExpirationLedger: 1000, signature: xdr.ScVal.scvVoid() }),
    ),
    rootInvocation: new xdr.SorobanAuthorizedInvocation({ function: fn, subInvocations: subs }),
  }).toXDR("base64");
}
const sub = (c: string, fn: string, args: xdr.ScVal[]) => new xdr.SorobanAuthorizedInvocation({ function: contractFn(c, fn, args), subInvocations: [] });
const check = (body: unknown) => checkPayload(body, CARACAL_POLICY, lookupWasm, lookupInstance);
const i128 = (n: number) => nativeToScVal(BigInt(n), { type: "i128" });
const refArg = xdr.ScVal.scvBytes(Buffer.from(REF, "hex"));

describe("relay: a payment is forwarded only from a Caracal passkey wallet, through the wallet's own entry point", () => {
  const withSub = (s: xdr.SorobanAuthorizedInvocation[]) => ({ func: invoke(SPLIT_ID, "deposit", depositArgs()), auth: [entry(WALLET, contractFn(SPLIT_ID, "deposit", depositArgs()), s)] });
  it("control: the wallet's own deposit with its USDC transfer beneath it is accepted", async () => {
    expect((await check(withSub([sub(TOKENS.usdc, "transfer", [addr(WALLET), addr(SPLIT_ID), i128(500000)])]))).ok).toBe(true);
  });
  it("a USDC transfer under the deposit's authorisation that pays from a classic account is refused", async () => {
    expect((await check(withSub([sub(TOKENS.usdc, "transfer", [addr(CLI_OWNER), addr(SPLIT_ID), i128(500000)])]))).ok).toBe(false);
  });
  it("a USDC approve (a way to let someone else spend later) under the deposit is refused", async () => {
    expect((await check(withSub([sub(TOKENS.usdc, "approve", [addr(WALLET), addr(CLI_OWNER), i128(500000), xdr.ScVal.scvU32(9_999_999)])]))).ok).toBe(false);
  });
  it("execute that forwards a deposit paid from a classic account is refused, and a nested execute is refused", async () => {
    const execArgs = (inner: xdr.ScVal[]) => [addr(SPLIT_ID), xdr.ScVal.scvSymbol("deposit"), xdr.ScVal.scvVec(inner)];
    const viaWallet = (inner: xdr.ScVal[]) => ({ func: invoke(WALLET, "execute", execArgs(inner)), auth: [entry(WALLET, contractFn(WALLET, "execute", execArgs(inner)))] });
    expect((await check(viaWallet(depositArgs()))).ok).toBe(true);
    expect((await check(viaWallet(depositArgs(CLI_OWNER)))).ok).toBe(false);
    const nested = [addr(WALLET), xdr.ScVal.scvSymbol("execute"), xdr.ScVal.scvVec(execArgs(depositArgs()))];
    expect((await check({ func: invoke(WALLET, "execute", nested), auth: [entry(WALLET, contractFn(WALLET, "execute", nested))] })).ok).toBe(false);
  });
  it("functions that are not in the split contract's allowlist are refused", async () => {
    for (const fn of ["deposit_for", "mint", "set_owner", "upgrade"]) {
      const a = [addr(WALLET), i128(1), refArg];
      expect((await check({ func: invoke(SPLIT_ID, fn, a), auth: [entry(WALLET, contractFn(SPLIT_ID, fn, a))] })).ok).toBe(false);
    }
  });
});

// ---- the shared confirmation map under a browser's lock timing ------------------------------------------------------
/** A browser's Web Locks: granted from a later task; `ifAvailable` answers null while another holder has the name. */
function laterLocks(): Locks {
  const held = new Set<string>();
  return {
    request: <T>(name: string, _o: { ifAvailable: true }, cb: (lock: unknown) => Promise<T>) =>
      new Promise<T>((resolve, reject) => {
        setTimeout(() => {
          if (held.has(name)) return void cb(null).then(resolve, reject);
          held.add(name);
          void cb({ name, mode: "exclusive" })
            .then(resolve, reject)
            .finally(() => held.delete(name));
        }, 0);
      }),
  };
}
function browser(kept: Map<string, string>) {
  const ls = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) };
  vi.stubGlobal("window", { localStorage: ls });
  vi.stubGlobal("navigator", { locks: laterLocks() });
}

describe("the confirmation map (caracal.invoiceConfirmed) with many changes at once, locks granted in later tasks", () => {
  it("control: one cancellation confirmed on its own is stored and read back", async () => {
    const kept = new Map<string, string>();
    browser(kept);
    expect(await updateConfirmed(REF, "cancelled")).toBe(true);
    expect(JSON.parse(kept.get(CONFIRMED_KEY) ?? "{}")).toEqual({ [REF]: "cancelled" });
  });
  it("sixty drops racing one new confirmation: it is never reported kept unless storage has it, and no drop erases it", async () => {
    const kept = new Map<string, string>();
    browser(kept);
    const stale: Record<string, string> = {};
    for (let i = 0; i < 60; i++) stale[`ab${String(i).padStart(2, "0")}`.repeat(8)] = "opened";
    kept.set(CONFIRMED_KEY, JSON.stringify(stale));
    const drops = Object.keys(stale).map((r) => updateConfirmed(r, null, "opened"));
    const added = updateConfirmed(REF2, "cancelled");
    const results = await Promise.all([added, ...drops]);
    const stored = JSON.parse(kept.get(CONFIRMED_KEY) ?? "{}") as Record<string, string>;
    // Reported kept means read back from storage; reported not kept means this tab still remembers it.
    if (results[0]) expect(stored[REF2]).toBe("cancelled");
    expect(confirmedOf(REF2)).toBe("cancelled");
  });
  it("a drop for an opening never removes a cancellation written under the same ref since", async () => {
    const kept = new Map<string, string>([[CONFIRMED_KEY, JSON.stringify({ [REF]: "cancelled" })]]);
    browser(kept);
    await updateConfirmed(REF, null, "opened");
    expect(JSON.parse(kept.get(CONFIRMED_KEY) ?? "{}")).toEqual({ [REF]: "cancelled" });
    expect(confirmedOf(REF)).toBe("cancelled");
  });
  it("odd stored values (null, an array, a number, junk JSON) read as no record and never throw", async () => {
    // A ref of its own for each value: this tab's own copy of the map (module state) outlives a test.
    let n = 0;
    for (const raw of ["null", "[]", "5", "{", '{"x":1}', '"cancelled"']) {
      const ref = `c${n++}`.repeat(16);
      const kept = new Map<string, string>([[CONFIRMED_KEY, raw]]);
      browser(kept);
      expect(confirmedOf(ref)).toBe(null);
      expect(await updateConfirmed(ref, "opened")).toBe(true);
      expect(confirmedOf(ref)).toBe("opened");
    }
  });
});

// ---- attempt records ------------------------------------------------------------------------------------------------
describe("attempt records: a check never lets go of a newer attempt that took the same last ledger", () => {
  it("a record begun again at the same ledger has its own id: a check that settled the first one removes nothing", async () => {
    const kept = new Map<string, string>();
    browser(kept);
    const slot = paySlot("CAQ6XR26TUJLHT7W2IRCYN3YRDI52FHV6D7FHJ47SH7FMWM5DKKEXV6M", REF);
    const first = await beginAttempt(slot, 1060, laterLocks());
    if (!first.ok) throw new Error("first begin refused");
    expect(await endAttempt(slot, first.attempt.id, laterLocks(), 1060)).toBe(true);
    const second = await beginAttempt(slot, 1060, laterLocks());
    if (!second.ok) throw new Error("second begin refused");
    // The check that held the first attempt's id and ledger runs again late.
    expect(await endAttempt(slot, first.attempt.id, laterLocks(), 1060)).toBe(true);
    expect(attemptIn(slot)).toEqual(second.attempt);
  });
  it("a cancellation record whose ids map holds a number, an array or junk is held under a legacy id, never thrown on", async () => {
    for (const ids of ["null", "[]", '{"' + REF + '":5}', "{", '"x"']) {
      const kept = new Map<string, string>([
        ["caracal.invoiceCancelPending", JSON.stringify({ [REF]: 1060 })],
        ["caracal.invoiceCancelPending.ids", ids],
      ]);
      browser(kept);
      expect(attemptIn(cancelSlot(REF))).toEqual({ id: "legacy-1060", by: 1060 });
      const r = await beginAttempt(cancelSlot(REF), 1100, laterLocks());
      expect(r.ok).toBe(false);
    }
  });
});
