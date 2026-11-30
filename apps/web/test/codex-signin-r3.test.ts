// Codex sign-in R3 (REVISE, one P2): the sign-in paths logged the text of an error from Supabase Auth as it came, so a
// token in an upstream answer, or in a thrown error, would reach the logs: the callback's code exchange (a thrown
// error's message, a returned error's code or message) and /signin's Google start. Reading the stored session and
// ending it did the same. They now log authErrorLabel(...): the error's class name and code when they are known ones,
// otherwise a fixed label, and its HTTP status; never its message. A failed sign-out now carries fixed words.
// Real: the /auth/callback route, the /signin page, lib/auth (account.ts, wallet-binding.ts, signin-errors.ts).
// Faked: the Supabase auth clients (each answer below), React's hooks, the browser's window, and next/headers.
import { afterEach, describe, expect, it, vi } from "vitest";
import { readSignInState } from "../src/lib/auth/account";
import { authErrorLabel } from "../src/lib/auth/signin-errors";
import { SIGN_OUT_FAILED, endSupabaseSession, signOutEverywhere } from "../src/lib/auth/wallet-binding";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.doUnmock("react");
  vi.doUnmock("@/lib/supabase/server");
  vi.doUnmock("@/lib/supabase/client");
  vi.doUnmock("@/lib/stellar/kit");
  vi.resetModules();
});

const TOKEN = "eyJhbGciOiJIUzI1NiJ9.SENTINEL_PAYLOAD.SENTINEL_SIG";
const logs = () => {
  const spy = vi.spyOn(console, "error").mockImplementation(() => {});
  return () => spy.mock.calls.map((c) => c.map(String).join(" ")).join("\n");
};
/** An auth-js-shaped error whose every text field holds a token. */
const tokenError = (name = "AuthApiError") => Object.assign(new Error(TOKEN), { name, code: TOKEN, status: 400 });

describe("authErrorLabel", () => {
  it("control: a known name, code and status are kept", () => {
    expect(authErrorLabel(Object.assign(new Error("x"), { name: "AuthApiError", code: "bad_code_verifier", status: 400 }))).toBe("AuthApiError, code bad_code_verifier, status 400");
  });
  it.each([
    ["a token in the message", Object.assign(new Error(TOKEN), { name: "AuthApiError" })],
    ["a token in the code", { name: "AuthApiError", code: TOKEN, message: "m" }],
    ["a token in the name", Object.assign(new Error("m"), { name: TOKEN })],
    ["a token as the thrown value", TOKEN],
    ["a token in a status-shaped field", { name: "AuthApiError", status: TOKEN }],
  ])("%s: no part of it is in the label", (_n, e) => {
    expect(authErrorLabel(e)).not.toContain("SENTINEL");
  });
  it("names and codes like __proto__ are not taken as known", () => {
    expect(authErrorLabel({ name: "__proto__", code: "constructor" })).toBe("unrecognized error, code unrecognized");
  });
});

describe("Codex sign-in R3: the callback's code exchange never logs what Supabase answered", () => {
  async function callback(exchange: () => Promise<{ error: unknown }>) {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-test-key");
    vi.doMock("@/lib/supabase/server", () => ({ supabaseServer: async () => ({ auth: { exchangeCodeForSession: exchange } }) }));
    const logged = logs();
    const { GET } = await import("../src/app/auth/callback/route");
    const r = await GET(new Request("https://caracal.test/auth/callback?code=abc123"));
    return { to: new URL(r.headers.get("location")!).href, logged: logged() };
  }

  it("a returned error with a token in its code and message", async () => {
    const r = await callback(async () => ({ error: tokenError() }));
    expect(r.to).toBe("https://caracal.test/signin?error=failed");
    expect(r.logged).toContain("sign-in code exchange failed");
    expect(r.logged).not.toContain("SENTINEL");
  });

  it("a returned error with a token in its message only", async () => {
    const r = await callback(async () => ({ error: Object.assign(new Error(TOKEN), { name: "AuthApiError", status: 400 }) }));
    expect(r.logged).not.toContain("SENTINEL");
  });

  it("a thrown error with a token in its message", async () => {
    const r = await callback(async () => {
      throw new Error(TOKEN);
    });
    expect(r.to).toBe("https://caracal.test/signin?error=failed");
    expect(r.logged).toContain("sign-in code exchange threw");
    expect(r.logged).not.toContain("SENTINEL");
  });

  it("a thrown string that is a token", async () => {
    const r = await callback(async () => {
      throw TOKEN;
    });
    expect(r.logged).not.toContain("SENTINEL");
  });

  it("control: a known code is still logged by name, and still reads as expired", async () => {
    const r = await callback(async () => ({ error: Object.assign(new Error("code challenge does not match"), { name: "AuthApiError", code: "bad_code_verifier", status: 400 }) }));
    expect(r.to).toBe("https://caracal.test/signin?error=expired");
    expect(r.logged).toContain("bad_code_verifier");
  });
});

