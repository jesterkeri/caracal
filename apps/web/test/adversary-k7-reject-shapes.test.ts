// Adversary k7: an extension that fails the passkey request with something other than an Error object. The spec says an
// extension's block must end in the one agreed message (or work), never in a browser-internal text the person cannot act on.
// Real: headless Chromium with a CDP virtual authenticator, @simplewebauthn/browser 13.3.0's bundle, passkey-guard.ts.
// Faked: the extension (an init script).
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
const BLOCKED = "A browser extension blocked your passkey, so nothing was sent. Try again in a private window, or turn off wallet and password extensions for this site.";

type Page = {
  goto(u: string): Promise<unknown>;
  addInitScript(f: (a: string) => void, a: string): Promise<void>;
  addScriptTag(o: { content: string }): Promise<unknown>;
  evaluate<T, A>(f: (a: A) => Promise<T>, a: A): Promise<T>;
};
type Cdp = { send(m: string, o?: unknown): Promise<{ authenticatorId: string }>; on(e: string, f: () => void): void };
type Ctx = { newPage(): Promise<Page>; newCDPSession(p: Page): Promise<Cdp>; close(): Promise<void> };
type Browser = { newContext(): Promise<Ctx>; close(): Promise<void> };
type Playwright = { chromium: { launch(o: { executablePath: string; env: NodeJS.ProcessEnv }): Promise<Browser> } };

/** The simulated extension: fails every request, with a different kind of rejection value. */
function extension(kind: string) {
  const c = navigator.credentials as unknown as Record<string, unknown>;
  const w = window as unknown as Record<string, unknown>;
  w.__ext = 0;
  const reject: Record<string, () => unknown> = {
    undefined: () => undefined,
    null: () => null,
    string: () => "Something went wrong.",
    object: () => ({ message: "Something went wrong.", fallbackRequested: false }),
  };
  const mk = reject[kind]!;
  c.get = () => ((w.__ext as number)++, Promise.reject(mk()));
  c.create = () => ((w.__ext as number)++, Promise.reject(mk()));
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

async function run(kind: string) {
  const ctx = await browser.newContext();
  try {
    const page = await ctx.newPage();
    const cdp = await ctx.newCDPSession(page);
    await cdp.send("WebAuthn.enable");
    const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
    const key = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const id = randomBytes(16);
    await cdp.send("WebAuthn.addCredential", { authenticatorId, credential: { credentialId: id.toString("base64"), isResidentCredential: true, rpId: "localhost", privateKey: key.privateKey.export({ type: "pkcs8", format: "der" }).toString("base64"), userHandle: Buffer.from("u").toString("base64"), signCount: 1 } });
    await page.addInitScript(extension, kind);
    await page.goto(`http://localhost:${port}/`);
    await page.addScriptTag({ content: readFileSync(SWA, "utf8") });
    await page.addScriptTag({ content: guardJs });
    return await page.evaluate(
      async ({ credId }) => {
        const w = window as unknown as { SimpleWebAuthnBrowser: Record<string, (o: unknown) => Promise<{ id: string }>>; PG: { guardWebAuthn<T>(f: T): T }; __ext?: number };
        const b64u = (s: string) => s.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
        const guarded = w.PG.guardWebAuthn({ startRegistration: w.SimpleWebAuthnBrowser.startRegistration!, startAuthentication: w.SimpleWebAuthnBrowser.startAuthentication! });
        try {
          const x = await guarded.startAuthentication({ optionsJSON: { challenge: b64u(btoa(`chal-${Math.random()}`)), rpId: location.hostname, allowCredentials: [{ id: b64u(credId), type: "public-key" }], userVerification: "required", timeout: 5000 } });
          return { ok: true, id: x.id, ext: w.__ext ?? 0 };
        } catch (e) {
          return { ok: false, name: (e as Error)?.name, message: (e as Error)?.message, ext: w.__ext ?? 0 };
        }
      },
      { credId: id.toString("base64") },
    );
  } finally {
    await ctx.close();
  }
}

describe.skipIf(!HAS_BROWSER)("adversary k7: an extension that rejects with a non-Error value", () => {
  for (const kind of ["undefined", "null", "string", "object"]) {
    it(`rejecting with ${kind}: the passkey works or the person reads the one agreed message`, async () => {
      const r = await run(kind);
      if (!r.ok) expect(r.message).toBe(BLOCKED);
    }, 60_000);
  }
});
