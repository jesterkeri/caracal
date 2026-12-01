"use client";

// Drawn pieces of the Claude Design mockup (design/site/home.html scripts: shp, heroPath and drawHero, drawWavy, the
// greeting icons and the peeking caracal), as React components. Decoration only: no words a page relies on live here,
// so a page's text stays in the page (its tests read the page function's own output).

import { useEffect, useRef, useSyncExternalStore } from "react";
import { CARACAL_ART } from "./caracal-art";

/** An icon from the design sprite. */
export const Ic = ({ id, cls = "i-sm" }: { id: string; cls?: string }) => (
  <svg className={cls} aria-hidden="true">
    <use href={`#${id}`} />
  </svg>
);

/** An M3 Expressive shape (cookie, clover, sunny) behind an icon: the mockup's shp(). */
export const Shape = ({ shape, icon, cls = "" }: { shape: string; icon: string; cls?: string }) => (
  <span className={`shape ${cls}`.trim()}>
    <svg className="bg" viewBox="0 0 48 48" aria-hidden="true">
      <use href={`#${shape}`} />
    </svg>
    <Ic id={icon} />
  </span>
);

/** The hero surface: a rounded rectangle with a filleted notch around the How? button (button centre 34px in from the corner). */
export function heroPath(w: number, h: number, R = 32, RN = 41, F = 18): string {
  const cx = w - 34,
    cy = h - 34,
    k = RN + F;
  const fx = cx - Math.sqrt(k * k - (h - F - cy) ** 2);
  const fy = cy - Math.sqrt(k * k - (w - F - cx) ** 2);
  const t2 = [w - F + (F * (cx - (w - F))) / k, fy + (F * (cy - fy)) / k];
  const t1 = [fx + (F * (cx - fx)) / k, h - F + (F * (cy - (h - F))) / k];
  const f = (n: number) => n.toFixed(2);
  return (
    `M${R} 0H${f(w - R)}A${R} ${R} 0 0 1 ${f(w)} ${R}V${f(fy)}A${F} ${F} 0 0 1 ${f(t2[0]!)} ${f(t2[1]!)}` +
    `A${RN} ${RN} 0 0 0 ${f(t1[0]!)} ${f(t1[1]!)}A${F} ${F} 0 0 1 ${f(fx)} ${f(h)}H${R}A${R} ${R} 0 0 1 0 ${f(h - R)}V${R}A${R} ${R} 0 0 1 ${R} 0Z`
  );
}

/** The hero's green notched background with its soft rings, sized to the .hero it sits in (the mockup's drawHero). */
export function HeroBg({ notch = true }: { notch?: boolean }) {
  const ref = useRef<SVGSVGElement>(null);
  useEffect(() => {
    const svg = ref.current;
    const hero = svg?.parentElement;
    if (!svg || !hero) return;
    const draw = () => {
      const w = hero.offsetWidth,
        h = hero.offsetHeight;
      if (!w || !h) return;
      const d = notch ? heroPath(w, h) : `M32 0H${w - 32}A32 32 0 0 1 ${w} 32V${h - 32}A32 32 0 0 1 ${w - 32} ${h}H32A32 32 0 0 1 0 ${h - 32}V32A32 32 0 0 1 32 0Z`;
      const cx = w - 34,
        cy = h - 34;
      const rings = [110, 170, 230, 290, 350, 410, 470].map((r) => `<circle cx="${cx}" cy="${cy}" r="${r}"/>`).join("");
      svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
      svg.innerHTML = `<defs><clipPath id="hero-clip"><path d="${d}"/></clipPath><filter id="hero-soft" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="9"/></filter>
      <linearGradient id="hero-fill" x1="0" y1="0" x2="1" y2="1"><stop offset="0" style="stop-color:var(--hero-hi)"/><stop offset="0.5" style="stop-color:var(--color-green)"/><stop offset="1" style="stop-color:var(--hero-lo)"/></linearGradient></defs>
      <path d="${d}" fill="url(#hero-fill)"/>
      <g clip-path="url(#hero-clip)"><g filter="url(#hero-soft)" fill="none" stroke="#fff" stroke-opacity="0.075" stroke-width="22">${rings}</g></g>
      <path d="${d}" fill="none" stroke="#fff" stroke-opacity="0.14" stroke-width="1.5" clip-path="url(#hero-clip)"/>`;
    };
    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(hero);
    return () => ro.disconnect();
  }, [notch]);
  return <svg className="hero-bg" aria-hidden="true" ref={ref} />;
}

