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

/**
 * A setup step's frame, shown only while the page is a setup step (?setup=1): a slim progress strip above the page
 * (where the person is), and a bar pinned to the bottom of the screen (Joshua, 30 Nov: "the UI doesn't mentally direct
 * the person to the next flow"; Next at the bottom right). The bottom bar says what this step left done and what comes
 * next, with Back on the left and the way on always in the same place on the right: Next greyed out until the step is
 * done, then live.
 */
export function SetupBar({ step, done }: { step: SetupStep; done: boolean }) {
  return useSetupMode() ? <Bar step={step} done={done} /> : null;
}

/** What the bottom bar says once a step is done: what it left done, and what the next step is for. */
const DONE_TEXT: Record<SetupStep, string> = {
  1: "Your wallet is ready. Next up: choose how each payment is shared between tax, your goal and spending.",
  2: "Your split is set up. Next up: an optional naira tax estimate.",
  3: "Your estimate is saved. Setup is complete.",
};

/** What the bottom bar says before a step is done: the action on this page that leads on (an outside review: a greyed Next needs its reason). */
const TODO_TEXT: Record<SetupStep, string> = {
  1: "Create your wallet above to go on.",
  2: "Deploy your split above to go on.",
  3: "Optional. You will find it in the Tax tab after setup.",
};

function Bar({ step, done }: { step: SetupStep; done: boolean }) {
  const last = step === SETUP_STEPS.length;
  const next = last ? "/home" : stepHref((step + 1) as SetupStep);
  const back = step === 1 ? "/setup?steps=1" : stepHref((step - 1) as SetupStep);
  const status = done ? DONE_TEXT[step] : TODO_TEXT[step];
  return (
    <nav className="setup-strip" aria-label="Setup steps">
      <span className="small muted">
        Step {step} of {SETUP_STEPS.length}
      </span>
      <ol className="setup-row">
        {SETUP_STEPS.map((s, i) => {
          const n = i + 1;
          const state = n < step ? "before" : n === step ? (done ? "done" : "now") : "after";
          return (
            <li key={s.href} className={`setup-item ${state}`} aria-current={n === step ? "step" : undefined}>
              <span className="setup-dot" aria-hidden="true">
                {state === "done" ? "✓" : n}
              </span>
              <span className="setup-name">{s.title}</span>
              {state === "done" && <span className="setup-tag">Done</span>}
            </li>
          );
        })}
      </ol>
      {/* Pinned to the bottom of the screen by globals.css; inside the nav, as it is this nav's way back and on. */}
      <div className="setup-foot">
        <div className="setup-foot-in">
          <p className={`small ${done ? "text-good" : "muted"}`} aria-live="polite">
            {status}
          </p>
          <span className="setup-acts">
            <a className="btn btn-secondary" href={back}>
              Back
            </a>
            {done ? (
              <a className="btn btn-green setup-next" href={next}>
                {last ? "Finish" : "Next"}
              </a>
            ) : last ? (
              <a className="btn btn-secondary" href="/home">
                Skip for now
              </a>
            ) : (
              <button type="button" className="btn btn-green setup-next" disabled>
                Next
              </button>
            )}
          </span>
        </div>
      </div>
    </nav>
  );
}
