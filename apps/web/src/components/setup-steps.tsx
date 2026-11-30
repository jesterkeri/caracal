"use client";

// The guided setup (Joshua, 30 Nov): after sign-in a new person goes step by step, 1 wallet, 2 split, 3 tax (can be
// skipped), then Home. /setup lists the steps with what is done ticked; each step's page shows this bar while the
// address carries ?setup=1, with Back and Next. Next waits until the step is done; the last step can be skipped.
// The bar only links between pages: nothing is sent or signed from it.

import { useSyncExternalStore } from "react";
import { Icon, type IconId } from "@/components/icons";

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
 * A setup step's frame, shown only while the page is a setup step (?setup=1), in Caracal's own look (Joshua, 30 Nov: "the
 * UI doesn't mentally direct the person to the next flow"; Next at the bottom right; then "use a more modern interface
 * that follows Caracal's design"). Top: the green hero card (as Home's) with the step's progress, its icon, a title that
 * turns into what the step left done, and one line on what to do here or what comes next; it stands in for the page's
 * own heading. Bottom: a floating glass dock like the tab bar, round Back on the left, the way on at the right: Next
 * greyed until the step is done, then live. On a laptop (Joshua: the first cut looked like the phone there) the hero is a
 * full-height panel beside the menu that also lists the three steps, and the dock is a bar along the bottom.
 */
export function SetupBar({ step, done }: { step: SetupStep; done: boolean }) {
  return useSetupMode() ? <Bar step={step} done={done} /> : null;
}

const STEP_ICON: Record<SetupStep, IconId> = { 1: "i-wallet", 2: "i-pie", 3: "i-tax" };

/** The hero's title once a step is done. */
const DONE_TITLE: Record<SetupStep, string> = {
  1: "Your wallet is ready",
  2: "Your split is set up",
  3: "Your estimate is saved",
};

/** The hero's line once a step is done: what comes next. */
const DONE_TEXT: Record<SetupStep, string> = {
  1: "Next up: choose how each payment is shared between tax, your goal and spending.",
  2: "Next up: an optional naira tax estimate.",
  3: "Setup is complete. Home shows what you can safely spend.",
};

/** The hero's line before a step is done: the action on this page that leads on (an outside review: a greyed Next needs its reason). */
const TODO_TEXT: Record<SetupStep, string> = {
  1: "Create your wallet below to go on. Your passkey signs it, and there is no seed phrase.",
  2: "Deploy your split below to go on. It sorts every payment into tax, goal and spending pots.",
  3: "Optional. You will find it in the Tax tab after setup.",
};

function Bar({ step, done }: { step: SetupStep; done: boolean }) {
  const last = step === SETUP_STEPS.length;
  const next = last ? "/home" : stepHref((step + 1) as SetupStep);
  const back = step === 1 ? "/setup?steps=1" : stepHref((step - 1) as SetupStep);
  return (
    <nav className="setup-strip" aria-label="Setup steps">
      <section className="card-hero setup-hero">
        <span className="setup-top">
          <span className="setup-chip">
            Step {step} of {SETUP_STEPS.length}
          </span>
          <span className="setup-bars" aria-hidden="true">
            {SETUP_STEPS.map((s, i) => (
              <i key={s.href} className={i + 1 < step || (i + 1 === step && done) ? "full" : i + 1 === step ? "half" : ""} />
            ))}
          </span>
        </span>
        <span className="setup-icon" aria-hidden="true">
          <Icon id={done ? "i-check" : STEP_ICON[step]} />
        </span>
        <p className="setup-title">{done ? DONE_TITLE[step] : SETUP_STEPS[step - 1].title}</p>
        <p className="setup-line" aria-live="polite">
          {done ? DONE_TEXT[step] : TODO_TEXT[step]}
        </p>
        {/* For screen readers on a phone; on a laptop the hero is a side panel and shows the steps. */}
        <ol className="setup-steps">
          {SETUP_STEPS.map((s, i) => {
            const n = i + 1;
            const state = n < step ? "before" : n === step ? (done ? "done" : "now") : "after";
            return (
              <li key={s.href} className={state} aria-current={n === step ? "step" : undefined}>
                <span className="setup-mark">{state === "done" ? "✓" : n}</span>
                {s.title}
                {state === "done" ? <span className="setup-sr"> (done)</span> : null}
              </li>
            );
          })}
        </ol>
      </section>
      {/* Floats at the bottom of the screen (globals.css); inside the nav, as it is this nav's way back and on. */}
      <div className="setup-foot">
        <a className="setup-back" href={back}>
          <Icon id="i-back" className="ic-sm" />
          <span className="setup-back-label">Back</span>
        </a>
        {done ? (
          <a className="btn btn-green setup-next" href={next}>
            {last ? "Finish" : "Next"}
          </a>
        ) : last ? (
          <a className="btn setup-skip" href="/home">
            Skip for now
          </a>
        ) : (
          <button type="button" className="btn btn-green setup-next" disabled>
            Next
          </button>
        )}
      </div>
    </nav>
  );
}