let wvId = 0;
/** M3 Expressive wavy progress (the mockup's drawWavy): a sine wave up to `p` (0 to 1), a handle, then the flat track. */
export function Wavy({ p }: { p: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const id = `wv${++wvId}`;
    const draw = () => {
      const w = el.clientWidth;
      if (!w) return;
      const H = 28,
        mid = H / 2,
        LAMBDA = 26,
        A = 4.2,
        GAP = 6,
        THUMB_W = 4,
        THUMB_H = 24;
      const q = Math.max(0, Math.min(1, Number.isFinite(p) ? p : 0));
      const X = Math.min(w - THUMB_W / 2, Math.max(THUMB_W / 2, w * q));
      const waveEnd = X - THUMB_W / 2 - GAP,
        trackStart = X + THUMB_W / 2 + GAP;
      let wave = "";
      if (waveEnd > 6) for (let x = 2 - LAMBDA; x <= waveEnd + LAMBDA; x += 1) wave += (wave ? "L" : "M") + x.toFixed(1) + " " + (mid + A * Math.sin((2 * Math.PI * x) / LAMBDA)).toFixed(2);
      el.innerHTML = `<svg viewBox="0 0 ${w} ${H}" preserveAspectRatio="none" style="height:${H}px">
        <defs><clipPath id="${id}"><rect x="0" y="0" width="${Math.max(0, waveEnd)}" height="${H}"/></clipPath></defs>
        ${wave ? `<g clip-path="url(#${id})"><path class="wv-fill" d="${wave}"/></g>` : ""}
        <rect class="wv-thumb" x="${(X - THUMB_W / 2).toFixed(1)}" y="${(mid - THUMB_H / 2).toFixed(1)}" width="${THUMB_W}" height="${THUMB_H}" rx="${THUMB_W / 2}"/>
        ${trackStart < w - 2 ? `<line class="wv-track" x1="${trackStart.toFixed(1)}" y1="${mid}" x2="${w - 2}" y2="${mid}"/>` : ""}
      </svg>`;
    };
    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(el);
    return () => ro.disconnect();
  }, [p]);
  return <span className="wavy" aria-hidden="true" ref={ref} />;
}

export type DayPart = "morning" | "afternoon" | "evening";

/** Which part of the day a greeting names ("Good evening" is evening). */
export const dayPartOf = (greeting: string | null): DayPart => (greeting && /morning/i.test(greeting) ? "morning" : greeting && /evening/i.test(greeting) ? "evening" : "afternoon");

const ray = (cx: number, cy: number, a: number, r1: number, r2: number, cls = "sun-ray") => {
  const t = (a * Math.PI) / 180;
  return `<line class="${cls}" x1="${(cx + r1 * Math.cos(t)).toFixed(2)}" y1="${(cy + r1 * Math.sin(t)).toFixed(2)}" x2="${(cx + r2 * Math.cos(t)).toFixed(2)}" y2="${(cy + r2 * Math.sin(t)).toFixed(2)}"/>`;
};
const GREET_ICONS: Record<DayPart, string> = {
  morning: `<svg viewBox="0 0 24 24" class="gi gi-morning"><defs><clipPath id="gi-hz"><rect x="0" y="0" width="24" height="16.4"/></clipPath></defs><g class="rise"><g clip-path="url(#gi-hz)"><circle class="sun-core" cx="12" cy="17" r="5.4"/></g><g class="rays">${[-160, -130, -100, -80, -50, -20].map((a) => ray(12, 17, a, 7.6, 9.8)).join("")}</g></g><line class="horizon" x1="2.2" y1="17" x2="21.8" y2="17"/><line class="horizon soft" x1="6.5" y1="20.4" x2="17.5" y2="20.4"/></svg>`,
  afternoon: `<svg viewBox="0 0 24 24" class="gi gi-afternoon"><circle class="sun-halo" cx="12" cy="12" r="7"/><g class="rays">${[0, 45, 90, 135, 180, 225, 270, 315].map((a) => ray(12, 12, a, 8.6, 11.2)).join("")}${[22.5, 67.5, 112.5, 157.5, 202.5, 247.5, 292.5, 337.5].map((a) => ray(12, 12, a, 8.9, 9.9, "sun-ray short")).join("")}</g><circle class="sun-core" cx="12" cy="12" r="4.8"/></svg>`,
  evening: `<svg viewBox="0 0 24 24" class="gi gi-evening"><path class="moon" d="M14.6 3.2a8.8 8.8 0 1 0 6.2 14.2A7.2 7.2 0 0 1 14.6 3.2z"/><path class="star s1" d="M19 2.4l.6 1.6 1.6.6-1.6.6-.6 1.6-.6-1.6-1.6-.6 1.6-.6z"/><path class="star s2" d="M21.2 9.4l.35.95.95.35-.95.35-.35.95-.35-.95-.95-.35.95-.35z"/><circle class="star s3" cx="15.6" cy="1.9" r="0.7"/></svg>`,
};

