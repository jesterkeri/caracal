"use client";

// The guided setup (Joshua, 30 Nov): after sign-in a new person goes step by step, 1 wallet, 2 split, 3 tax (can be
// skipped), then Home. /setup lists the steps with what is done ticked; each step's page shows this bar while the
// address carries ?setup=1, with Back and Next. Next waits until the step is done; the last step can be skipped.
// The bar only links between pages: nothing is sent or signed from it.

import { useSyncExternalStore } from "react";

export const SETUP_STEPS = [
  { href: "/wallet", title: "Create your passkey wallet" },
  { href: "/split", title: "Set up your split" },
  { href: "/tax", title: "Estimate your tax" },
] as const;

export type SetupStep = 1 | 2 | 3;

/** A step's page, in setup. */
export const stepHref = (n: SetupStep) => `${SETUP_STEPS[n - 1].href}?setup=1`;

/** Whether this page was opened as a setup step (?setup=1). The server render says no, and the client takes the address once hydrated, so the two agree. */
export function useSetupMode(): boolean {
  return useSyncExternalStore(
    noSubscribe,
    () => new URLSearchParams(window.location.search).get("setup") === "1",
    () => false,
  );
}
/** The address does not change while the page is open (every link here is a full load), so there is nothing to follow. */
const noSubscribe = () => () => {};

/** The bar above a setup step: where the person is, and the way back and on. Shown only while the page is a setup step (?setup=1). */
export function SetupBar({ step, done }: { step: SetupStep; done: boolean }) {
  return useSetupMode() ? <Bar step={step} done={done} /> : null;
}

function Bar({ step, done }: { step: SetupStep; done: boolean }) {
  const last = step === SETUP_STEPS.length;
  const next = last ? "/home" : stepHref((step + 1) as SetupStep);
  const back = step === 1 ? "/setup?steps=1" : stepHref((step - 1) as SetupStep);
  return (
    <nav className="card setup-bar" aria-label="Setup steps">
      <span className="small muted">
        Step {step} of {SETUP_STEPS.length}
      </span>
      <ol className="setup-list">
        {SETUP_STEPS.map((s, i) => {
          const n = i + 1;
          const state = n < step ? "before" : n === step ? (done ? "done" : "now") : "after";
          return (
            <li key={s.href} className={`setup-item ${state}`} aria-current={n === step ? "step" : undefined}>
              <span className="setup-dot" aria-hidden="true">
                {state === "done" ? "✓" : n}
              </span>
              {s.title}
            </li>
          );
        })}
      </ol>
      <span className="setup-acts">
        <a className="btn btn-secondary btn-sm" href={back}>
          Back
        </a>
        {done ? (
          <a className="btn btn-green btn-sm" href={next}>
            {last ? "Finish" : "Next"}
          </a>
        ) : last ? (
          <a className="btn btn-secondary btn-sm" href="/home">
            Skip for now
          </a>
        ) : (
          <span className="small muted">Finish this step to go on.</span>
        )}
      </span>
    </nav>
  );
}
