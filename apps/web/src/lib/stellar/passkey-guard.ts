// A browser extension that replaces the browser's passkey function (navigator.credentials.get or .create) can answer
// Caracal's passkey request itself and fail it before any prompt appears. Seen 1 Dec 2026 in Joshua's Edge profile
// with crypto-wallet extensions installed: a plain Error "Something went wrong." and no prompt; a private window,
// where extensions are off, worked. The browser itself only ever refuses with a DOMException (which @simplewebauthn
// may wrap with the DOMException as its cause), so anything else is put down to what answered in its place, and the
// person is told what to do instead of being shown that answer alone.

/** Sent on window just before the one retry, so the page can say a second prompt may come (components/passkey-retry-note.tsx). */
export const PASSKEY_RETRY_EVENT = "caracal:passkey-retry";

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

const REFUSALS = new Set(["NotAllowedError", "InvalidStateError", "SecurityError", "NotSupportedError", "ConstraintError", "UnknownError", "TimeoutError", "AbortError"]);

/** Text of whatever an extension rejected with, never throwing (a null-prototype object, a toString that throws; adversary k11). */
function textOf(v: unknown): string {
  try {
    return String(v);
  } catch {
    return "The passkey request failed.";
  }
}

/** The one extension failure Caracal retries: Bitwarden's, seen with Caracal's passkeys in Edge (1 Dec). */
export const EXTENSION_FAILURE = "Something went wrong.";

const REFUSAL_WORDS = /not allowed|timed out|time ?out|cancel|denied|abort/i;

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
  // A refusal under a WebAuthn DOMException's own name (a manager's cancel may come as a plain Error so named) is a
  // refusal, not a block (adversary k3).
  if (typeof nameOf(e) === "string" && REFUSALS.has(nameOf(e) as string)) return false;
  const m = messageOfErr(e);
  if (m === "WebAuthn is not supported in this browser") return false;
  if (typeof m === "string" && NO_CREDENTIAL.has(m)) return false;
  // A refusal in a browser's or a manager's words, even as a plain Error (rebuilt across an extension's messenger): the
  // person cancelled or the request timed out, so it is never retried (adversary k9). Bitwarden's failure says none of this.
  if (typeof m === "string" && REFUSAL_WORDS.test(m)) return false;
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
type Fn = (o?: unknown) => Promise<Credential | null>;
type Native = { container: CredentialsContainer; get: Fn; create: Fn };

const isNative = (f: unknown): f is Fn => typeof f === "function" && /\{\s*\[native code\]\s*\}\s*$/.test(Function.prototype.toString.call(f));

/** One guarded request's use of navigator.credentials: whether it goes to the browser's own functions, and whether what it reached answered. */
type Call = { native: boolean; answered: boolean };

/**
 * The request being started right now. @simplewebauthn calls navigator.credentials.get or .create synchronously when it
 * starts (its only earlier wait is the autofill check, which Caracal does not use), so the router below knows which
 * request each call belongs to, even when requests overlap (adversary k3).
 */
let starting: Call | null = null;

/** Counts guarded requests as they start: a request a newer one has replaced is never retried, so its retry cannot close the newer one's prompt (adversary k4). */
let started = 0;

/**
 * While any guarded request is open, navigator.credentials is a router: each request's call goes to what the page had
 * (an extension's functions, if one replaced them) or, for a retry, to the browser's own, and the router notes whether
 * it was answered. Shared by overlapping requests and put back as it was when the last one ends (adversary k2).
 */
type Router = { users: number; native: Native | null | undefined; frame: HTMLIFrameElement | null; protoSuspect: boolean; undo: () => void; intact: () => boolean };
/**
 * The router holds of requests a newer one has replaced. Such a request has made its one call already and is never
 * retried, so it no longer needs the router; one whose extension never answers must not keep navigator.credentials
 * patched for good (adversary k13). Each is let go when the next request starts.
 */
const heldByEarlier = new Set<() => void>();
let router: Router | null = null;

