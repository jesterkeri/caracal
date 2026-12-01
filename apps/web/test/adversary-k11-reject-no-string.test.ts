// Adversary k11: an extension that fails the passkey request with a rejection value that cannot be turned into a string
// (a null-prototype object, or an object whose toString throws). The spec (and adversary k7's contract) says an extension's
// block must end in the one agreed message or work, never in a browser-internal text the person cannot act on; the guard
// builds that message with String(e) inside its catch, so such a value escapes as a TypeError from the guard itself.
// Real: passkey-guard.ts. Faked: the passkey functions.
import { describe, expect, it } from "vitest";
import { PASSKEY_BLOCKED, PasskeyBlockedError, guardWebAuthn } from "../src/lib/stellar/passkey-guard";

const failing = (e: unknown) => guardWebAuthn({ startRegistration: async (_o: never) => Promise.reject(e), startAuthentication: async (_o: never) => Promise.reject(e) });

const shapes: Record<string, () => unknown> = {
  "control: a plain object with a message": () => ({ message: "Something went wrong." }),
  "control: a plain object with no message": () => ({ code: 7 }),
  "a null-prototype object": () => Object.assign(Object.create(null), { code: 7 }),
  "an object whose toString throws": () => ({ toString: () => { throw new Error("boom"); } }),
};

describe("adversary k11: a rejection value that has no string form", () => {
  for (const [label, make] of Object.entries(shapes)) {
    for (const method of ["startAuthentication", "startRegistration"] as const) {
      it(`${label} (${method}) ends in the one agreed message`, async () => {
        const err = await failing(make())[method]({} as never).catch((e) => e);
        expect(err, `got ${String(err?.name)}: ${String(err?.message)}`).toBeInstanceOf(PasskeyBlockedError);
        expect(err.message).toBe(PASSKEY_BLOCKED);
      });
    }
  }
});
