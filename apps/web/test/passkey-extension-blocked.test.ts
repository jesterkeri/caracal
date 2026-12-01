// Joshua, 1 Dec: in an Edge profile with crypto-wallet extensions, every passkey request failed at once with a plain
// Error "Something went wrong." and no prompt (navigator.credentials.get answered by an extension; a private window
// worked). A judge with such an extension must be told what happened and what to do, not shown that text alone.
// Real: passkey-guard, the kit's wrapError, sendSplitCall. Faked: the passkey functions and the kit's signAndSubmit.
import { describe, expect, it } from "vitest";
import { MemoryStorage, SmartAccountKit, wrapError } from "smart-account-kit";
import { PasskeyBlockedError, guardWebAuthn, notFromBrowser, passkeyBlockedMessage } from "../src/lib/stellar/passkey-guard";
import { sendSplitCall, type WriteKit } from "../src/lib/split/send";
import { xdr } from "@stellar/stellar-sdk";

const failing = (e: unknown) => guardWebAuthn({ startRegistration: async (_o: never) => Promise.reject(e), startAuthentication: async (_o: never) => Promise.reject(e) });

describe("what answered the passkey request", () => {
  it("an extension's plain Error becomes a message that says what to do, and keeps what it said", async () => {
    const err = await failing(new Error("Something went wrong.")).startAuthentication({} as never).catch((e) => e);
    expect(err).toBeInstanceOf(PasskeyBlockedError);
    expect(err.message).toContain('it said: "Something went wrong"');
    expect(err.message).toContain("Nothing was signed or sent.");
    expect(err.message).toContain("private window");
  });
  it("creating a passkey is guarded the same way", async () => {
    await expect(failing(new Error("nope")).startRegistration({} as never)).rejects.toBeInstanceOf(PasskeyBlockedError);
  });
  it("the browser's own refusal (a DOMException) is passed on as it is", async () => {
    const dom = new DOMException("The operation either timed out or was not allowed.", "NotAllowedError");
    await expect(failing(dom).startAuthentication({} as never)).rejects.toBe(dom);
  });
  it("@simplewebauthn's wrapper of a browser refusal is passed on as it is", async () => {
    const wrapped = new Error("Authentication ceremony was sent an abort signal", { cause: new DOMException("aborted", "AbortError") });
    await expect(failing(wrapped).startAuthentication({} as never)).rejects.toBe(wrapped);
  });
  it("a TypeError and a browser with no WebAuthn are not put down to an extension", () => {
    expect(notFromBrowser(new TypeError("bad options"))).toBe(false);
    expect(notFromBrowser(new Error("WebAuthn is not supported in this browser"))).toBe(false);
  });
  it("a passkey that works is untouched", async () => {
    const ok = guardWebAuthn({ startRegistration: async (_o: never) => "made", startAuthentication: async (_o: never) => "signed" });
    await expect(ok.startAuthentication({} as never)).resolves.toBe("signed");
  });
  it("the message is found through the kit's own wrapping (cash-out reads it there)", () => {
    const kitErr = wrapError(new PasskeyBlockedError("Something went wrong."), 5002);
    expect(passkeyBlockedMessage(kitErr)).toContain("crypto-wallet or password-manager extension");
    expect(passkeyBlockedMessage(new Error("other"))).toBeNull();
  });
});

describe("the split page says it", () => {
  it("a split write stopped by an extension shows the message and says nothing was sent", async () => {
    const tx = {} as never;
    const kit = {
      signAndSubmit: async () => ({ success: false, hash: "", error: wrapError(new PasskeyBlockedError("Something went wrong."), 5002) }),
    } as unknown as WriteKit;
    const out = await sendSplitCall(kit, xdr.HostFunction.hostFunctionTypeInvokeContract(new xdr.InvokeContractArgs({ contractAddress: xdr.ScAddress.scAddressTypeContract(Buffer.alloc(32) as never), functionName: "set_split", args: [] })), "set_split", "C".padEnd(56, "A"), async () => tx);
    expect(out.kind).toBe("stopped");
    expect(out.kind === "stopped" && out.message).toContain("Nothing was signed or sent.");
  });
});

describe("the kit this build ships", () => {
  it("keeps its passkey calls in the webAuthn field getKit wraps (smart-account-kit 0.10.0)", () => {
    const kit = new SmartAccountKit({ rpcUrl: "https://soroban-testnet.stellar.org", networkPassphrase: "Test SDF Network ; September 2015", accountWasmHash: "c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1", webauthnVerifierAddress: "CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F", storage: new MemoryStorage(), rpName: "Caracal", rpId: "caracal.test" });
    const w = (kit as unknown as { webAuthn?: Record<string, unknown> }).webAuthn;
    expect(typeof w?.startAuthentication).toBe("function");
    expect(typeof w?.startRegistration).toBe("function");
  });
});