function openRouter(): (() => void) | null {
  if (typeof window === "undefined" || typeof navigator === "undefined" || typeof CredentialsContainer === "undefined") return null;
  if (!router) {
    try {
      // navigator.credentials stays the page's own object (the real container, unless an extension swapped it), so a
      // manager that hands a request on to the browser with it still works; only its get and create are routed, and
      // what they were before is kept to call and to put back (adversary k5).
      const page = navigator.credentials as unknown as Record<"get" | "create", Fn> & CredentialsContainer;
      const orig = { get: page.get as Fn, create: page.create as Fn };
      const before = { get: Object.getOwnPropertyDescriptor(page, "get"), create: Object.getOwnPropertyDescriptor(page, "create") };
      const route =
        (method: "get" | "create") =>
        (o?: unknown): Promise<Credential | null> => {
          const call = starting;
          starting = null;
          const n = call?.native ? router?.native : null;
          // A manager may answer with the credential itself rather than a promise; the browser's functions always return one (adversary k4).
          // An extension that fails with no reason at all (null or undefined) is given a plain Error, as Bitwarden's is, so
          // @simplewebauthn does not crash reading its name and the person gets the retry or the agreed message (adversary k7).
          const reason = (err: unknown) => (err === null || err === undefined ? new Error("The passkey request was failed with no reason given.") : err);
          let p: Promise<Credential | null>;
          try {
            p = Promise.resolve(n ? n[method].call(n.container, o) : orig[method].call(page, o)).catch((err: unknown) => {
              throw reason(err);
            });
          } catch (err) {
            p = Promise.reject(reason(err));
          }
          if (call) p.then(() => void (call.answered = true), () => {});
          return p;
        };
      const routes = { get: route("get"), create: route("create") };
      const put = (k: "get" | "create", d: PropertyDescriptor | undefined, onlyIfOurs = false) => {
        // At the end, only our own routing is taken away: something that set its own get or create meanwhile keeps it.
        if (onlyIfOurs && Object.getOwnPropertyDescriptor(page, k)?.value !== routes[k]) return;
        if (d) Object.defineProperty(page, k, d);
        else delete (page as unknown as Record<string, unknown>)[k];
      };
      Object.defineProperty(page, "get", { configurable: true, writable: true, value: routes.get });
      try {
        Object.defineProperty(page, "create", { configurable: true, writable: true, value: routes.create });
      } catch (e) {
        put("get", before.get);
        throw e;
      }
      // An extension can hand the page a Proxy whose own get and create shadow what was set here: the routing would never
      // be called and a "retry" would go to the extension again under the note (adversary k12). Then there is no retry.
      if (page.get !== routes.get || page.create !== routes.create) {
        try {
          put("get", before.get, true);
          put("create", before.create, true);
        } catch {
          // Nothing more can be put back; the request goes on unrouted.
        }
        throw new Error("navigator.credentials does not keep its own get and create");
      }
      const r: Router = {
        users: 0,
        native: undefined,
        frame: null,
        // With no get or create of the page's own, a first request goes to CredentialsContainer.prototype's: if that
        // failed the way an extension does, the prototype's functions are not the browser's, whatever they look like
        // (a Proxy prints as native code), so the retry takes a fresh frame's (adversary k8).
        protoSuspect: !before.get && !before.create,
        // Still the page's get and create: an extension that sets its own again on each call would take a retry for itself.
        intact: () => {
          try {
            return page.get === routes.get && page.create === routes.create;
          } catch {
            return false;
          }
        },
        // Putting back can itself fail (a script made get or create unchangeable meanwhile). That must not replace the
        // request's own answer, a real passkey included, nor stop the other one being put back (adversary k12).
        undo: () => {
          for (const k of ["get", "create"] as const) {
            try {
              put(k, before[k], true);
            } catch {
              // Left as it is: routing with no request open hands every call straight on.
            }
          }
          try {
            r.frame?.remove();
          } catch {
            // The hidden frame stays; it holds nothing.
          }
        },
      };
      router = r;
    } catch {
      return null;
    }
  }
  const mine = router;
  mine.users++;
  let done = false;
  return () => {
    if (done) return;
    done = true;
    if (--mine.users > 0) return;
    if (router === mine) router = null;
    mine.undo();
  };
}

/**
 * The browser's own passkey functions, found once per router: the real container (from Navigator.prototype's getter,
 * past any proxy) with get and create from CredentialsContainer.prototype, or, when an extension patched those, from a
 * fresh same-origin frame's. Null when no untouched function can be found. Bitwarden, for one, sets
 * navigator.credentials.get and .create on the instance and throws "Something went wrong." when it has no answer; the
 * prototype stays the browser's (debug agent, 1 Dec, proven in Chromium with a virtual authenticator).
 */
