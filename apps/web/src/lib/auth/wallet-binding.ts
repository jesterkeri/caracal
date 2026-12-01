// A browser can be shared. The passkey wallet session the kit saves belongs to
// whoever created or connected it, so Caracal records which signed-in account
// that was and never restores the wallet for a different account. Signing out
// disconnects the wallet too.

import { authErrorLabel } from "./signin-errors";

export const WALLET_OWNER_KEY = "caracal.walletOwner";

/** The parts of window.localStorage used here, so tests can pass a fake. */
export type KeyValue = Pick<Storage, "getItem" | "setItem" | "removeItem">;
/**
 * This browser's localStorage, read only when used. Reading window.localStorage
 * itself throws when the browser blocks site storage; passing it directly
 * would throw before sign-out could catch it and end the session.
 */
export const browserStore: KeyValue = {
  getItem: (k) => window.localStorage.getItem(k),
  setItem: (k, v) => window.localStorage.setItem(k, v),
  removeItem: (k) => window.localStorage.removeItem(k),
};

/** The part of the passkey kit used here. */
export type Disconnectable = { disconnect(): Promise<void> };

/**
 * Wallets each account connected on this browser, kept after sign-out
 * ({ accountId: walletAddress }, JSON). Sign-out ends the binding, so the
 * wallet is not restored; this only lets the page tell the same account, when
 * it signs in again, that it already has a wallet, so it connects that one
 * instead of unknowingly making a second. Neither value is secret: an account
 * id is a random id, and a wallet address is public on chain.
 */
export const KNOWN_WALLETS_KEY = "caracal.knownWallets";

function knownWallets(store: KeyValue): Record<string, string> {
  const raw = store.getItem(KNOWN_WALLETS_KEY);
  if (!raw) return {};
  try {
    const v: unknown = JSON.parse(raw);
    return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, string>) : {};
  } catch {
    return {};
  }
}

/**
 * What this browser records of the account's wallet: the one it last connected
 * here, none (the record was read and names none for this account), or
 * unreadable (storage blocked, or a record that cannot be parsed), which proves
 * nothing either way.
 */
export type KnownWallet = { kind: "known"; wallet: string } | { kind: "none" } | { kind: "unreadable" };

export function knownWalletFor(store: KeyValue, userId: string): KnownWallet {
  let raw: string | null;
  try {
    raw = store.getItem(KNOWN_WALLETS_KEY);
  } catch {
    return { kind: "unreadable" };
  }
  if (!raw) return { kind: "none" };
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return { kind: "unreadable" };
  }
  if (typeof v !== "object" || v === null || Array.isArray(v)) return { kind: "unreadable" };
  const w = (v as Record<string, unknown>)[userId];
  if (w === undefined) return { kind: "none" };
  return typeof w === "string" && /^C[A-Z2-7]{55}$/.test(w) ? { kind: "known", wallet: w } : { kind: "unreadable" };
}

/** The wallet this account last connected on this browser, or null (none recorded, or the record unreadable: see knownWalletFor). */
export function rememberedWallet(store: KeyValue, userId: string): string | null {
  const k = knownWalletFor(store, userId);
  return k.kind === "known" ? k.wallet : null;
}

/** Remembers this account's wallet on this browser (best effort). */
export function rememberWallet(store: KeyValue, userId: string, contractId: string): void {
  try {
    store.setItem(KNOWN_WALLETS_KEY, JSON.stringify({ ...knownWallets(store), [userId]: contractId }));
  } catch (e) {
    console.error("could not remember the wallet:", errorText(e));
  }
}

/** Record that the connected wallet belongs to this signed-in account. */
export function bindWallet(store: KeyValue, userId: string): void {
  store.setItem(WALLET_OWNER_KEY, userId);
}

/**
 * Before restoring a saved wallet session: true only if it was bound to this
 * same account. Otherwise the saved session is disconnected and forgotten.
 */
export async function mayRestoreWallet(store: KeyValue, kit: Disconnectable | Promise<Disconnectable>, userId: string): Promise<boolean> {
  let owner: string | null = null;
  try {
    owner = store.getItem(WALLET_OWNER_KEY);
  } catch (e) {
    // Unreadable counts as not bound: never restore what cannot be checked.
    console.error("could not read the wallet's owner:", errorText(e));
  }
  if (owner === userId) return true;
  try {
    store.removeItem(WALLET_OWNER_KEY);
  } catch (e) {
    // The saved session is still disconnected below, and it is not restored.
    console.error("could not forget the wallet's owner:", errorText(e));
  }
  await disconnectQuietly(kit);
  return false;
}

/** What ending a session reports. supabase-js resolves { error } instead of throwing. */
export type Ended = { error: unknown } | void;