describe("Codex sign-in R3: /signin's Google start never logs what Supabase answered", () => {
  async function pressGoogle(start: () => Promise<{ error: unknown }>) {
    const slots: unknown[] = [];
    let at = 0;
    let first = true;
    const effects: (() => unknown)[] = [];
    vi.doMock("react", async () => {
      const actual = await vi.importActual<typeof import("react")>("react");
      return {
        ...actual,
        default: actual,
        useState: (init: unknown) => {
          const i = at++;
          if (!(i in slots)) slots[i] = typeof init === "function" ? (init as () => unknown)() : init;
          return [slots[i], (v: unknown) => void (slots[i] = typeof v === "function" ? (v as (p: unknown) => unknown)(slots[i]) : v)];
        },
        useEffect: (fn: () => unknown) => {
          if (first) effects.push(fn);
        },
      };
    });
    const auth = {
      getUser: async () => ({ data: { user: null }, error: null }),
      getSession: async () => ({ data: { session: null } }),
      signOut: async () => ({ error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
      signInWithOAuth: start,
    };
    vi.doMock("@/lib/supabase/client", () => ({ supabaseBrowser: () => ({ auth }) }));
    vi.doMock("@/lib/stellar/kit", () => ({ HTTPS_RPC_REQUIRED: "https required", getKit: () => Promise.resolve({ disconnect: async () => {} }) }));
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-test-key");
    vi.stubGlobal("history", { replaceState() {} });
    vi.stubGlobal("window", { location: { replace: vi.fn(), reload: vi.fn(), origin: "https://caracal.test", pathname: "/signin", search: "", hash: "" }, localStorage: { getItem: () => null, setItem() {}, removeItem() {} } });
    const logged = logs();
    const mod = await import("../src/app/signin/page");
    type El = { type?: unknown; props?: { children?: unknown; onClick?: () => unknown; className?: string } };
    const find = (n: unknown): El | null => {
      if (Array.isArray(n)) {
        for (const c of n) {
          const f = find(c);
          if (f) return f;
        }
        return null;
      }
      if (typeof n !== "object" || n === null) return null;
      const e = n as El;
      if (e.type === "button" && typeof e.props?.className === "string" && e.props.className.includes("btn-google")) return e;
      return find(e.props?.children);
    };
    const render = () => {
      at = 0;
      return mod.default();
    };
    render();
    first = false;
    effects.forEach((f) => f());
    // Wait until the page has read the sign-in state and draws Continue with Google.
    const end = Date.now() + 10_000;
    let button = find(render());
    while (!button) {
      if (Date.now() > end) throw new Error("never drawn: Continue with Google");
      await new Promise((r) => setTimeout(r, 5));
      button = find(render());
    }
    await button.props!.onClick!();
    return logged();
  }

  it("a returned error with a token in its message and code", async () => {
    const logged = await pressGoogle(async () => ({ error: tokenError() }));
    expect(logged).toContain("sign-in could not start");
    expect(logged).not.toContain("SENTINEL");
  });

  it("a thrown error with a token in its message", async () => {
    const logged = await pressGoogle(async () => {
      throw new Error(TOKEN);
    });
    expect(logged).toContain("sign-in could not start");
    expect(logged).not.toContain("SENTINEL");
  });
});

describe("Codex sign-in R3: reading and ending the session never log what Supabase answered", () => {
  it("getUser returns a token-bearing error, and getSession too: neither is logged", async () => {
    const logged = logs();
    const state = await readSignInState({ getUser: async () => ({ data: { user: null }, error: tokenError() }), getSession: async () => ({ data: { session: null }, error: tokenError() }) } as never);
    expect(state.kind).toBe("unverified");
    expect(logged()).toContain("could not verify the session");
    expect(logged()).not.toContain("SENTINEL");
  });

  it("getUser and getSession throw token-bearing errors: neither is logged", async () => {
    const logged = logs();
    const boom = async () => {
      throw new Error(TOKEN);
    };
    await readSignInState({ getUser: boom, getSession: boom } as never);
    expect(logged()).not.toContain("SENTINEL");
  });

  it("both sign-outs fail with token-bearing errors and the session stays: nothing logged or thrown holds them", async () => {
    const logged = logs();
    const auth = { signOut: async () => ({ error: tokenError() }), getSession: async () => ({ data: { session: {} } }) };
    const store = { getItem: () => null, setItem() {}, removeItem() {} };
    const thrown = await signOutEverywhere(store, { disconnect: async () => {} }, () => endSupabaseSession(auth)).catch((e: unknown) => e);
    expect((thrown as Error).message).toBe(SIGN_OUT_FAILED);
    expect(logged()).toContain("could not revoke the session everywhere");
    expect(logged()).not.toContain("SENTINEL");
  });

  it("the session check itself throws a token-bearing error: the sign-out error carries fixed words only", async () => {
    const logged = logs();
    const auth = {
      signOut: async () => ({ error: tokenError() }),
      getSession: async () => {
        throw new Error(TOKEN);
      },
    };
    const store = { getItem: () => null, setItem() {}, removeItem() {} };
    const thrown = await signOutEverywhere(store, { disconnect: async () => {} }, () => endSupabaseSession(auth)).catch((e: unknown) => e);
    expect((thrown as Error).message).toBe(SIGN_OUT_FAILED);
    expect(logged()).not.toContain("SENTINEL");
  });

  it("control: a sign-out that works throws nothing", async () => {
    const auth = { signOut: async () => ({ error: null }), getSession: async () => ({ data: { session: null } }) };
    const store = { getItem: () => null, setItem() {}, removeItem() {} };
    await expect(signOutEverywhere(store, { disconnect: async () => {} }, () => endSupabaseSession(auth))).resolves.toBeUndefined();
  });
});
