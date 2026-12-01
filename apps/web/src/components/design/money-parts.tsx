"use client";

// The Money caracal (design/site/money.html catHTML() and pawsHTML()): it holds a savings jar and flicks a coin into it.
// Decoration only: no words a page relies on live here. The cashout page's cat is the same kind of piece (CASH_PAWS).

import { useGreeting } from "@/lib/money/use-today";
import { CARACAL_ART } from "./caracal-art";
import { dayPartOf } from "./parts";

/** The head behind the tab bar, eyes down at the jar. */
export function MoneyCat() {
  const part = dayPartOf(useGreeting());
  return <div className={`cat jar t-${part}`} id="cat" aria-hidden="true" dangerouslySetInnerHTML={{ __html: CARACAL_ART.CAT }} />;
}

/** The paws and the jar, in front of the tab bar. */
export function MoneyPaws() {
  return <div className="cat-paws jar" aria-hidden="true" dangerouslySetInnerHTML={{ __html: CARACAL_ART.JAR_PAWS }} />;
}

const HAPPY = `<g class="happy"><path class="kx-lid" d="M44 101 Q54 91 64 101"/><path class="kx-lid" d="M86 101 Q96 91 106 101"/></g>`;

/** Cash out's caracal (design/site/cashout.html catHTML() and dressCat()): counting notes over the hero, happy once it is done. */
export function CashCat({ joy = false }: { joy?: boolean }) {
  const cat = CARACAL_ART.CAT.replace(/<\/g><\/svg>$/, `${HAPPY}</g></svg>`);
  return (
    <>
      <div className={`cat co-cat count ${joy ? "joy" : ""}`.trim()} id="cat" aria-hidden="true" dangerouslySetInnerHTML={{ __html: cat }} />
      <div className="cat-paws count" id="paws" aria-hidden="true" dangerouslySetInnerHTML={{ __html: CARACAL_ART.CASH_PAWS }} />
    </>
  );
}

/** The round back arrow beside the page title (a component of its own, so the page's own links stay the ones a test counts). */
export function CashBack() {
  return (
    <a className="ib sl co-back" href="/money#spending" aria-label="Back to Money">
      <svg className="i-sm" aria-hidden="true">
        <use href="#i-back" />
      </svg>
    </a>
  );
}
