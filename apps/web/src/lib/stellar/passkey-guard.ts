// A browser extension that replaces the browser's passkey function (navigator.credentials.get or .create) can answer
// Caracal's passkey request itself and fail it before any prompt appears. Seen 1 Dec 2026 in Joshua's Edge profile
// with crypto-wallet extensions installed: a plain Error "Something went wrong." and no prompt; a private window,
// where extensions are off, worked. The browser itself only ever refuses with a DOMException (which @simplewebauthn
// may wrap with the DOMException as its cause), so anything else is put down to what answered in its place, and the
// person is told what to do instead of being shown that answer alone.

export class PasskeyBlockedError extends Error {
  constructor(said: string, options?: { cause?: unknown }) {
    super(passkeyBlockedText(said), options);
    this.name = "PasskeyBlockedError";
  }
}

/** What the person is told (Joshua, 1 Dec: short). What the extension said goes to the console, not the screen. */
export const PASSKEY_BLOCKED =
  "A browser extension blocked your passkey, so nothing was sent. Try again in a private window, or turn off wallet and password extensions for this site.";

export function passkeyBlockedText(said: string): string {
  if (typeof console !== "undefined") console.error("passkey request answered by something other than the browser:", said);
  return PASSKEY_BLOCKED;
}

/** A DOMException from any realm: the retry may use a hidden frame's passkey functions, whose errors are not this page's DOMException (adversary k2). */
const isDomException = (e: unknown) =>
  typeof e === "object" && e !== null && ((typeof DOMException !== "undefined" && e instanceof DOMException) || Object.prototype.toString.call(e) === "[object DOMException]");
const nameOf = (e: unknown) => (typeof e === "object" && e !== null ? (e as { name?: unknown }).name : undefined);
const messageOfErr = (e: unknown) => (typeof e === "object" && e !== null ? (e as { message?: unknown }).message : undefined);

/**
 * @simplewebauthn's own failures when the passkey call resolved with no credential: a password manager (or the browser)
 * answered "none", which is an answer, not a failure to retry past (adversary k2).
 */
const NO_CREDENTIAL = new Set(["Authentication was not completed", "Registration was not completed"]);

/** Whether a failure of the passkey call came from something other than the browser's own WebAuthn. */
export function notFromBrowser(e: unknown): boolean {
  if (isDomException(e)) return false;
  // @simplewebauthn's WebAuthnError keeps the browser's DOMException as its cause.
  if (typeof e === "object" && e !== null && isDomException((e as { cause?: unknown }).cause)) return false;
  // The browser's own argument checks, and @simplewebauthn's "this browser has no WebAuthn": not an extension.
  if (e instanceof TypeError || nameOf(e) === "TypeError") return false;
  // @simplewebauthn cancels a prompt still open when a new passkey request starts, with its own AbortError
  // (code ERROR_CEREMONY_ABORTED, the cause a plain Error): the prompt was closed, not answered by an extension (adversary k1).
  if (nameOf(e) === "AbortError" || (typeof e === "object" && e !== null && (e as { code?: unknown }).code === "ERROR_CEREMONY_ABORTED")) return false;
  const m = messageOfErr(e);
  if (m === "WebAuthn is not supported in this browser") return false;
  if (typeof m === "string" && NO_CREDENTIAL.has(m)) return false;
  return true;
}

/** The message of a passkey request an extension answered, when this failure or one it was made from is one; else null. */
export function passkeyBlockedMessage(e: unknown): string | null {
  for (let x = e, i = 0; typeof x === "object" && x !== null && i < 5; x = (x as { cause?: unknown }).cause, i++) {
    if (x instanceof PasskeyBlockedError || (x as { name?: unknown }).name === "PasskeyBlockedError") return String((x as { message?: unknown }).message);
  }
  return null;
}

type WebAuthnFns = { startRegistration: (o: never) => Promise<unknown>; startAuthentication: (o: never) => Promise<unknown> };

const isNative = (f: unknown): f is (...a: unknown[]) => Promise<unknown> =>
  typeof f === "function" && /\{\s*\[native code\]\s*\}\s*$/.test(Function.prototype.toString.call(f));

