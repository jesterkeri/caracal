"use client";

// Small pieces the Money tabs share (design/site/money.html: card(), secH(), msg(), skList()).

import type { ReactNode } from "react";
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

/** One card of the stack: a one-line head that opens to its list. One open at a time. */
export function StackCard(p: { id: string; open: string | null; onToggle: (id: string) => void; icon: IconId; name: ReactNode; sub: ReactNode; amt: ReactNode; children: ReactNode }) {
  const on = p.open === p.id;
  return (
    <section className="ms-card" data-open={on} aria-labelledby={`msh-${p.id}`}>
      <button className="ms-head" type="button" id={`msh-${p.id}`} aria-expanded={on} aria-controls={`msb-${p.id}`} onClick={() => p.onToggle(p.id)}>
        <span className="ms-ic" aria-hidden="true">
          <Icon id={p.icon} className="ic-sm" />
        </span>
        <span className="mo-lt">
          <b>{p.name}</b>
          <span>{p.sub}</span>
        </span>
        <span className="ms-amt num">{p.amt}</span>
      </button>
      <div className="ms-body" id={`msb-${p.id}`}>
        <div>
          <div className="ms-in">{p.children}</div>
        </div>
      </div>
    </section>
  );
}

export function SecH({ id, title, count, act }: { id: string; title: string; count?: number; act?: ReactNode }) {
  return (
    <div className="mo-sec-h">
      <h2 className="h2" id={id}>
        {title}
        {count !== undefined && <span className="mo-count num">{count}</span>}
      </h2>
      {act}
    </div>
  );
}

/** A centred message (empty or failed). */
export function Msg({ icon, h, p, act }: { icon: IconId; h: string; p: string; act?: ReactNode }) {
  return (
    <div className="mo-msg">
      <span className="mo-msg-ic" aria-hidden="true">
        <Icon id={icon} className="ic" />
      </span>
      <h2 className="h3">{h}</h2>
      <p className="small muted">{p}</p>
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
            <span className="mo-li">
              <span className="mo-lic sk" />
              <span className="mo-lt">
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
export function Chips<T extends string>({ label, value, options, onChange, labelledBy }: { label?: string; labelledBy?: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div
      className="mo-chips"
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
        <button key={k} type="button" role="radio" className="mo-chip" data-v={k} aria-checked={k === value} tabIndex={k === value ? 0 : -1} onClick={() => onChange(k)}>
          {l}
        </button>
      ))}
    </div>
  );
}
