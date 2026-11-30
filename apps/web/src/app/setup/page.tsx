"use client";

// The guided setup's overview (Joshua, 30 Nov): sign-in lands here. It reads what is set up, as Home does
// (lib/money/use-money.ts), ticks what is done and offers the first step that is not. Someone whose wallet and split
// are both set up goes straight to Home, unless they came back to the steps on purpose (?steps=1). The tax estimate is
// not a step (Joshua, 1 Dec): it lives in the Tax tab. Nothing is sent or signed here: each step happens on its own page.

import { useEffect } from "react";
import "../money/money.css";
import { Loader } from "@/components/ui";
import { SETUP_STEPS, stepHref, type SetupStep } from "@/components/setup-steps";
import { useMoney } from "@/lib/money/use-money";

type Status = "done" | "todo" | "unknown";

export default function SetupPage() {
  const { who, split, retry } = useMoney({ earnings: false });
  const loaded = split.kind === "read" ? split.loaded : null;

  const wallet: Status = who.kind === "ready" ? "done" : who.kind === "no-wallet" ? "todo" : "unknown";
  // An archived split was read: it is not done (it needs attention on step 2), not "could not be checked" (adversary d15).
  const splitStatus: Status = wallet === "todo" ? "todo" : loaded?.kind === "present" ? "done" : loaded?.kind === "absent" || loaded?.kind === "archived" ? "todo" : "unknown";
  const statuses: Status[] = [wallet, splitStatus];
  const ready = wallet === "done" && splitStatus === "done";

  useEffect(() => {
    if (ready && new URLSearchParams(window.location.search).get("steps") !== "1") window.location.replace("/home");
  }, [ready]);

  let body: React.ReactNode;
  if (who.kind === "checking" || (who.kind === "ready" && split.kind === "loading")) {
    body = (
      <div className="flex flex-col items-center gap-3 py-10" role="status">
        <Loader />
        <span className="small muted">Checking what is set up</span>
      </div>
    );
  } else if (who.kind === "problem") {
    body = <p className="msg msg-bad">{who.message}</p>;
  } else {
    const first = statuses.findIndex((s) => s !== "done");
    body = (
      <>
        <ol className="glass setup-list setup-overview">
          {SETUP_STEPS.map((s, i) => {
            const n = (i + 1) as SetupStep;
            const st = statuses[i]!;
            return (
              <li key={s.href} className={`setup-item ${st === "done" ? "done" : i === first ? "now" : "after"}`}>
                <span className="setup-dot" aria-hidden="true">
                  {st === "done" ? "✓" : n}
                </span>
                <span className="flex flex-col">
                  <b>{s.title}</b>
                  <span className="small muted">
                    {st === "done" ? "Done" : st === "unknown" ? "Could not be checked just now" : "Not done yet"}
                  </span>
                </span>
              </li>
            );
          })}
        </ol>
        {loaded?.kind === "error" && (
          <p className="msg msg-bad" role="alert">
            {loaded.message}{" "}
            <button type="button" className="underline" onClick={retry}>
              Try again
            </button>
          </p>
        )}
        {loaded?.kind === "archived" && <p className="msg msg-unsure">Your split contract needs attention before you can go on. Open step 2 to see why.</p>}
        <span className="flex flex-wrap gap-2">
          {first === -1 || ready ? (
            <a className="btn btn-ink sl" href="/home">
              Go to Home
            </a>
          ) : (
            <a className="btn btn-ink sl" href={stepHref((first + 1) as SetupStep)}>
              {first === 0 ? "Start" : `Continue with step ${first + 1}`}
            </a>
          )}
        </span>
      </>
    );
  }

  return (
    <main className="main setup-main" id="main" tabIndex={-1}>
      <div className="page-head">
        <div>
          <h1 id="title">Set up Caracal</h1>
        </div>
      </div>
      <p className="setup-lead">Two short steps. Your passkey signs the wallet and the split; Caracal pays the network fee and can never move your money.</p>
      <div className="setup-body">{body}</div>
    </main>
  );
}
