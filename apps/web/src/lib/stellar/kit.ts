"use client";

import type { SmartAccountKit } from "smart-account-kit";
import { NETWORK, SMART_ACCOUNT } from "./config";
import { guardWebAuthn } from "./passkey-guard";

let kitPromise: Promise<SmartAccountKit> | null = null;
let unsavedKitPromise: Promise<SmartAccountKit> | null = null;

export const HTTPS_RPC_REQUIRED =
  "The wallet needs an https Stellar RPC. Set NEXT_PUBLIC_STELLAR_RPC_URL to an https address, or leave it unset for the testnet default.";

/** An https URL, the scheme in any case (as URL parsing and the kit accept it). */
function isHttps(url: string): boolean {
  try {
    return new URL(url.trim()).protocol === "https:";
  } catch {
    return false;
  }
}

type Storage = import("smart-account-kit").StorageAdapter;

/** The payer's kit reads this browser's saved wallets, which carry each wallet's creation record (the kit refuses a
 *  wallet without one when no indexer is set), but keeps its session in memory, so it never replaces the signed-in
 *  person's (1 Dec: with memory-only storage the pay page refused every Caracal wallet). */
function payerStorage(saved: Storage, memory: Storage): Storage {
  return {
    save: (c) => saved.save(c),
    get: (id) => saved.get(id),
    getByContract: (id) => saved.getByContract(id),
    getAll: () => saved.getAll(),
    delete: (id) => saved.delete(id),
    update: (id, u) => saved.update(id, u),
    clear: () => saved.clear(),
    saveSession: (x) => memory.saveSession(x),
    getSession: () => memory.getSession(),
    clearSession: () => memory.clearSession(),
  } as Storage;
}

/**
 * One passkey smart-account kit per browser tab, created on first use.
 *
 * `saveSession: false` gives a separate kit that keeps its session in memory
 * only. The kit saves a session for every wallet it connects, and the saved
 * one is the signed-in person's wallet that the wallet, split and invoices
 * pages restore; a payer connecting on a pay link must never replace it.
 */
export function getKit(options: { saveSession?: boolean } = {}): Promise<SmartAccountKit> {
  const save = options.saveSession !== false;
  if (save ? !kitPromise : !unsavedKitPromise) {
    // smart-account-kit 0.10.0 refuses an http RPC and offers no way to allow
    // one, so say which setting is wrong instead of passing on its error.
    if (!isHttps(NETWORK.rpcUrl)) {
      return Promise.reject(new Error(HTTPS_RPC_REQUIRED));
    }
    const made = import("smart-account-kit").then(
      (kit) =>
        new kit.SmartAccountKit({
          rpcUrl: NETWORK.rpcUrl,
          networkPassphrase: NETWORK.passphrase,
          accountWasmHash: SMART_ACCOUNT.accountWasmHash,
          webauthnVerifierAddress: SMART_ACCOUNT.webauthnVerifier,
          relayerUrl: `${window.location.origin}/api/relay`,
          storage: save ? new kit.IndexedDBStorage() : payerStorage(new kit.IndexedDBStorage(), new kit.MemoryStorage()),
          rpName: "Caracal",
        }),
    ).then((kit) => {
      // Every passkey request goes through the kit's webAuthn calls, read each time it asks: a failure that did not
      // come from the browser (an extension answered instead) becomes a message that says what to do (passkey-guard.ts).
      // A kit without that field (another version) is left as it is: its failures then show as they come.
      const k = kit as unknown as { webAuthn?: Parameters<typeof guardWebAuthn>[0] };
      const w = k.webAuthn;
      if (w && typeof w.startAuthentication === "function" && typeof w.startRegistration === "function") k.webAuthn = guardWebAuthn(w);
      return kit;
    });
    // A failed load (say, a network blip fetching the chunk) is not kept, so
    // the next call tries again instead of failing until the page reloads.
    made.catch(() => {
      if (save) kitPromise = null;
      else unsavedKitPromise = null;
    });
    if (save) kitPromise = made;
    else unsavedKitPromise = made;
  }
  return (save ? kitPromise : unsavedKitPromise)!;
}
