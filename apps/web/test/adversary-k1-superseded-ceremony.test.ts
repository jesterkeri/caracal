// A passkey request that @simplewebauthn itself cancels (a second request starts while the first prompt is open, or
// cancelCeremony) is the library's own AbortError, not an extension. Real: @simplewebauthn/browser's startAuthentication
// and startRegistration (13.3.0, the version smart-account-kit 0.10.0 ships), passkey-guard, the kit's wrapError,
// sendSplitCall. Faked: navigator.credentials, which rejects as a browser does when the request's signal aborts
// (with the signal's reason, here the plain Error @simplewebauthn aborts with).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// Not a direct dependency of apps/web: the copy smart-account-kit 0.10.0 itself resolves.
import { startAuthentication, startRegistration } from "../../../node_modules/.pnpm/smart-account-kit@0.10.0/node_modules/@simplewebauthn/browser/esm/index.js";
import { wrapError } from "smart-account-kit";
import { xdr } from "@stellar/stellar-sdk";
import { PasskeyBlockedError, guardWebAuthn, passkeyBlockedMessage } from "../src/lib/stellar/passkey-guard";
import { sendSplitCall, type WriteKit } from "../src/lib/split/send";

const CHALLENGE = "AAAA";
const authOptions = { optionsJSON: { challenge: CHALLENGE, rpId: "caracal.test", userVerification: "required" as const } };
const regOptions = {
  optionsJSON: {
    challenge: CHALLENGE,
    rp: { name: "Caracal", id: "caracal.test" },
    user: { id: "AAAA", name: "n", displayName: "n" },
    pubKeyCredParams: [{ alg: -7, type: "public-key" as const }],
  },
};

/** A browser's credentials call: it stays open until the request's signal aborts, then rejects with the signal's reason. */
const openPrompt = (opts: { signal: AbortSignal }) =>
  new Promise((_, reject) => opts.signal.addEventListener("abort", () => reject(opts.signal.reason)));

beforeEach(() => {
  vi.stubGlobal("PublicKeyCredential", function PublicKeyCredential() {});
  vi.stubGlobal("navigator", { credentials: { get: openPrompt, create: openPrompt } });
});
afterEach(() => vi.unstubAllGlobals());

const guarded = guardWebAuthn({ startAuthentication, startRegistration } as never) as unknown as {
  startAuthentication: (o: typeof authOptions) => Promise<unknown>;
  startRegistration: (o: typeof regOptions) => Promise<unknown>;
};

describe("a prompt that @simplewebauthn cancelled because another started", () => {
  it("is not called an extension (sign in, then sign in again)", async () => {
    const first = guarded.startAuthentication(authOptions).catch((e) => e);
    void guarded.startAuthentication(authOptions).catch(() => {});
    const err = await first;
    expect(err).not.toBeInstanceOf(PasskeyBlockedError);
    expect((err as Error).name).toBe("AbortError");
  });
  it("is not called an extension (create a passkey, then create again)", async () => {
    const first = guarded.startRegistration(regOptions).catch((e) => e);
    void guarded.startRegistration(regOptions).catch(() => {});
    expect(await first).not.toBeInstanceOf(PasskeyBlockedError);
  });
  it("the split page still says the prompt was closed", async () => {
    const first = guarded.startAuthentication(authOptions).catch((e) => e);
    void guarded.startAuthentication(authOptions).catch(() => {});
    const aborted = await first;
    const kit = { signAndSubmit: async () => ({ success: false, hash: "", error: wrapError(aborted, 5002) }) } as unknown as WriteKit;
    const func = xdr.HostFunction.hostFunctionTypeInvokeContract(new xdr.InvokeContractArgs({ contractAddress: xdr.ScAddress.scAddressTypeContract(Buffer.alloc(32) as never), functionName: "set_split", args: [] }));
    const out = await sendSplitCall(kit, func, "set_split", "C".padEnd(56, "A"), async () => ({}) as never);
    expect(passkeyBlockedMessage(wrapError(aborted, 5002))).toBeNull();
    expect(out).toEqual({ kind: "stopped", message: "The passkey prompt was closed or timed out." });
  });
});
