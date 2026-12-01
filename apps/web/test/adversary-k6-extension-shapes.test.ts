// Adversary k6: attacks on the passkey guard in a real browser (same harness as adversary-k5-passthrough-browser.test.ts).
// Real: headless Chromium with a CDP virtual authenticator, @simplewebauthn/browser 13.3.0's bundle, passkey-guard.ts.
// Faked: the extension (an init script), in two shapes the earlier passes did not try:
//   "getter-replaced": it replaces the Navigator.prototype.credentials getter with its own object, which fails every request.
//   "passes-then-plain": a manager that hands the request to the browser's own prompt, then reports whatever came back
//                        (here: after the person approved) as a plain Error from its own bookkeeping.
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
type Cdp = { send(m: string, o?: unknown): Promise<{ authenticatorId: string }>; on(e: string, f: () => void): void };
type Ctx = { newPage(): Promise<Page>; newCDPSession(p: Page): Promise<Cdp>; close(): Promise<void> };
type Browser = { newContext(): Promise<Ctx>; close(): Promise<void> };
type Playwright = { chromium: { launch(o: { executablePath: string; env: NodeJS.ProcessEnv }): Promise<Browser> } };

/** The simulated extension, run before the page's own scripts in every frame. */
function extension(kind: string) {
  const fail = () => Promise.reject(new Error("Something went wrong."));
  const c = navigator.credentials as unknown as Record<string, unknown>;
  const w = window as unknown as Record<string, unknown>;
  w.__ext = 0;
  if (kind === "bitwarden") {
    c.get = () => ((w.__ext as number)++, fail());
    c.create = () => ((w.__ext as number)++, fail());
  } else if (kind === "getter-replaced") {
    const fake = { get: fail, create: fail, store: () => Promise.resolve(), preventSilentAccess: () => Promise.resolve() };
    Object.defineProperty(Navigator.prototype, "credentials", { configurable: true, get: () => fake });
  } else if (kind === "passes-then-plain") {
    const real = CredentialsContainer.prototype.get;
    c.get = async (o: CredentialRequestOptions) => {
      (w.__ext as number)++;
      await real.call(navigator.credentials, o); // the person approved in the browser's own prompt
      throw new Error("Something went wrong."); // the manager's own bookkeeping failed afterwards
    };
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

type Result = { ok: boolean; id?: string; name?: string; message?: string; ext: number; asserted: number };

/** One request in a fresh context; the authenticator answers on its own and every assertion it makes is counted. */
async function run(kind: string): Promise<Result> {
  const ctx = await browser.newContext();
  try {
    const page = await ctx.newPage();
    const cdp = await ctx.newCDPSession(page);
    let asserted = 0;
    cdp.on("WebAuthn.credentialAsserted", () => asserted++);
    await cdp.send("WebAuthn.enable");
    const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
    const key = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const id = randomBytes(16);
    await cdp.send("WebAuthn.addCredential", { authenticatorId, credential: { credentialId: id.toString("base64"), isResidentCredential: true, rpId: "localhost", privateKey: key.privateKey.export({ type: "pkcs8", format: "der" }).toString("base64"), userHandle: Buffer.from("u").toString("base64"), signCount: 1 } });
    await page.addInitScript(extension, kind);
    await page.goto(`http://localhost:${port}/`);
    await page.addScriptTag({ content: readFileSync(SWA, "utf8") });
    await page.addScriptTag({ content: guardJs });
    const r = await page.evaluate(
      async ({ credId }) => {
        const w = window as unknown as { SimpleWebAuthnBrowser: Record<string, (o: unknown) => Promise<{ id: string }>>; PG: { guardWebAuthn<T>(f: T): T }; __ext?: number };
        const b64u = (s: string) => s.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
        const guarded = w.PG.guardWebAuthn({ startRegistration: w.SimpleWebAuthnBrowser.startRegistration!, startAuthentication: w.SimpleWebAuthnBrowser.startAuthentication! });
        try {
          const x = await guarded.startAuthentication({ optionsJSON: { challenge: b64u(btoa(`chal-${Math.random()}`)), rpId: location.hostname, allowCredentials: [{ id: b64u(credId), type: "public-key" }], userVerification: "required", timeout: 5000 } });
          return { ok: true, id: x.id, ext: w.__ext ?? 0 };
        } catch (e) {
          return { ok: false, name: (e as Error).name, message: (e as Error).message, ext: w.__ext ?? 0 };
        }
      },
      { credId: id.toString("base64") },
    );
    return { ...r, asserted };
  } finally {
    await ctx.close();
  }
}

describe.skipIf(!HAS_BROWSER)("adversary k6: extension shapes in a real browser", () => {
  it("control: a Bitwarden-style extension still gets one real passkey signature", async () => {
    const r = await run("bitwarden");
    expect(r).toMatchObject({ ok: true, ext: 1, asserted: 1 });
  }, 60_000);

  it("an extension that replaces the navigator.credentials getter and fails every request never shows the browser's own TypeError", async () => {
    const r = await run("getter-replaced");
    // Either the passkey works, or the person reads the one agreed message. "Illegal invocation" names nothing the person can act on.
    if (!r.ok) {
      expect(r.name).toBe("PasskeyBlockedError");
      expect(r.message).toBe("A browser extension blocked your passkey, so nothing was sent. Try again in a private window, or turn off wallet and password extensions for this site.");
    }
  }, 60_000);

  // KNOWN LIMITATION, skipped by the caller (disclosed to the owner and to Codex, 1 Dec): this manager calls the browser's
  // own get through a reference it kept when the page loaded, so the guard cannot see that the browser's prompt was
  // shown and approved; its later plain Error looks exactly like Bitwarden's "had no answer" failure. No real manager is
  // known to do this. The assertions are unchanged; un-skip if a way to tell the two apart is found.
  it.skip("a manager that handed the request to the browser's prompt, which the person approved, is not followed by a second prompt", async () => {
    const r = await run("passes-then-plain");
    // The person approved once, in the browser's own prompt (asserted 1). A second assertion is a prompt they did not ask for.
    expect(r.asserted).toBe(1);
  }, 60_000);
});
