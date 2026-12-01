// Adversary k5: attacks on the passkey guard in a real browser (same harness as adversary-k4-browser.test.ts).
// Real: headless Chromium with a CDP virtual authenticator, @simplewebauthn/browser 13.3.0's bundle, passkey-guard.ts.
// Faked: the extension (an init script): a password manager with no passkey for the site that passes the request on to the
// browser, looking navigator.credentials up at that moment.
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
type Cdp = { send(m: string, o?: unknown): Promise<{ authenticatorId: string }> };
type Ctx = { newPage(): Promise<Page>; newCDPSession(p: Page): Promise<Cdp>; close(): Promise<void> };
type Browser = { newContext(): Promise<Ctx>; close(): Promise<void> };
type Playwright = { chromium: { launch(o: { executablePath: string; env: NodeJS.ProcessEnv }): Promise<Browser> } };

/** The simulated extension, run before the page's own scripts in every frame. */
function extension(kind: string) {
  const c = navigator.credentials as unknown as Record<string, unknown>;
  const w = window as unknown as Record<string, unknown>;
  w.__ext = 0;
  const cred = () => ({
    id: "MGR",
    rawId: new Uint8Array([1]).buffer,
    type: "public-key",
    response: { authenticatorData: new ArrayBuffer(1), clientDataJSON: new ArrayBuffer(1), signature: new ArrayBuffer(1), userHandle: null },
    getClientExtensionResults: () => ({}),
    authenticatorAttachment: null,
  });
  const real = CredentialsContainer.prototype.get;
  if (kind === "passthrough") {
    // A password manager that has no passkey for this site hands the request on to the browser, looking
    // navigator.credentials up when it does so (the usual `original.call(navigator.credentials, ...)`).
    c.get = function (o: unknown) {
      w.__ext = (w.__ext as number) + 1;
      return real.call(navigator.credentials, o as CredentialRequestOptions);
    };
  } else if (kind === "sync-throw") {
    c.get = () => {
      w.__ext = (w.__ext as number) + 1;
      throw new Error("Something went wrong.");
    };
  } else if (kind === "whole") {
    const fake = { get: () => ((w.__ext as number)++, Promise.reject(new Error("Something went wrong."))), create: () => Promise.reject(new Error("Something went wrong.")), store: () => Promise.resolve(), preventSilentAccess: () => Promise.resolve() };
    Object.defineProperty(navigator, "credentials", { configurable: true, get: () => fake });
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

type Result = { ok?: boolean; id?: string; name?: string; message?: string; ext: number; b?: string };

/** `single`: one request. `stale`: ask A, ask B 100 ms later; the authenticator waits for the person (no automatic answer). */
async function run(kind: string, mode: "single" | "stale", guard = true): Promise<Result> {
  const ctx = await browser.newContext();
  try {
    const page = await ctx.newPage();
    const cdp = await ctx.newCDPSession(page);
    await cdp.send("WebAuthn.enable");
    const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
      options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: mode === "single" },
    });
    const key = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const id = randomBytes(16);
    await cdp.send("WebAuthn.addCredential", { authenticatorId, credential: { credentialId: id.toString("base64"), isResidentCredential: true, rpId: "localhost", privateKey: key.privateKey.export({ type: "pkcs8", format: "der" }).toString("base64"), userHandle: Buffer.from("u").toString("base64"), signCount: 1 } });
    await page.addInitScript(extension, kind);
    await page.goto(`http://localhost:${port}/`);
    await page.addScriptTag({ content: readFileSync(SWA, "utf8") });
    await page.addScriptTag({ content: guardJs });
    const credId = id.toString("base64");
    return await page.evaluate(
      async ({ credId, mode, guard }) => {
        const w = window as unknown as { SimpleWebAuthnBrowser: Record<string, (o: unknown) => Promise<{ id: string }>>; PG: { guardWebAuthn<T>(f: T): T }; __ext?: number };
        const b64u = (s: string) => s.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
        const raw = { startRegistration: w.SimpleWebAuthnBrowser.startRegistration!, startAuthentication: w.SimpleWebAuthnBrowser.startAuthentication! };
        const guarded = guard ? w.PG.guardWebAuthn(raw) : raw;
        const ask = () => guarded.startAuthentication({ optionsJSON: { challenge: b64u(btoa(`chal-${Math.random()}`)), rpId: location.hostname, allowCredentials: [{ id: b64u(credId), type: "public-key" }], userVerification: "required", timeout: 20000 } });
        if (mode === "single") {
          try {
            const r = await ask();
            return { ok: true, id: r.id, ext: w.__ext ?? 0 };
          } catch (e) {
            return { ok: false, name: (e as Error).name, message: (e as Error).message, ext: w.__ext ?? 0 };
          }
        }
        const a = ask();
        a.catch(() => {});
        await new Promise((r) => setTimeout(r, 100));
        const bReq = ask();
        let b = "pending";
        bReq.then(
          () => (b = "resolved"),
          (e: Error) => (b = `rejected ${e.name}: ${e.message}`),
        );
        // A fails at about 500 ms and is retried; B failed at about 130 ms and its retry's prompt has been open since. Nobody answers.
        await new Promise((r) => setTimeout(r, 1000));
        return { b, ext: w.__ext ?? 0 };
      },
      { credId, mode, guard },
    );
  } finally {
    await ctx.close();
  }
}

describe.skipIf(!HAS_BROWSER)("adversary k5: a manager that hands the request on to the browser", () => {
  it("control: the pass-through manager works with @simplewebauthn alone (origin/main behaviour)", async () => {
    const r = await run("passthrough", "single", false);
    expect(r).toMatchObject({ ok: true, ext: 1 });
  }, 60_000);
  it("with the guard the same manager still reaches the browser's passkey prompt (navigator.credentials is the real container when the manager looks it up)", async () => {
    const r = await run("passthrough", "single");
    expect(r).toMatchObject({ ok: true, ext: 1 });
  }, 60_000);
});