/** The sunrise, sun or moon beside the greeting. */
export const GreetIcon = ({ part }: { part: DayPart }) => <span className="greet-icon" aria-hidden="true" dangerouslySetInnerHTML={{ __html: GREET_ICONS[part] }} />;

/** The caracal peeking over the hero card: head behind, paws in front. Sleepy in the evening, yawning in the morning; droops when there is nothing yet. */
export function PeekingCat({ part, droop = false }: { part: DayPart; droop?: boolean }) {
  return (
    <>
      <div className={`cat ${droop ? "droop" : ""} t-${part}`} aria-hidden="true" dangerouslySetInnerHTML={{ __html: CARACAL_ART.CAT }} />
      <div className={`cat-paws ${droop ? "droop" : ""}`} aria-hidden="true" dangerouslySetInnerHTML={{ __html: CARACAL_ART.PAWS }} />
    </>
  );
}

/** "Thursday, 26 November" for a YYYY-MM-DD day (the page-head date). */
export function longDay(day: string): string {
  const d = new Date(`${day}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return "";
  const wd = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][d.getUTCDay()];
  const mo = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"][d.getUTCMonth()];
  return `${wd}, ${d.getUTCDate()} ${mo}`;
}

/** The design's wide layout (1024px and up). Server and first paint count as narrow. */
const WIDE = "(min-width: 1024px)";
const onWide = (f: () => void) => {
  const m = window.matchMedia(WIDE);
  m.addEventListener("change", f);
  return () => m.removeEventListener("change", f);
};
export const useWide = () => useSyncExternalStore(onWide, () => window.matchMedia(WIDE).matches, () => false);

/** Each month's amount as text, in a list a tap or a key opens: a chart's tips show only on mouse hover, so they cannot be
 *  the only place a figure is on screen (Codex design R2, adversary p24). Used under Home's and Earnings' charts. */
export function MonthList({ label, rows }: { label: string; rows: { key: string; month: string; words: string; note?: string }[] }) {
  return (
    <details className="mo-months">
      <summary>
        <span>Each month</span>
        <span className="mo-chev" aria-hidden="true">
          <Ic id="i-chev" />
        </span>
      </summary>
      <div className="mo-rcpt months-list num" role="table" aria-label={label}>
        {rows.map((r) => (
          <div key={r.key} className="rr" role="row">
            <span className="lt" role="cell">
              <b>{r.month}</b>
              {r.note && <span>{r.note}</span>}
            </span>
            <span className="v" role="cell">
              {r.words}
            </span>
          </div>
        ))}
      </div>
    </details>
  );
}

/** The body a WideToggle opens: inert while closed on a narrow screen (clipped to nothing there), never on the wide layout, which draws it open. */
export function WideBody({ className, id, open, children }: { className: string; id: string; open: boolean; children: React.ReactNode }) {
  const wide = useWide();
  return (
    <div className={className} id={id} inert={!open && !wide}>
      {children}
    </div>
  );
}

/** A toggle whose content the wide layout always draws open (and which then takes no pointer): there it says expanded and leaves the tab order. */
export function WideToggle({ className, controls, open, onToggle, children }: { className: string; controls: string; open: boolean; onToggle: () => void; children: React.ReactNode }) {
  const wide = useWide();
  return (
    <button className={className} type="button" aria-expanded={open || wide} aria-controls={controls} tabIndex={wide ? -1 : undefined} onClick={onToggle}>
      {children}
    </button>
  );
}
