// Adversary k7: randomised overlapping requests against assorted extension answers, in a real browser. Invariants:
// the extension is asked exactly once per request (a retry never goes back to it), an answer or refusal is never
// overridden, every request settles, and after all settle navigator.credentials and the DOM are as they were.
// Real: headless Chromium with a CDP virtual authenticator, @simplewebauthn/browser 13.3.0's bundle, passkey-guard.ts.
// Faked: the extension (an init script whose behaviour per call is read from window.__plan).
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

/** The simulated extension: behaviour of its n-th call is window.__plan[n] = { kind, delay }. */
function extension() {
  const w = window as unknown as Record<string, unknown> & { __plan: { kind: string; delay: number }[]; __ext: number; __extLog: string[] };
  w.__ext = 0;
  w.__extLog = [];
  const nativeGet = CredentialsContainer.prototype.get.bind(navigator.credentials);
  const cred = () => ({ id: "MGR", rawId: new Uint8Array([1]).buffer, type: "public-key", response: { authenticatorData: new ArrayBuffer(1), clientDataJSON: new ArrayBuffer(1), signature: new ArrayBuffer(1), userHandle: null }, getClientExtensionResults: () => ({}), authenticatorAttachment: null });
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const behave = async (o: CredentialRequestOptions) => {
    const n = w.__ext++;
    const p = w.__plan[n] ?? { kind: "fail", delay: 0 };
    w.__extLog.push(p.kind);
    await wait(p.delay);
    if (p.kind === "fail") throw new Error("Something went wrong.");
    if (p.kind === "answer") return cred();
    if (p.kind === "none") return null;
    if (p.kind === "dom") throw new DOMException("cancelled in the manager", "NotAllowedError");
    if (p.kind === "pass") return nativeGet(o);
    throw new Error("bad plan");
  };
  const c = navigator.credentials as unknown as Record<string, unknown>;
  c.get = behave;
  c.create = behave;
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

const KINDS = ["fail", "answer", "none", "dom", "pass"];
let seed = 12345;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);

describe.skipIf(!HAS_BROWSER)("adversary k7: overlapping requests against assorted extension answers", () => {
  it("never asks the extension twice for one request, never bypasses an answer, settles, and restores the page", async () => {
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
      await page.addInitScript(extension, "");
      await page.goto(`http://localhost:${port}/`);
      await page.addScriptTag({ content: readFileSync(SWA, "utf8") });
      await page.addScriptTag({ content: guardJs });
      const credId = id.toString("base64");
      const bad: string[] = [];
      const seen = new Map<string, number>();
      for (let round = 0; round < 40; round++) {
        const n = 1 + Math.floor(rnd() * 3);
        const plan = Array.from({ length: n }, () => ({ kind: KINDS[Math.floor(rnd() * KINDS.length)]!, delay: Math.floor(rnd() * 60) }));
        const starts = Array.from({ length: n }, (_, i) => (i === 0 ? 0 : Math.floor(rnd() * 40)));
        const before = asserted;
        const r = await page.evaluate(
          async ({ credId, plan, starts }) => {
            const w = window as unknown as { SimpleWebAuthnBrowser: Record<string, (o: unknown) => Promise<{ id: string }>>; PG: { guardWebAuthn<T>(f: T): T }; __ext: number; __extLog: string[]; __plan: unknown };
            w.__plan = plan;
            w.__ext = 0;
            w.__extLog = [];
            const ownBefore = Object.getOwnPropertyNames(navigator.credentials).sort().join(",");
            const getBefore = navigator.credentials.get;
            const createBefore = navigator.credentials.create;
            const b64u = (s: string) => s.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
            const guarded = w.PG.guardWebAuthn({ startRegistration: w.SimpleWebAuthnBrowser.startRegistration!, startAuthentication: w.SimpleWebAuthnBrowser.startAuthentication! });
            const ask = () => guarded.startAuthentication({ optionsJSON: { challenge: b64u(btoa(`chal-${Math.random()}`)), rpId: location.hostname, allowCredentials: [{ id: b64u(credId), type: "public-key" }], userVerification: "required", timeout: 5000 } });
            const outs: string[] = new Array(starts.length).fill("pending");
            const reqs = starts.map(async (_d, i) => {
              await new Promise((r) => setTimeout(r, starts.slice(0, i + 1).reduce((a, b) => a + b, 0)));
              try {
                const x = await ask();
                outs[i] = `ok ${x.id === "MGR" ? "MGR" : "real"}`;
              } catch (e) {
                outs[i] = `err ${(e as Error).name}`;
              }
            });
            const all = Promise.all(reqs);
            const timeout = new Promise((r) => setTimeout(() => r("timeout"), 4000));
            const settled = await Promise.race([all.then(() => "settled"), timeout]);
            await new Promise((r) => setTimeout(r, 50));
            return {
              settled,
              outs,
              ext: w.__ext,
              extLog: w.__extLog,
              restored: navigator.credentials.get === getBefore && navigator.credentials.create === createBefore && Object.getOwnPropertyNames(navigator.credentials).sort().join(",") === ownBefore,
              frames: document.querySelectorAll("iframe").length,
            };
          },
          { credId, plan, starts },
        );
        await new Promise((r) => setTimeout(r, 50));
        const nativeAsserts = asserted - before;
        const tag = JSON.stringify({ round, plan, starts, ...r, nativeAsserts });
        if (r.settled !== "settled") bad.push(`hang ${tag}`);
        if (!r.restored) bad.push(`not restored ${tag}`);
        if (r.frames !== 0) bad.push(`frame left ${tag}`);
        if (r.ext !== n) bad.push(`extension asked ${r.ext} times for ${n} requests ${tag}`);
        r.outs.forEach((o, i) => {
          seen.set(`${plan[i]?.kind} -> ${o}`, (seen.get(`${plan[i]?.kind} -> ${o}`) ?? 0) + 1);
          const k = plan[i]?.kind;
          if (k === "answer" && o !== "ok MGR" && !o.startsWith("err AbortError")) bad.push(`answer overridden ${tag}`);
          if (k === "dom" && o.startsWith("ok")) bad.push(`refusal overridden ${tag}`);
          if (k === "none" && o.startsWith("ok")) bad.push(`none overridden ${tag}`);
        });
      }
      expect(bad).toEqual([]);
    } finally {
      await ctx.close();
    }
  }, 240_000);
});