function browserCredentials(): Native | null {
  const r = router;
  if (!r) return null;
  if (r.native !== undefined) return r.native;
  r.native = null;
  try {
    // The getter must be the browser's own too: an extension that replaced it hands back its own object, on which the
    // browser's get fails with "Illegal invocation" (adversary k6); then only a fresh frame's will do.
    const getter = Object.getOwnPropertyDescriptor(Navigator.prototype, "credentials")?.get;
    const got = isNative(getter) ? (getter.call(navigator) as unknown) : undefined;
    const real = got instanceof CredentialsContainer ? got : undefined;
    const get: unknown = CredentialsContainer.prototype.get;
    const create: unknown = CredentialsContainer.prototype.create;
    if (!r.protoSuspect && real && isNative(get) && isNative(create)) return (r.native = { container: real, get, create });
    const frame = document.createElement("iframe");
    frame.style.display = "none";
    frame.setAttribute("aria-hidden", "true");
    frame.tabIndex = -1;
    document.body.appendChild(frame);
    r.frame = frame;
    const w = frame.contentWindow as (Window & typeof globalThis) | null;
    const fget: unknown = w?.CredentialsContainer?.prototype.get;
    const fcreate: unknown = w?.CredentialsContainer?.prototype.create;
    const fgetter = w ? Object.getOwnPropertyDescriptor(w.Navigator.prototype, "credentials")?.get : undefined;
    const fgot = w && isNative(fgetter) ? (fgetter.call(w.navigator) as unknown) : undefined;
    const freal = w && fgot instanceof w.CredentialsContainer ? fgot : undefined;
    if (freal && isNative(fget) && isNative(fcreate)) return (r.native = { container: freal, get: fget, create: fcreate });
    frame.remove();
    r.frame = null;
    return null;
  } catch {
    r.frame?.remove();
    r.frame = null;
    return null;
  }
}

/** Starts one request as `call`: the passkey call it makes on the way in is routed and watched as that request's. */
function begin<A extends unknown[], R>(f: (...a: A) => Promise<R>, a: A, call: Call): Promise<R> {
  starting = call;
  try {
    return f(...a);
  } finally {
    starting = null;
  }
}

/**
 * The kit's two passkey calls. A failure that did not come from the browser (an extension failed the request) is tried
 * once more with the browser's own passkey functions, so the prompt appears; a password manager that answered (even if
 * its answer then failed), or the browser's own refusal, is never bypassed. If that is not possible or also fails that
 * way, PasskeyBlockedError.
 */
export function guardWebAuthn<T extends WebAuthnFns>(fns: T): T {
  const guard =
    <A extends unknown[], R>(f: (...a: A) => Promise<R>) =>
    async (...a: A): Promise<R> => {
      const close = openRouter();
      const mine = ++started;
      for (const earlier of heldByEarlier) earlier();
      heldByEarlier.clear();
      if (close) heldByEarlier.add(close);
      try {
        const first: Call = { native: false, answered: false };
        try {
          return await begin(f, a, first);
        } catch (e) {
          if (!notFromBrowser(e)) throw e;
          const said = typeof e === "object" && e !== null && typeof (e as Error).message === "string" ? (e as Error).message : textOf(e);
          // Only the identified extension failure is retried: Bitwarden's plain Error "Something went wrong.", for a
          // request it did not answer. Any other failure, in whatever words (a person's refusal reworded by a manager,
          // adversary k10), keeps its message and opens no second prompt.
          const retry = close !== null && mine === started && !first.answered && nameOf(e) === "Error" && said.trim() === EXTENSION_FAILURE && router?.intact() === true && browserCredentials() !== null;
          if (!retry) throw new PasskeyBlockedError(said, { cause: e });
          try {
            window.dispatchEvent(new Event(PASSKEY_RETRY_EVENT));
          } catch {
            // Only the note is lost.
          }
          try {
            return await begin(f, a, { native: true, answered: false });
          } catch (again) {
            if (notFromBrowser(again)) throw new PasskeyBlockedError(textOf(messageOfErr(again) ?? again), { cause: again });
            throw again;
          }
        }
      } finally {
        if (close) heldByEarlier.delete(close);
        close?.();
      }
    };
  return { ...fns, startRegistration: guard(fns.startRegistration), startAuthentication: guard(fns.startAuthentication) };
}