/** The part of the Supabase auth client used to end a session. */
export type SessionAuth = {
  signOut(options?: { scope?: "global" | "local" | "others" }): Promise<{ error: unknown }>;
  getSession(): Promise<{ data: { session: unknown }; error?: unknown }>;
};

/**
 * End the Supabase session in this browser. Tries to revoke it everywhere
 * first; if that fails (offline, server error), supabase-js keeps the session,
 * so this falls back to signing out this browser only, which removes the
 * session from storage before any network call. Reports an error if the
 * session is still there afterwards, or if that cannot be told: the lookup
 * failed, did not answer in time, or answered with an error (supabase-js can
 * answer { session: null, error } after a failed refresh while the session
 * stays stored; readSignInState counts that as unverified too) (Codex sign-in R5).
 */
export async function endSupabaseSession(auth: SessionAuth): Promise<Ended> {
  // A revoke that never answers counts as failed, so the fallback still runs.
  const global = await settleWithin(auth.signOut(), SESSION_STEP_TIMEOUT_MS, "revoking the session");
  if (global.error == null) return;
  console.error("could not revoke the session everywhere:", authErrorLabel(global.error));
  // Each step is bounded, so the caller always hears back instead of waiting forever.
  const local = await settleWithin(auth.signOut({ scope: "local" }), SESSION_STEP_TIMEOUT_MS, "signing out this browser");
  if (local.error != null) console.error("could not sign out this browser:", authErrorLabel(local.error));
  const stored = await settleWithin(
    auth.getSession().then(({ data, error }) => ({ error: error != null ? error : data.session ? new Error("the session is still stored in this browser") : null })),
    SESSION_STEP_TIMEOUT_MS,
    "checking the session",
  );
  if (stored.error != null) return { error: stored.error };
}

/** Longest wait for each step of ending a session. */
export const SESSION_STEP_TIMEOUT_MS = 10_000;

/** Resolves with the step's { error }, or an error if it threw or did not settle in time. */
async function settleWithin(p: Promise<{ error: unknown }>, ms: number, what: string): Promise<{ error: unknown }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<{ error: unknown }>((resolve) => {
    timer = setTimeout(() => resolve({ error: new Error(`${what} did not finish within ${ms} ms`) }), ms);
  });
  try {
    // A step that rejects has failed, whatever it rejected with: a falsy reason (undefined, null, false, 0, "") is never
    // read as success (Codex sign-in R4).
    return await Promise.race([p.catch((e: unknown) => ({ error: e || new Error(`${what} failed`) })), late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Sign out of the app: forget the wallet's owner, disconnect the wallet, and
 * end the session. The session is always ended, even if the wallet cannot be
 * disconnected (the kit failed to load, or its storage is blocked); the next
 * account still never gets this wallet, because the owner binding is gone.
 * Rejects if the session could not be ended, so the page never claims a
 * sign-out that did not happen.
 */
export async function signOutEverywhere(
  store: KeyValue,
  kit: Disconnectable | Promise<Disconnectable>,
  endSession: () => Promise<Ended>,
): Promise<void> {
  // If storage refuses, the binding stays; the next account still never
  // gets this wallet, because mayRestoreWallet compares it to their id.
  try {
    store.removeItem(WALLET_OWNER_KEY);
  } catch (e) {
    console.error("could not forget the wallet's owner:", errorText(e));
  }
  // The session ends at once, alongside the (time-bounded) wallet disconnect,
  // so a wallet kit that is slow or stuck never delays or blocks it.
  const [, session] = await Promise.allSettled([disconnectQuietly(kit), endSession()]);
  // The cause is logged by name, code and status only, and the error carries fixed words (Codex sign-in R3): what
  // Supabase answered is never logged or shown.
  // A rejection is a failure whatever its reason, falsy ones included (Codex sign-in R4); so is any error reported.
  const failed = session.status === "rejected" ? { cause: session.reason } : session.value?.error != null ? { cause: session.value.error } : null;
  if (failed) {
    console.error("sign-out did not finish:", authErrorLabel(failed.cause));
    throw new Error(SIGN_OUT_FAILED);
  }
}

/** Shown when signing out failed and the person is still signed in. */
export const SIGN_OUT_FAILED = "Sign-out did not finish, so you are still signed in. Check your connection and try again.";

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** Longest wait for the wallet kit to load and disconnect before the session is ended anyway. */
export const DISCONNECT_TIMEOUT_MS = 5_000;

export async function disconnectQuietly(kit: Disconnectable | Promise<Disconnectable>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stalled = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`the wallet kit did not finish within ${DISCONNECT_TIMEOUT_MS} ms`)), DISCONNECT_TIMEOUT_MS);
  });
  try {
    await Promise.race([Promise.resolve(kit).then((k) => k.disconnect()), stalled]);
  } catch (e) {
    console.error("could not disconnect the wallet:", errorText(e));
  } finally {
    clearTimeout(timer);
  }
}
