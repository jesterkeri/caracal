// The passkey guard in a real browser (Joshua, 1 Dec: a browser extension broke every passkey request and a judge could
// meet the same). Bitwarden's page script sets navigator.credentials.get and .create on the instance and throws
// "Something went wrong." when it has no answer (debug agent, from its source); the browser's own functions stay on
// CredentialsContainer.prototype. guardWebAuthn retries once with those, so the prompt appears and the passkey works.
// Real: headless Chromium with a CDP virtual authenticator, @simplewebauthn/browser 13.3.0's own bundle, and
// src/lib/stellar/passkey-guard.ts bundled by esbuild. Faked: the extension (an init script), the page (a blank one).
// Where that browser is not installed (CI, another machine) the suite is reported as skipped, never as passed.
import { existsSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { createRequire } from "node:module";
import { randomBytes, generateKeyPairSync } from "node:crypto";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const CHROME = `${process.env.HOME}/.cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell`;
const PLAYWRIGHT = "/home/hr/.cache/mako-shots/node_modules/playwright-core";
const LIBS = "/tmp/claude-1000/-home-hr-myvscode-linux-caracal/16656354-122f-4adb-ab3e-50bdd66747c7/scratchpad/libs/root/usr/lib/x86_64-linux-gnu";
const ESBUILD = "/home/hr/myvscode_linux/caracal/node_modules/.pnpm/esbuild@0.21.5/node_modules/esbuild";
const SWA = "/home/hr/myvscode_linux/caracal/node_modules/.pnpm/@simplewebauthn+browser@13.3.0/node_modules/@simplewebauthn/browser/dist/bundle/index.umd.min.js";
const HAS_BROWSER = [CHROME, PLAYWRIGHT, ESBUILD, SWA].every((p) => existsSync(p));

type Page = {
  goto(u: string): Promise<unknown>;
  addInitScript(f: (a: string) => void, a: string): Promise<void>;
  addScriptTag(o: { content: string }): Promise<unknown>;
  evaluate<T, A>(f: (a: A) => Promise<T>, a: A): Promise<T>;
};
type Ctx = { newPage(): Promise<Page>; newCDPSession(p: Page): Promise<{ send(m: string, o?: unknown): Promise<{ authenticatorId: string }> }>; close(): Promise<void> };
type Browser = { newContext(): Promise<Ctx>; close(): Promise<void> };
type Playwright = { chromium: { launch(o: { executablePath: string; env: NodeJS.ProcessEnv }): Promise<Browser> } };

/** The simulated extension, run before the page's own scripts in every frame (as Bitwarden's page script is). */
function extension(kind: string) {
  const fail = () => Promise.reject(new Error("Something went wrong."));
  const c = navigator.credentials as unknown as Record<string, unknown>;
  const w = window as unknown as Record<string, unknown>;
  w.__ext = 0;
  if (kind === "bitwarden") {
    c.get = (...a: unknown[]) => ((w.__ext as number)++, void a, fail());
    c.create = (...a: unknown[]) => ((w.__ext as number)++, void a, fail());
  } else if (kind === "manager-answers") {
    c.get = async () => {
      w.__ext = (w.__ext as number) + 1;
      return { id: "MGR", rawId: new Uint8Array([1]).buffer, type: "public-key", response: { authenticatorData: new ArrayBuffer(1), clientDataJSON: new ArrayBuffer(1), signature: new ArrayBuffer(1), userHandle: null }, getClientExtensionResults: () => ({}), authenticatorAttachment: null };
    };
  } else if (kind === "manager-cancelled") {
    c.get = async () => {
      w.__ext = (w.__ext as number) + 1;
      throw new DOMException("The person cancelled in the manager", "NotAllowedError");
    };
  } else if (kind === "prototype-everywhere") {
    const p = CredentialsContainer.prototype as unknown as Record<string, unknown>;
    p.get = fail;
    p.create = fail;
  }
}

let browser: Browser;
let server: Server;
let port = 0;
let guardJs = "";

beforeAll(async () => {
  if (!HAS_BROWSER) return;
  const esbuild = createRequire(import.meta.url)(ESBUILD) as { build(o: unknown): Promise<{ outputFiles: { text: string }[] }> };
  const out = await esbuild.build({ entryPoints: [fileURLToPath(new URL("../src/lib/stellar/passkey-guard.ts", import.meta.url))], bundle: true, format: "iife", globalName: "PG", write: false, target: "es2022" });
  guardJs = out.outputFiles[0]!.text;
  server = createServer((_q, r) => {
    r.setHeader("content-type", "text/html");
    r.end("<!doctype html><title>t</title><body></body>");
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", () => ok()));
  port = (server.address() as { port: number }).port;
  const { chromium } = createRequire(import.meta.url)(PLAYWRIGHT) as Playwright;
  browser = await chromium.launch({ executablePath: CHROME, env: { ...process.env, LD_LIBRARY_PATH: [LIBS, process.env.LD_LIBRARY_PATH].filter(Boolean).join(":") } });
}, 60_000);
afterAll(async () => {
  await browser?.close();
  server?.close();
});

/** One run in a fresh context with a virtual authenticator holding one passkey for localhost. */
async function run(kind: string, method: "get" | "create") {
  const ctx = await browser.newContext();
  try {
    const page = await ctx.newPage();
    const cdp = await ctx.newCDPSession(page);
    await cdp.send("WebAuthn.enable");
    const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
    const key = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const id = randomBytes(16);
    await cdp.send("WebAuthn.addCredential", { authenticatorId, credential: { credentialId: id.toString("base64"), isResidentCredential: true, rpId: "localhost", privateKey: key.privateKey.export({ type: "pkcs8", format: "der" }).toString("base64"), userHandle: Buffer.from("u").toString("base64"), signCount: 1 } });
    if (kind !== "none") await page.addInitScript(extension, kind);
    await page.goto(`http://localhost:${port}/`);
    await page.addScriptTag({ content: readFileSync(SWA, "utf8") });
    await page.addScriptTag({ content: guardJs });
    return await page.evaluate(
      async ({ credId, method }) => {
        const w = window as unknown as { SimpleWebAuthnBrowser: Record<string, (o: unknown) => Promise<{ id: string }>>; PG: { guardWebAuthn<T>(f: T): T }; __ext?: number };
        const b64u = (s: string) => s.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
        const challenge = b64u(btoa(`chal-${Math.random()}`));
        const guarded = w.PG.guardWebAuthn({ startRegistration: w.SimpleWebAuthnBrowser.startRegistration!, startAuthentication: w.SimpleWebAuthnBrowser.startAuthentication! });
        const ownBefore = Object.prototype.hasOwnProperty.call(navigator, "credentials");
        try {
          const r =
            method === "get"
              ? await guarded.startAuthentication({ optionsJSON: { challenge, rpId: location.hostname, allowCredentials: [{ id: b64u(credId), type: "public-key" }], userVerification: "required", timeout: 5000 } })
              : await guarded.startRegistration({ optionsJSON: { challenge, rp: { name: "Caracal", id: location.hostname }, user: { id: b64u(btoa("uid")), name: "u", displayName: "u" }, pubKeyCredParams: [{ type: "public-key", alg: -7 }], authenticatorSelection: { residentKey: "preferred", userVerification: "required" }, timeout: 5000 } });
          return { ok: true, id: r.id, ext: w.__ext ?? 0, restored: Object.prototype.hasOwnProperty.call(navigator, "credentials") === ownBefore, frames: document.querySelectorAll("iframe").length };
        } catch (e) {
          const err = e as Error;
          return { ok: false, name: err.name, message: err.message, ext: w.__ext ?? 0, restored: Object.prototype.hasOwnProperty.call(navigator, "credentials") === ownBefore, frames: document.querySelectorAll("iframe").length };
        }
      },
      { credId: id.toString("base64"), method },
    );
  } finally {
    await ctx.close();
  }
}

describe.skipIf(!HAS_BROWSER)("the passkey guard with an extension in a real browser", () => {
  it("control: with no extension the passkey signs", async () => {
    const r = await run("none", "get");
    expect(r).toMatchObject({ ok: true, restored: true });
  }, 60_000);
  it("Bitwarden-style failure: signing still gets a real passkey signature, and the page is put back", async () => {
    const r = await run("bitwarden", "get");
    expect(r).toMatchObject({ ok: true, ext: 1, restored: true, frames: 0 });
    expect(r.id).not.toBe("MGR");
  }, 60_000);
  it("Bitwarden-style failure: creating a wallet's passkey still works", async () => {
    const r = await run("bitwarden", "create");
    expect(r).toMatchObject({ ok: true, ext: 1, restored: true });
  }, 60_000);
  it("a password manager that answers is used and never bypassed", async () => {
    const r = await run("manager-answers", "get");
    expect(r).toMatchObject({ ok: true, id: "MGR", ext: 1 });
  }, 60_000);
  it("a refusal in the manager (a DOMException) is passed on, not retried", async () => {
    const r = await run("manager-cancelled", "get");
    expect(r).toMatchObject({ ok: false, ext: 1 });
    expect(r.name).not.toBe("PasskeyBlockedError");
  }, 60_000);
  it("an extension that replaces the browser's functions in every frame cannot be gone round: the short message", async () => {
    const r = await run("prototype-everywhere", "get");
    expect(r).toMatchObject({ ok: false, name: "PasskeyBlockedError", restored: true, frames: 0 });
    expect(r.message).toBe("A browser extension blocked your passkey, so nothing was sent. Try again in a private window, or turn off wallet and password extensions for this site.");
  }, 60_000);
});
