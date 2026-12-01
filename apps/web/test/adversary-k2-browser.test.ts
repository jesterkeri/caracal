// Adversary k2: attacks on the passkey guard in a real browser (same harness as passkey-extension-browser.test.ts).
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
  const fail = () => Promise.reject(new Error("Something went wrong."));
  const c = navigator.credentials as unknown as Record<string, unknown>;
  const w = window as unknown as Record<string, unknown>;
  w.__ext = 0;
  if (kind === "bitwarden") {
    c.get = (...a: unknown[]) => ((w.__ext as number)++, void a, fail());
    c.create = (...a: unknown[]) => ((w.__ext as number)++, void a, fail());
  } else if (kind === "manager-null") {
    // A manager that answers "no credential" (the Credential Management API's resolve-with-null).
    c.get = async () => ((w.__ext as number)++, null);
  } else if (kind === "top-only-prototype") {
    // An extension that patched the prototype in the top page only (its content script has not reached a new frame).
    if (window === window.top) {
      const p = CredentialsContainer.prototype as unknown as Record<string, unknown>;
      p.get = fail;
      p.create = fail;
    }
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

type Result = { ok: boolean; id?: string; name?: string; message?: string; ext: number; own?: boolean; settled?: string[] };

/** `mode`: "known" asks for the stored passkey, "unknown" for one the authenticator lacks (a browser refusal), "twice" starts two requests at once. */
async function run(kind: string, mode: "known" | "unknown" | "twice"): Promise<Result> {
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
      async ({ credId, mode }) => {
        const w = window as unknown as { SimpleWebAuthnBrowser: Record<string, (o: unknown) => Promise<{ id: string }>>; PG: { guardWebAuthn<T>(f: T): T }; __ext?: number };
        const b64u = (s: string) => s.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
        const guarded = w.PG.guardWebAuthn({ startRegistration: w.SimpleWebAuthnBrowser.startRegistration!, startAuthentication: w.SimpleWebAuthnBrowser.startAuthentication! });
        const ask = (cred: string) => guarded.startAuthentication({ optionsJSON: { challenge: b64u(btoa(`chal-${Math.random()}`)), rpId: location.hostname, allowCredentials: [{ id: b64u(cred), type: "public-key" }], userVerification: "required", timeout: 4000 } });
        if (mode === "twice") {
          const settled = await Promise.allSettled([ask(credId), ask(credId)]);
          await new Promise((r) => setTimeout(r, 200));
          const own = Object.getOwnPropertyDescriptor(navigator, "credentials");
          return { ok: true, ext: w.__ext ?? 0, own: own !== undefined, settled: settled.map((s) => s.status) };
        }
        try {
          const r = await ask(mode === "known" ? credId : btoa("not-a-stored-passkey-id"));
          return { ok: true, id: r.id, ext: w.__ext ?? 0 };
        } catch (e) {
          return { ok: false, name: (e as Error).name, message: (e as Error).message, ext: w.__ext ?? 0 };
        }
      },
      { credId: id.toString("base64"), mode },
    );
  } finally {
    await ctx.close();
  }
}

describe.skipIf(!HAS_BROWSER)("adversary k2: the passkey guard in a real browser", () => {
  it("a manager that answers with no credential is respected: no second prompt from the browser", async () => {
    const r = await run("manager-null", "known");
    // The manager answered once (ext 1). The person must not get the browser's prompt as well.
    expect(r).toMatchObject({ ok: false, ext: 1 });
  }, 60_000);
  it("a browser refusal during the retry (extension on the top page only) is not called an extension", async () => {
    const r = await run("top-only-prototype", "unknown");
    expect(r.name).not.toBe("PasskeyBlockedError");
  }, 60_000);
  it("two requests at once under an extension leave navigator.credentials as it was", async () => {
    const r = await run("bitwarden", "twice");
    expect(r.own).toBe(false);
  }, 60_000);
});
