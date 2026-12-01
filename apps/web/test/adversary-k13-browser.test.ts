// Adversary k13: attacks on the passkey guard in a real browser (same harness as adversary-k12-browser.test.ts).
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

type Page = {
  goto(u: string): Promise<unknown>;
  addInitScript(f: (a: string) => void, a: string): Promise<void>;
  addScriptTag(o: { content: string }): Promise<unknown>;
  evaluate<T, A>(f: (a: A) => Promise<T>, a: A): Promise<T>;
};
type Ctx = { newPage(): Promise<Page>; newCDPSession(p: Page): Promise<{ send(m: string, o?: unknown): Promise<{ authenticatorId: string }> }>; close(): Promise<void> };
type Browser = { newContext(): Promise<Ctx>; close(): Promise<void> };
type Playwright = { chromium: { launch(o: { executablePath: string; env: NodeJS.ProcessEnv }): Promise<Browser> } };

/** The simulated extension, run before the page's own scripts in every frame. */
function extension(kind: string) {
  const w = window as unknown as Record<string, unknown>;
  w.__ext = 0;
  const bump = () => (w.__ext as number)++;
  const c = navigator.credentials as unknown as Record<string, unknown>;
  const keptGet = CredentialsContainer.prototype.get.bind(navigator.credentials);
  if (kind === "hang-first") {
    // A manager whose first request is never answered (its popup left open); later ones go to the browser.
    let n = 0;
    const get = (o: unknown) => (bump(), n++ === 0 ? new Promise(() => {}) : keptGet(o as CredentialRequestOptions));
    c.get = get;
    w.__extGet = get;
  } else if (kind === "delegate") {
    // Control: a manager that always hands on to the browser.
    const get = (o: unknown) => (bump(), keptGet(o as CredentialRequestOptions));
    c.get = get;
    w.__extGet = get;
  } else if (kind === "reinstall") {
    // A Bitwarden-like extension that re-asserts its own hook each time it is called, then fails.
    const get = (): Promise<never> => {
      bump();
      c.get = get;
      return Promise.reject(new Error("Something went wrong."));
    };
    c.get = get;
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

type Result = { ok: boolean; message?: string; ext: number; retries: number; restored: boolean };

async function run(kind: string, scenario: "abandoned" | "single"): Promise<Result> {
  const ctx = await browser.newContext();
  try {
    const page = await ctx.newPage();
    const cdp = await ctx.newCDPSession(page);
    await cdp.send("WebAuthn.enable");
    const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
      options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
    });
    const key = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const id = randomBytes(16);
    await cdp.send("WebAuthn.addCredential", { authenticatorId, credential: { credentialId: id.toString("base64"), isResidentCredential: true, rpId: "localhost", privateKey: key.privateKey.export({ type: "pkcs8", format: "der" }).toString("base64"), userHandle: Buffer.from("u").toString("base64"), signCount: 1 } });
    await page.addInitScript(extension, kind);
    await page.goto(`http://localhost:${port}/`);
    await page.addScriptTag({ content: readFileSync(SWA, "utf8") });
    await page.addScriptTag({ content: guardJs });
    return await page.evaluate(
      async ({ credId, scenario }) => {
        const w = window as unknown as { SimpleWebAuthnBrowser: Record<string, (o: unknown) => Promise<{ id: string }>>; PG: { guardWebAuthn<T>(f: T): T }; __ext?: number; __extGet?: unknown };
        const b64u = (s: string) => s.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
        let retries = 0;
        window.addEventListener("caracal:passkey-retry", () => void retries++);
        const guarded = w.PG.guardWebAuthn({ startRegistration: w.SimpleWebAuthnBrowser.startRegistration!, startAuthentication: w.SimpleWebAuthnBrowser.startAuthentication! });
        const opts = () => ({ optionsJSON: { challenge: b64u(btoa(`chal-${Math.random()}`)), rpId: location.hostname, allowCredentials: [{ id: b64u(credId), type: "public-key" as const }], userVerification: "required" as const, timeout: 5000 } });
        const before = (navigator.credentials as unknown as Record<string, unknown>).get;
        let out: { ok: boolean; message?: string } = { ok: true };
        try {
          if (scenario === "abandoned") {
            void guarded.startAuthentication(opts()).catch(() => {}); // never answered by the extension
            await new Promise((r) => setTimeout(r, 100));
            await guarded.startAuthentication(opts()); // the person presses again; this one signs
          } else {
            await guarded.startAuthentication(opts());
          }
        } catch (e) {
          out = { ok: false, message: (e as Error).message };
        }
        await new Promise((r) => setTimeout(r, 50));
        const now = Object.getOwnPropertyDescriptor(navigator.credentials, "get")?.value;
        return { ...out, ext: w.__ext ?? 0, retries, restored: now === (w.__extGet ?? before) };
      },
      { credId: id.toString("base64"), scenario },
    );
  } finally {
    await ctx.close();
  }
}

describe.skipIf(!HAS_BROWSER)("adversary k13: the passkey guard in a real browser", () => {
  it("control: with every request answered, navigator.credentials is put back", async () => {
    const r = await run("delegate", "single");
    expect(r).toMatchObject({ ok: true, ext: 1, restored: true });
  }, 60_000);
  it("navigator.credentials is put back once no request is open, even when an earlier request was never answered", async () => {
    const r = await run("hang-first", "abandoned");
    expect(r.ok, "the second request signs").toBe(true);
    expect(r.restored, "navigator.credentials.get is still the guard's router after the only live request ended").toBe(true);
  }, 60_000);
  it("an extension that re-installs its hook while failing is not asked twice under the note", async () => {
    const r = await run("reinstall", "single");
    expect(r.ext, "the extension was asked a second time for one request").toBe(1);
  }, 60_000);
});
