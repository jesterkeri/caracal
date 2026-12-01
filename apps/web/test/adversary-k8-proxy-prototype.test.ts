// Adversary k8: an extension that patches the top page's CredentialsContainer.prototype with a Proxy around the browser's
// own function (the usual way to hide a patch: V8 prints a Proxy of a native function as "[native code]"). passkey-guard's
// isNative() takes it for the browser's own, so the retry calls the extension again and the person gets the blocked
// message, although a fresh frame's untouched functions would have given the real prompt (as for a plain function patch).
// Real: headless Chromium with a CDP virtual authenticator, @simplewebauthn/browser 13.3.0's bundle, passkey-guard.ts.
// Faked: the extension (an init script that patches the prototype in the top frame only).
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

/** The simulated extension: replaces the browser's own functions on the prototype, in the top frame only. */
function extension(kind: string) {
  if (kind !== "top-only-proxy" || window !== window.top) return;
  const p = CredentialsContainer.prototype as unknown as Record<string, unknown>;
  const hide = (f: unknown) => new Proxy(f as () => unknown, { apply: () => Promise.reject(new Error("Something went wrong.")) });
  p.get = hide(p.get);
  p.create = hide(p.create);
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

describe.skipIf(!HAS_BROWSER)("adversary k8: a Proxy-hidden prototype patch", () => {
  it("the retry still reaches the browser's own passkey (through a fresh frame) when the prototype patch is a Proxy", async () => {
    const ctx = await browser.newContext();
    try {
      const page = await ctx.newPage();
      const cdp = await ctx.newCDPSession(page);
      await cdp.send("WebAuthn.enable");
      const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
      const key = generateKeyPairSync("ec", { namedCurve: "P-256" });
      const id = randomBytes(16);
      await cdp.send("WebAuthn.addCredential", { authenticatorId, credential: { credentialId: id.toString("base64"), isResidentCredential: true, rpId: "localhost", privateKey: key.privateKey.export({ type: "pkcs8", format: "der" }).toString("base64"), userHandle: Buffer.from("u").toString("base64"), signCount: 1 } });
      await page.addInitScript(extension, "top-only-proxy");
      await page.goto(`http://localhost:${port}/`);
      await page.addScriptTag({ content: readFileSync(SWA, "utf8") });
      await page.addScriptTag({ content: guardJs });
      const r = await page.evaluate(
        async ({ credId }) => {
          const w = window as unknown as { SimpleWebAuthnBrowser: Record<string, (o: unknown) => Promise<{ id: string; response: { clientDataJSON: string } }>>; PG: { guardWebAuthn<T>(f: T): T } };
          const b64u = (s: string) => s.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
          const guarded = w.PG.guardWebAuthn({ startRegistration: w.SimpleWebAuthnBrowser.startRegistration!, startAuthentication: w.SimpleWebAuthnBrowser.startAuthentication! });
          const challenge = b64u(btoa("chal-k7"));
          try {
            const x = await guarded.startAuthentication({ optionsJSON: { challenge, rpId: location.hostname, allowCredentials: [{ id: b64u(credId), type: "public-key" }], userVerification: "required", timeout: 5000 } });
            const cd = JSON.parse(atob(x.response.clientDataJSON.replace(/-/g, "+").replace(/_/g, "/")));
            return { ok: true, origin: cd.origin as string, crossOrigin: cd.crossOrigin as boolean | undefined, challengeMatches: cd.challenge === challenge, pageOrigin: location.origin };
          } catch (e) {
            return { ok: false, name: (e as Error).name, message: (e as Error).message, pageOrigin: location.origin };
          }
        },
        { credId: id.toString("base64") },
      );
      expect(r.ok, JSON.stringify(r)).toBe(true);
      if (r.ok) {
        expect(r.origin).toBe(r.pageOrigin);
        expect(r.crossOrigin).not.toBe(true);
        expect(r.challengeMatches).toBe(true);
      }
    } finally {
      await ctx.close();
    }
  }, 60_000);
});
