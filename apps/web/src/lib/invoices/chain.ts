// Reads and writes on a Caracal split contract: the invoice calls only.
// Reads are simulations (no signature, no fee). Writes are built as a stellar-sdk
// AssembledTransaction and go through smart-account-kit 0.10.0's signAndSubmit,
// which asks for the passkey and posts { func, auth } to /api/relay.

import { Buffer } from "buffer";
import { Account, Address, TransactionBuilder, BASE_FEE, Contract, contract, nativeToScVal, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import type { SmartAccountKit } from "smart-account-kit";
import { NETWORK, TOKENS } from "../stellar/config";
import { splitAddressFor } from "../stellar/split-address";
import { splitErrorText } from "./errors";
import { refBytes } from "./ref";

export type InvoiceStatus = "open" | "paid" | "cancelled";
export type InvoiceOnChain = { amount: bigint; status: InvoiceStatus };
export type SplitConfig = { owner: string; token: string };

/** Anything an RPC read needs: the part of rpc.Server used here. */
export type Reader = Pick<rpc.Server, "simulateTransaction">;

/** The network answered, and said the call fails (for a read: no such contract, say). Not the same as not answering. */
export class ReadRefused extends Error {}

// A read-only simulation needs a source account only in name; this is the one smart-account-kit uses.
const READ_SOURCE = new Account("GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF", "0");

/** Longest wait for one network read. The SDK has no timeout of its own, and a browser fetch can wait for ever. */
export const READ_TIMEOUT_MS = 20_000;

/** The longest wait for a write's send (passkey, the kit's re-simulation, the relay and its confirmation). */
export const SEND_TIMEOUT_MS = 5 * 60_000;

/** `p`, or a rejection once READ_TIMEOUT_MS has passed: a node that never answers ends in an error, not an endless wait. */
export function bounded<T>(p: Promise<T>, what: string, ms: number = READ_TIMEOUT_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} did not answer within ${ms / 1000} s`)), ms);
  });
  return Promise.race([p, late]).finally(() => clearTimeout(timer));
}

async function simulateRead(server: Reader, contractId: string, method: string, args: xdr.ScVal[]): Promise<xdr.ScVal | undefined> {
  return (await simulateReadAt(server, contractId, method, args)).retval;
}

/** A read, with the ledger the network made it at (undefined when its answer does not say). */
async function simulateReadAt(server: Reader, contractId: string, method: string, args: xdr.ScVal[]): Promise<{ retval: xdr.ScVal | undefined; ledger: number | undefined }> {
  const tx = new TransactionBuilder(READ_SOURCE, { fee: BASE_FEE, networkPassphrase: NETWORK.passphrase })
    .addOperation(new Contract(contractId).call(method, ...args))
    .setTimeout(30)
    .build();
  const sim = await bounded(server.simulateTransaction(tx), "The Stellar network");
  if (rpc.Api.isSimulationError(sim)) throw new ReadRefused(sim.error);
  const ledger = (sim as { latestLedger?: unknown }).latestLedger;
  return { retval: sim.result?.retval, ledger: typeof ledger === "number" && Number.isSafeInteger(ledger) && ledger > 0 ? ledger : undefined };
}

const STATUS: Record<number, InvoiceStatus> = { 0: "open", 1: "paid", 2: "cancelled" };

/**
 * invoice(ref) on the split contract. Null when the chain has no such invoice;
 * throws when the network cannot be asked or says something unexpected (an
 * unknown answer is never turned into "no invoice").
 */
export async function readInvoice(server: Reader, split: string, ref: string): Promise<InvoiceOnChain | null> {
  return (await readInvoiceAt(server, split, ref)).invoice;
}

/** readInvoice, with the ledger the network read it at (undefined when its answer does not say). */
export async function readInvoiceAt(server: Reader, split: string, ref: string): Promise<{ invoice: InvoiceOnChain | null; ledger: number | undefined }> {
  const bytes = refBytes(ref);
  if (!bytes) throw new Error("The invoice id is not valid");
  const { retval: ret, ledger } = await simulateReadAt(server, split, "invoice", [xdr.ScVal.scvBytes(bytes)]);
  return { invoice: invoiceFrom(ret), ledger };
}

function invoiceFrom(ret: xdr.ScVal | undefined): InvoiceOnChain | null {
  if (!ret) throw new Error("The network did not return an answer for this invoice");
  if (ret.switch().name === "scvVoid") return null;
  const v = scValToNative(ret) as unknown;
  if (!Array.isArray(v) || typeof v[0] !== "bigint" || typeof v[1] !== "number" || !(v[1] in STATUS)) {
    throw new Error("The contract returned an invoice in a form Caracal does not know");
  }
  return { amount: v[0], status: STATUS[v[1]] };
}

/**
 * config() on the split contract: its owner and token. Null when no contract
 * answers at that address (the network answered and refused the call); throws
 * when the network cannot be asked.
 */
export async function readConfig(server: Reader, split: string): Promise<SplitConfig | null> {
  let ret: xdr.ScVal | undefined;
  try {
    ret = await simulateRead(server, split, "config", []);
  } catch (e) {
    if (e instanceof ReadRefused) return null;
    throw e;
  }
  const v = ret ? (scValToNative(ret) as unknown) : null;
  if (!Array.isArray(v) || typeof v[0] !== "string" || typeof v[1] !== "string") return null;
  return { owner: v[0], token: v[1] };
}

/** A wallet's testnet USDC balance in stroops. Throws when the network cannot be asked. */
export async function readUsdcBalance(server: Reader, wallet: string): Promise<bigint> {
  const ret = await simulateRead(server, TOKENS.usdc, "balance", [new Address(wallet).toScVal()]);
  const v = ret ? (scValToNative(ret) as unknown) : null;
  if (typeof v !== "bigint") throw new Error("The network did not return a USDC balance");
  return v;
}

/**
 * Whether `split` is a Caracal split contract as far as a read can tell: it
 * holds testnet USDC, and its address is the one derived from its owner's
 * wallet. A link that points at anything else is refused before any payment.
 */
export function isCaracalSplit(split: string, cfg: SplitConfig): boolean {
  if (cfg.token !== TOKENS.usdc) return false;
  try {
    return splitAddressFor(cfg.owner) === split;
  } catch {
    return false;
  }
}

/** Newest first would need paging backwards; the node keeps about a week, so one forward pass is enough. */
const EVENT_WINDOW_LEDGERS = 120_000;
/** Bounds on the work one lookup may do: pages asked for, and time in all. */
const MAX_EVENT_PAGES = 30;
const EVENT_LOOKUP_MS = 60_000;

/** The part of rpc.Server used to find a payment. */
export type EventReader = Pick<rpc.Server, "getEvents" | "getLatestLedger">;

/**
 * The ledger an event cursor points at, when it is a paging token ("<toid>-<n>" or "<toid>", the ledger in the
 * toid's top 32 bits); null for any other form.
 */
export function cursorLedger(cursor: unknown): number | null {
  if (typeof cursor !== "string") return null;
  const m = /^(\d{1,20})(?:-\d{1,10})?$/.exec(cursor);
  if (!m) return null;
  const ledger = Number(BigInt(m[1]) >> BigInt(32));
  return Number.isSafeInteger(ledger) && ledger > 0 ? ledger : null;
}

/**
 * The transaction that paid `ref`, found in the contract's `split` events on
 * the node's recent history (about a week). Null when it is not there (an older
 * payment, or none); never throws, since this only adds a receipt link.
 *
 * A short or empty page does not end the scan (Codex invoices R3 #3): an RPC may answer one while its cursor is
 * still below the newest ledger. The scan pages on until the cursor reaches the ledger read first (the payment, read
 * as paid before it, is at or below it) and that ledger is done (a page that reached it came back short, or the cursor
 * is past it), stops moving, or the page and time bounds are spent. Events are kept unless
 * marked as from a failed call: newer RPCs return only successful calls' events and no longer set
 * inSuccessfulContractCall.
 */
export async function findPaymentTx(server: EventReader, split: string, ref: string): Promise<string | null> {
  const wanted = refBytes(ref);
  if (!wanted) return null;
  // A monotonic clock: a device clock that steps forward cannot end the scan early (adversary i43).
  const until = performance.now() + EVENT_LOOKUP_MS;
  try {
    const tip = (await bounded(server.getLatestLedger(), "The Stellar network")).sequence;
    const filters = [{ type: "contract" as const, contractIds: [split] }];
    let page = await bounded(server.getEvents({ startLedger: Math.max(1, tip - EVENT_WINDOW_LEDGERS), filters, limit: 200 }), "The Stellar network");
    let asked: string | null = null;
    for (let i = 0; i < MAX_EVENT_PAGES; i++) {
      for (const ev of page.events) {
        const name = ev.topic[0]?.switch().name === "scvSymbol" ? ev.topic[0].sym().toString() : "";
        if (name !== "split" || (ev as { inSuccessfulContractCall?: boolean }).inSuccessfulContractCall === false) continue;
        const data = scValToNative(ev.value) as { invoice_ref?: Uint8Array } | null;
        if (data?.invoice_ref && Buffer.from(data.invoice_ref).equals(wanted)) return ev.txHash;
      }
      const cursor = typeof page.cursor === "string" && page.cursor !== "" ? page.cursor : null;
      const at = cursorLedger(cursor);
      // At the tip ledger, a full page may end inside it with the payment later in it (Codex invoices R5 #2): the scan
      // stops there only once the cursor is past it, or a page that reached it came back short.
      const tipDone = at !== null && (at > tip || (at === tip && page.events.length < 200));
      if (cursor === null || cursor === asked || tipDone || performance.now() > until) return null;
      asked = cursor;
      page = await bounded(server.getEvents({ cursor, filters, limit: 200 }), "The Stellar network");
    }
  } catch {
    // no receipt link, that is all
  }
  return null;
}

/** What happened to a write, in the words the page needs. */
export type WriteOutcome =
  // Landed and succeeded.
  | { kind: "done"; hash: string }
  // Nothing was sent: it failed before any transaction left (passkey refused, the call fails when tried, or the relay said so).
  | { kind: "not-sent"; message: string }
  // Reached the chain and failed there. Nothing moved. (The relay's own report of it carries no hash.)
  | { kind: "failed"; message: string; hash?: string }
  // The answer was lost or unclear. It may have landed.
  | { kind: "unknown"; message: string; hash?: string };

/**
 * Kit codes that prove nothing left: 5002 is what smart-account-kit 0.10.0's signAndSubmit returns for any
 * failure before it sends (a closed passkey prompt, a re-simulation that fails, an expired contract);
 * failures of the send itself reach here as 5003 or 5004, or as a throw.
 */
const NOT_SENT_CODES = new Set([2001, 4001, 4002, 4003, 4004, 5001, 5002, 10000]);

type Submitter = Pick<SmartAccountKit, "signAndSubmit" | "rpc">;

/**
 * How many ledgers after the one read before saving an invoice its opening may still land (about 5 minutes at
 * testnet's 5 to 6 s ledgers): the passkey prompt (the kit's WebAuthn timeout, 1 minute), the re-simulation and
 * the relay (which sends within 60 s) fit well inside. An opening sent later than that is refused by the network.
 */
export const OPENING_LEDGERS = 60;

/** The network's newest ledger, read with READ_TIMEOUT_MS. Throws when it cannot be read. */
export async function latestLedger(server: Pick<rpc.Server, "getLatestLedger">): Promise<number> {
  const r = await bounded(server.getLatestLedger(), "The Stellar network");
  const n = r?.sequence;
  if (typeof n !== "number" || !Number.isSafeInteger(n) || n <= 0) throw new Error("The Stellar network did not say which ledger it is at");
  return n;
}

/**
 * Sends one split call from the connected wallet. `args` are the contract's arguments. `expiration`, when given,
 * is the last ledger the passkey signature is valid at: the network refuses the call after it, however late the
 * kit gets to send it, so the call cannot land after that ledger.
 */
export async function sendCall(kit: Submitter, split: string, method: string, args: xdr.ScVal[], expiration?: number): Promise<WriteOutcome> {
  let tx: contract.AssembledTransaction<unknown>;
  try {
    // Building simulates on the network; nothing is signed or sent until it returns, so giving up on it sends nothing.
    tx = await bounded(
      contract.AssembledTransaction.build({
        contractId: split,
        method,
        args,
        networkPassphrase: NETWORK.passphrase,
        rpcUrl: NETWORK.rpcUrl,
        server: kit.rpc,
        parseResultXdr: (v: xdr.ScVal) => v,
      }),
      "The Stellar network",
    );
  } catch (e) {
    return { kind: "not-sent", message: (e instanceof Error && splitErrorText(e.message, split)) || `Caracal could not prepare the call. ${msg(e)}` };
  }
  if (tx.simulation && rpc.Api.isSimulationError(tx.simulation)) {
    const text = tx.simulation.error;
    return { kind: "not-sent", message: splitErrorText(text, split) ?? `The network refused the call when it was tried: ${text}` };
  }
  let result: Awaited<ReturnType<Submitter["signAndSubmit"]>>;
  try {
    // The kit re-simulates after the passkey and polls on an RPC client with no timeout of its own, so the whole
    // send has a limit too (as the split page's, decisions s4). Past it the write may still land: unknown, never "not sent".
    result = await bounded(expiration === undefined ? kit.signAndSubmit(tx) : kit.signAndSubmit(tx, { expiration }), "Sending it", SEND_TIMEOUT_MS);
  } catch (e) {
    return { kind: "unknown", message: msg(e) };
  }
  if (result.success) return { kind: "done", hash: result.hash };
  const text = result.error.message;
  const code = (result.error as { code?: number }).code;
  const hash = typeof result.hash === "string" && result.hash !== "" ? result.hash : undefined;
  const readable = splitErrorText(text, split) ?? (/Transaction failed on-chain/.test(text) ? "The network rejected the transaction." : text);
  if (text.includes("Nothing was sent") || (code !== undefined && NOT_SENT_CODES.has(code))) return { kind: "not-sent", message: readable };
  if (hash && /Transaction failed on-chain/.test(text)) return { kind: "failed", message: readable, hash };
  // The relay's report that the network ran the transaction and it failed (src/lib/relay/channels.ts, ONCHAIN_FAILED).
  if (/This transaction failed on the network \(ONCHAIN_FAILED\), so nothing changed\./.test(text)) return { kind: "failed", message: readable, hash };
  return { kind: "unknown", message: readable, hash };
}

function msg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

const bytesArg = (ref: string): xdr.ScVal => {
  const b = refBytes(ref);
  if (!b) throw new Error("The invoice id is not valid");
  return xdr.ScVal.scvBytes(b);
};
const i128 = (n: bigint): xdr.ScVal => nativeToScVal(n, { type: "i128" });

/** create_invoice(ref, amount): the owner opens an invoice for an exact amount; it cannot land after ledger `opensBy`. */
export const createInvoice = (kit: Submitter, split: string, ref: string, amount: bigint, opensBy?: number) =>
  sendCall(kit, split, "create_invoice", [bytesArg(ref), i128(amount)], opensBy);

/** cancel_invoice(ref): the owner cancels an open invoice; it cannot land after ledger `cancelBy` (Codex invoices R3 #2). */
export const cancelInvoice = (kit: Submitter, split: string, ref: string, cancelBy?: number) => sendCall(kit, split, "cancel_invoice", [bytesArg(ref)], cancelBy);

/**
 * How many ledgers after the one read before paying a payment may still land (about 5 minutes), as for an opening:
 * the passkey signature expires after it, so a payment whose answer was lost is settled one way or the other once the
 * network is read past it (Codex invoices R3 #1).
 */
export const PAY_LEDGERS = 60;

/** deposit(from, amount, ref): the payer's wallet pays the invoice's exact amount in USDC; it cannot land after ledger `payBy`. */
export const payInvoice = (kit: Submitter, split: string, from: string, amount: bigint, ref: string, payBy?: number) =>
  sendCall(kit, split, "deposit", [new Address(from).toScVal(), i128(amount), bytesArg(ref)], payBy);
