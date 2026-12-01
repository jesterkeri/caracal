// Adversary k10: attacks on the passkey guard in a real browser (same harness as adversary-k3-browser.test.ts).
// 1. The retry predicate blacklists refusal words, so a manager's cancel or dismissal as a plain Error in other words is
//    retried and opens the browser's prompt (spec: a normal Cancel by the person, in whatever shape the error arrives,
//    never opens another prompt).
// 2. Wallet creation retried through the hidden frame.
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
  const c = navigator.credentials as unknown as Record<string, unknown>;
  const w = window as unknown as Record<string, unknown>;
  w.__ext = 0;
  if (kind === "bitwarden") {
    const fail = () => ((w.__ext as number)++, Promise.reject(new Error("Something went wrong.")));
    c.get = fail;
    c.create = fail;
  } else if (kind.startsWith("cancel:")) {
    // A manager whose person cancelled or dismissed its prompt, reported as a plain Error in the manager's own words.
    const said = kind.slice("cancel:".length);
    c.get = () => ((w.__ext as number)++, Promise.reject(new Error(said)));
  } else if (kind === "top-only-prototype") {
    if (window === window.top) {
      const p = CredentialsContainer.prototype as unknown as Record<string, unknown>;
      p.get = () => Promise.reject(new Error("Something went wrong."));
      p.create = () => Promise.reject(new Error("Something went wrong."));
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

type Result = { ok: boolean; id?: string; name?: string; message?: string; ext: number; retries: number };

async function run(kind: string, method: "get" | "create"): Promise<Result> {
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
      async ({ credId, method }) => {
        const w = window as unknown as { SimpleWebAuthnBrowser: Record<string, (o: unknown) => Promise<{ id: string }>>; PG: { guardWebAuthn<T>(f: T): T }; __ext?: number };
        const b64u = (s: string) => s.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
        let retries = 0;
        window.addEventListener("caracal:passkey-retry", () => void retries++);
        const guarded = w.PG.guardWebAuthn({ startRegistration: w.SimpleWebAuthnBrowser.startRegistration!, startAuthentication: w.SimpleWebAuthnBrowser.startAuthentication! });
        const challenge = b64u(btoa(`chal-${Math.random()}`));
        try {
          const r =
            method === "get"
              ? await guarded.startAuthentication({ optionsJSON: { challenge, rpId: location.hostname, allowCredentials: [{ id: b64u(credId), type: "public-key" }], userVerification: "required", timeout: 5000 } })
              : await guarded.startRegistration({ optionsJSON: { challenge, rp: { name: "Caracal", id: location.hostname }, user: { id: b64u(btoa("uid")), name: "u", displayName: "u" }, pubKeyCredParams: [{ type: "public-key", alg: -7 }], authenticatorSelection: { residentKey: "preferred", userVerification: "required" }, timeout: 5000 } });
          return { ok: true, id: r.id, ext: w.__ext ?? 0, retries };
        } catch (e) {
          return { ok: false, name: (e as Error).name, message: (e as Error).message, ext: w.__ext ?? 0, retries };
        }
      },
      { credId: id.toString("base64"), method },
    );
  } finally {
    await ctx.close();
  }
}

describe.skipIf(!HAS_BROWSER)("adversary k10: the passkey guard in a real browser", () => {
  it("control: the Bitwarden failure (a plain Error, no refusal wording) is retried once and the browser's prompt answers", async () => {
    expect(await run("bitwarden", "get")).toMatchObject({ ok: true, ext: 1, retries: 1 });
  }, 60_000);
  it("control: a refusal that says 'cancelled' is not retried", async () => {
    expect(await run("cancel:The user cancelled the request", "get")).toMatchObject({ ok: false, ext: 1, retries: 0 });
  }, 60_000);
  for (const said of ["The user rejected the request", "The user dismissed the prompt", "Request declined by the user", "The passkey prompt was closed", "User refused"]) {
    it(`a manager's plain-Error refusal "${said}" does not open the browser's prompt`, async () => {
      const r = await run(`cancel:${said}`, "get");
      expect(r.retries, "the page was told a second prompt may come").toBe(0);
      expect(r.ok, "the browser's own prompt signed after the person refused").toBe(false);
    }, 60_000);
  }
  it("wallet creation is retried through the hidden frame when the extension patched the prototype in the top page", async () => {
    expect(await run("top-only-prototype", "create")).toMatchObject({ ok: true, retries: 1 });
  }, 60_000);
});