/**
 * For one retry, makes navigator.credentials the browser's own: the real container (from Navigator.prototype's getter,
 * past any proxy) with get and create from CredentialsContainer.prototype, or, when an extension patched those, from a
 * fresh same-origin frame's. Returns the undo, or null when no untouched function can be found (then nothing changed).
 * Bitwarden, for one, sets navigator.credentials.get and .create on the instance and throws "Something went wrong."
 * when it has no answer; the prototype stays the browser's (debug agent, 1 Dec, proven in Chromium with a virtual
 * authenticator: the retry gets a real assertion and a real new passkey).
 */
/** The one install in force, shared by requests that overlap (a double press), and put back when the last ends (adversary k2). */
let shared: { users: number; undo: () => void } | null = null;

function installBrowserCredentials(): (() => void) | null {
  if (!shared) {
    const undo = installOnce();
    if (!undo) return null;
    shared = { users: 0, undo };
  }
  const mine = shared;
  mine.users++;
  let done = false;
  return () => {
    if (done) return;
    done = true;
    if (--mine.users > 0) return;
    if (shared === mine) shared = null;
    mine.undo();
  };
}

function installOnce(): (() => void) | null {
  if (typeof window === "undefined" || typeof navigator === "undefined" || typeof CredentialsContainer === "undefined") return null;
  let frame: HTMLIFrameElement | null = null;
  try {
    let real = Object.getOwnPropertyDescriptor(Navigator.prototype, "credentials")?.get?.call(navigator) as CredentialsContainer | undefined;
    let get: unknown = CredentialsContainer.prototype.get;
    let create: unknown = CredentialsContainer.prototype.create;
    if (!real || !isNative(get) || !isNative(create)) {
      frame = document.createElement("iframe");
      frame.style.display = "none";
      frame.setAttribute("aria-hidden", "true");
      frame.tabIndex = -1;
      document.body.appendChild(frame);
      const w = frame.contentWindow as (Window & typeof globalThis) | null;
      get = w?.CredentialsContainer?.prototype.get;
      create = w?.CredentialsContainer?.prototype.create;
      real = w ? (Object.getOwnPropertyDescriptor(w.Navigator.prototype, "credentials")?.get?.call(w.navigator) as CredentialsContainer | undefined) : undefined;
      if (!real || !isNative(get) || !isNative(create)) {
        frame.remove();
        return null;
      }
    }
    const container = real;
    const g = get as (o?: CredentialRequestOptions) => Promise<Credential | null>;
    const c = create as (o?: CredentialCreationOptions) => Promise<Credential | null>;
    const shim = { get: (o?: CredentialRequestOptions) => g.call(container, o), create: (o?: CredentialCreationOptions) => c.call(container, o) };
    const before = Object.getOwnPropertyDescriptor(navigator, "credentials");
    Object.defineProperty(navigator, "credentials", { configurable: true, get: () => shim });
    const used = frame;
    return () => {
      try {
        if (before) Object.defineProperty(navigator, "credentials", before);
        else delete (navigator as unknown as { credentials?: unknown }).credentials;
      } finally {
        used?.remove();
      }
    };
  } catch {
    frame?.remove();
    return null;
  }
}

/**
 * The kit's two passkey calls. A failure that did not come from the browser (an extension answered instead) is tried
 * once more with the browser's own passkey functions, so the prompt appears; a password manager that answers, or the
 * browser's own refusal, is never bypassed. If that is not possible or also fails that way, PasskeyBlockedError.
 */
export function guardWebAuthn<T extends WebAuthnFns>(fns: T): T {
  const guard =
    <A extends unknown[], R>(f: (...a: A) => Promise<R>) =>
    async (...a: A): Promise<R> => {
      try {
        return await f(...a);
      } catch (e) {
        if (!notFromBrowser(e)) throw e;
        const said = e instanceof Error ? e.message : String(e);
        // Only an extension's plain Error is retried (Bitwarden's "Something went wrong."); one that names itself
        // otherwise keeps the message, as before.
        const restore = e instanceof Error && e.name === "Error" ? installBrowserCredentials() : null;
        if (!restore) throw new PasskeyBlockedError(said, { cause: e });
        try {
          return await f(...a);
        } catch (again) {
          if (notFromBrowser(again)) throw new PasskeyBlockedError(again instanceof Error ? again.message : String(again), { cause: again });
          throw again;
        } finally {
          restore();
        }
      }
    };
  return { ...fns, startRegistration: guard(fns.startRegistration), startAuthentication: guard(fns.startAuthentication) };
}
