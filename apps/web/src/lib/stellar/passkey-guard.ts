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

const isDomException = (e: unknown) => typeof DOMException !== "undefined" && e instanceof DOMException;

/** Whether a failure of the passkey call came from something other than the browser's own WebAuthn. */
export function notFromBrowser(e: unknown): boolean {
  if (isDomException(e)) return false;
  // @simplewebauthn's WebAuthnError keeps the browser's DOMException as its cause.
  if (e instanceof Error && isDomException(e.cause)) return false;
  // The browser's own argument checks, and @simplewebauthn's "this browser has no WebAuthn": not an extension.
  if (e instanceof TypeError) return false;
  // @simplewebauthn cancels a prompt still open when a new passkey request starts, with its own AbortError
  // (code ERROR_CEREMONY_ABORTED, the cause a plain Error): the prompt was closed, not answered by an extension (adversary k1).
  if (e instanceof Error && (e.name === "AbortError" || (e as { code?: unknown }).code === "ERROR_CEREMONY_ABORTED")) return false;
  if (e instanceof Error && e.message === "WebAuthn is not supported in this browser") return false;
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

/** The kit's two passkey calls, each turning an answer that did not come from the browser into PasskeyBlockedError. */
export function guardWebAuthn<T extends WebAuthnFns>(fns: T): T {
  const guard =
    <A extends unknown[], R>(f: (...a: A) => Promise<R>) =>
    async (...a: A): Promise<R> => {
      try {
        return await f(...a);
      } catch (e) {
        if (notFromBrowser(e)) throw new PasskeyBlockedError(e instanceof Error ? e.message : String(e), { cause: e });
        throw e;
      }
    };
  return { ...fns, startRegistration: guard(fns.startRegistration), startAuthentication: guard(fns.startAuthentication) };
}
