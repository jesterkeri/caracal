// Codex cash-out R3 (REVISE, 2 findings, both P1). Once the network passes a payment's closeBy, passLedger lets go of
// its Web Lock, and another tab may then send and own the wallet's record. The first payment's guard still answered
// late results by writing outside the lock, each as a read then a write that another tab's write can fall between:
//   #1 noteHash checked the record was its own, then wrote it back with the hash, over the newer payment's record;
//   #2 finish("sent") read the read-after ledger, then wrote its own lower one, over the newer payment's.
// Now a guard that has let go of the lock writes nothing (as split R6 and R7). Its own record, if still there, keeps
// gating by its closeBy, and a payment that replaced it kept that closeBy as the ledger to read past.
//
// Real: send-guard.ts and the Web Locks stand-in (test/setup-web-locks.ts). Faked: the kit (a promise the test
// answers) and this browser's storage, which can let another tab's write land between one read and the next write,
// as two processes sharing localStorage can. The other tab's values use the repo's record shape under the real keys.
import { afterEach, describe, expect, it, vi } from "vitest";

const WALLET = "CCASHOUTR3WALLETAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const KEY = `caracal.cashout.send.${WALLET}`;
const READ_AFTER = `caracal.cashout.readAfter.${WALLET}`;
/** The newer payment another tab began once this one let go of the lock (ledger 1019), and its read-after ledger. */
const NEWER = JSON.stringify({ v: 2, id: "other-tab", closeBy: 1037, anchorId: "other-withdrawal", hash: null });
const NEWER_READ_AFTER = "1029";

/**
 * Storage where, once armed, another tab's writes land right after this tab next reads `key`. `land` applies them
 * afterwards when this tab never read it: the other tab writes either way, and the order must not matter.
 */
function storage() {
  const kept = new Map<string, string>();
  let armed: { key: string; then: () => void } | null = null;
  vi.stubGlobal("window", {
    localStorage: {
      getItem: (k: string) => {
        const v = kept.get(k) ?? null;
        if (armed && armed.key === k) {
          const run = armed.then;
          armed = null;
          run();
        }
        return v;
      },
      setItem: (k: string, v: string) => void kept.set(k, v),
      removeItem: (k: string) => void kept.delete(k),
    },
  });
  const land = () => {
    const run = armed?.then;
    armed = null;
    run?.();
  };
  return { kept, arm: (key: string, then: () => void) => (armed = { key, then }), land };
}

/** A payment that needs the wallet's signature, sent through a kit whose answer the test gives. */
function kitAndTx() {
  let answer: (r: unknown) => void = () => {};
  const kit = { signAndSubmit: vi.fn(() => new Promise((r) => (answer = r))) };
  const tx = { needsNonInvokerSigningBy: () => [WALLET] };
  return { kit, tx: tx as never, answer: (r: unknown) => answer(r) };
}

const flush = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

describe("Codex cash-out R3: a payment's guard writes nothing after it let go of the lock", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("#1 a hash known only after the network passed closeBy does not overwrite a newer payment's record", async () => {
    const { kept, arm, land } = storage();
    const { acquireSend, passLedger } = await import("../src/lib/anchor/send-guard");
    const a = await acquireSend(WALLET, "first-withdrawal", 1000);
    if (!a.ok) throw new Error("the first payment should begin");
    expect(a.guard.closeBy).toBe(1018);
    const { kit, tx } = kitAndTx();
    void a.guard.submit(kit, tx).catch(() => {}); // the kit call hangs

    await passLedger(WALLET, 1019); // the network is past closeBy: its lock is let go
    // Another tab begins its payment between this guard's read of the record and its write.
    arm(KEY, () => kept.set(KEY, NEWER));
    a.guard.noteHash("ab".repeat(32));
    land();

    expect(kept.get(KEY), "the newer payment's record was overwritten from outside the lock").toBe(NEWER);
  });

  it("#2 a confirmation known only after the network passed closeBy does not lower a newer payment's read-after ledger", async () => {
    const { kept, arm, land } = storage();
    const { acquireSend, passLedger, readAfter } = await import("../src/lib/anchor/send-guard");
    const a = await acquireSend(WALLET, "first-withdrawal", 1000);
    if (!a.ok) throw new Error("the first payment should begin");
    const { kit, tx, answer } = kitAndTx();
    void a.guard.submit(kit, tx);

    await passLedger(WALLET, 1019);
    answer({ success: true, hash: "cd".repeat(32), ledger: 1010 }); // it landed in 1010; the answer comes late
    await flush();
    expect(a.guard.readPast()).toBe(1009);
    // Another tab's payment begins, lands in 1030 and keeps 1029, between this guard's read of the ledger and its write.
    arm(READ_AFTER, () => {
      kept.set(KEY, NEWER);
      kept.set(READ_AFTER, NEWER_READ_AFTER);
    });
    a.guard.finish("sent");
    land();

    expect(readAfter(WALLET), "the newer payment's read-after ledger was lowered from outside the lock").toBe(1029);
    expect(kept.get(KEY)).toBe(NEWER);
  });

  it("control: before it lets go of the lock, a confirmed payment keeps its ledger and removes its record", async () => {
    const { kept } = storage();
    const { acquireSend, readAfter } = await import("../src/lib/anchor/send-guard");
    const a = await acquireSend(WALLET, "first-withdrawal", 1000);
    if (!a.ok) throw new Error("the first payment should begin");
    const { kit, tx, answer } = kitAndTx();
    void a.guard.submit(kit, tx);
    a.guard.noteHash("cd".repeat(32));
    expect(JSON.parse(kept.get(KEY)!)).toMatchObject({ hash: "cd".repeat(32) });
    answer({ success: true, hash: "cd".repeat(32), ledger: 1010 });
    await flush();
    a.guard.finish("sent");
    expect(readAfter(WALLET)).toBe(1009);
    expect(kept.has(KEY)).toBe(false);
  });

  it("a late confirmation leaves this payment's own record (it is not removed from outside the lock), gating until a balance is read past its closeBy", async () => {
    const { kept } = storage();
    const { acquireSend, passLedger, readPastBy } = await import("../src/lib/anchor/send-guard");
    const a = await acquireSend(WALLET, "first-withdrawal", 1000);
    if (!a.ok) throw new Error("the first payment should begin");
    const { kit, tx, answer } = kitAndTx();
    void a.guard.submit(kit, tx);
    await passLedger(WALLET, 1019);
    answer({ success: true, hash: "cd".repeat(32), ledger: 1010 });
    await flush();
    a.guard.finish("sent");
    expect(kept.has(KEY)).toBe(true);
    expect(readPastBy(WALLET)).toBe(1018); // at least the ledger it landed in, less one
  });
});
