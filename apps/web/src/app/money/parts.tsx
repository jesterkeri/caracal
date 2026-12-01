"use client";

// Small pieces the Money tabs share (design/site/money.html: card(), secH(), msg(), skList()).

import { useSyncExternalStore, type ReactNode } from "react";
import { Icon, type IconId } from "@/components/icons";
import { Naira } from "@/components/ui";
import { koboText, rateText, unitsText } from "@/lib/money/format";
import { unitsToKobo } from "@/lib/money/math";

/** Naira from kobo, drawn sign. */
export const N = ({ kobo }: { kobo: bigint }) => <Naira text={koboText(kobo)} />;
/** A CBN rate in naira per USD, as CBN wrote it (adversary d28). */
export const R = ({ rate }: { rate: string }) => <Naira text={rateText(rate)} />;
/** "12.30 USDC". */
export const U = ({ units }: { units: bigint }) => <>{unitsText(units)} USDC</>;
/** Kobo at a rate, or zero when it cannot be read (only used once the rate was checked). */
export const kobo = (units: bigint, rate: string) => unitsToKobo(units, rate) ?? BigInt(0);

/** A big number with its two decimals raised (the hero type). */
export function Big({ text, naira = false }: { text: string; naira?: boolean }) {
  const [i, d] = text.split(".");
  return (
    <span className="nw">
      {naira && (
        <>
          <span className="ngn" aria-hidden="true">
            N
          </span>
          <span className="sr-only">₦</span>
        </>
      )}
      {i}
      <span className="dec">.{d}</span>
    </span>
  );
}

/** One card of the stack: a one-line head that opens to its list. One open at a time. `cls` is the card's tint and `shape` the M3 shape behind its icon. */
export function StackCard(p: { id: string; open: string | null; onToggle: (id: string) => void; icon: IconId; name: ReactNode; sub: ReactNode; amt: ReactNode; children: ReactNode; cls?: string; shape?: string }) {
  const on = p.open === p.id;
  return (
    <section className={`ms-card ${p.cls ?? ""}`.trim()} data-open={on} aria-labelledby={`msh-${p.id}`}>
      <button className="ms-head sl" type="button" id={`msh-${p.id}`} aria-expanded={on} aria-controls={`msb-${p.id}`} onClick={() => p.onToggle(p.id)}>
        <span className={`ms-ic ${p.shape ?? ""}`.trim()} aria-hidden="true">
          <Icon id={p.icon} className="i-sm" />
        </span>
        <span className="lt">
          <b>{p.name}</b>
          <span className="ms-sub">{p.sub}</span>
        </span>
        <span className="ms-amt num">{p.amt}</span>
      </button>
      <div className="ms-body" id={`msb-${p.id}`}>
        <div>{p.children}</div>
      </div>
    </section>
  );
}

export function SecH({ id, title, count, act }: { id: string; title: string; count?: number; act?: ReactNode }) {
  return (
    <div className="mo-sec-h">
      <h2>
        <span id={id}>{title}</span>
        {count !== undefined && <span className="count num">{count}</span>}
      </h2>
      {act}
    </div>
  );
}

/** A centred message (empty or failed), as the design's msg(): a shape, a heading, a line and an optional action. */
export function Msg({ icon, h, p, act }: { icon: IconId; h: string; p: string; act?: ReactNode }) {
  return (
    <div className="iv-msg">
      <span className={icon === "i-alert" ? "fail-shape" : "done-shape soft"} aria-hidden="true">
        <Icon id={icon} className="i" />
      </span>
      <h2>{h}</h2>
      <p>{p}</p>
      {act}
    </div>
  );
}

export function SkList({ n = 3 }: { n?: number }) {
  return (
    <>
      <ul className="list" aria-busy="true">
        {Array.from({ length: n }, (_, k) => (
          <li key={k}>
            <span className="li mo-li">
              <span className="lic sk-c" />
              <span className="lt">
                <b>
                  <span className="sk" style={{ width: "55%" }}>
                    .
                  </span>
                </b>
                <span>
                  <span className="sk" style={{ width: "35%" }}>
                    .
                  </span>
                </span>
              </span>
              <span className="mo-end">
                <b>
                  <span className="sk" style={{ width: 70 }}>
                    .
                  </span>
                </b>
              </span>
            </span>
          </li>
        ))}
      </ul>
      <span className="sr-only" role="status">
        Loading
      </span>
    </>
  );
}

/** A radio group of chips, arrow keys move inside it. */
export function Chips<T extends string>({ label, value, options, onChange, labelledBy, cls = "qchips" }: { label?: string; labelledBy?: string; value: T; options: [T, string][]; onChange: (v: T) => void; cls?: string }) {
  return (
    <div
      className={cls}
      role="radiogroup"
      aria-label={label}
      aria-labelledby={labelledBy}
      onKeyDown={(e) => {
        const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
        if (!d) return;
        e.preventDefault();
        const i = options.findIndex(([k]) => k === value);
        const next = options[(i + d + options.length) % options.length]![0];
        onChange(next);
        const el = (e.currentTarget as HTMLElement).querySelector<HTMLElement>(`[data-v="${CSS.escape(next)}"]`);
        el?.focus();
      }}
    >
      {options.map(([k, l]) => (
        <button key={k} type="button" role="radio" className="dchip sl" data-v={k} aria-checked={k === value} tabIndex={k === value ? 0 : -1} onClick={() => onChange(k)}>
          {l}
        </button>
      ))}
    </div>
  );
}

/** The wide layout (money.css, 1024px and up) shows a fold's body open whatever its toggle says. Server and first paint: narrow. */
const WIDE = "(min-width: 1024px)";
const onWide = (f: () => void) => {
  const m = window.matchMedia(WIDE);
  m.addEventListener("change", f);
  return () => m.removeEventListener("change", f);
};

/** A fold's body: inert while folded (adversary p1), except where the wide layout draws it open, so what shows is never hidden from screen readers or the keyboard. */
const useWide = () => useSyncExternalStore(onWide, () => window.matchMedia(WIDE).matches, () => false);

export function FoldBody({ id, open, children }: { id: string; open: boolean; children: ReactNode }) {
  const wide = useWide();
  return (
    <div className="mo-fold-b" id={id} inert={!open && !wide}>
      {children}
    </div>
  );
}

/** A fold's toggle: where the wide layout draws the body open (and the toggle takes no pointer), it says expanded and leaves the tab order. */
export function FoldHead({ controls, open, onToggle, children }: { controls: string; open: boolean; onToggle: () => void; children: ReactNode }) {
  const wide = useWide();
  return (
    <button className="mo-fold-h sl" type="button" aria-expanded={open || wide} aria-controls={controls} tabIndex={wide ? -1 : undefined} onClick={onToggle}>
      {children}
    </button>
  );
}
