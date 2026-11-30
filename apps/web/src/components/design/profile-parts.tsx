"use client";

// Drawn pieces of the Claude Design mockup's Profile (design/site/profile.html script): the avatar's cookie shape that
// squeezes into a clover while pressed, and the caracal that peeks over the account card (time of day, blinks, tap to pet).
// Decoration only: the page keeps every word.

import { useEffect, useRef, useState } from "react";
import { CARACAL_ART } from "./caracal-art";
import type { DayPart } from "./parts";

const pts = (n: number, R: number, a: number, rot = 0, M = 96): [number, number][] =>
  Array.from({ length: M }, (_, k) => {
    const t = (2 * Math.PI * k) / M;
    const r = R + a * Math.cos(n * (t + rot));
    return [24 + r * Math.cos(t), 24 + r * Math.sin(t)];
  });
const toD = (A: [number, number][], B: [number, number][], k: number) => A.map((p, j) => (j ? "L" : "M") + (p[0] + (B[j]![0] - p[0]) * k).toFixed(2) + " " + (p[1] + (B[j]![1] - p[1]) * k).toFixed(2)).join("") + "Z";
const COOKIE = pts(9, 21.5, 1.6);
const CLOVER = pts(4, 19.5, 3.6, Math.PI / 4);

/** The account avatar: a brown cookie with the initials (children) on it; pressing it squeezes it into a clover. */
export function ProfileAvatar({ children }: { children: React.ReactNode }) {
  const path = useRef<SVGPathElement>(null);
  const k = useRef(0);
  const raf = useRef(0);
  const morph = (to: number) => {
    cancelAnimationFrame(raf.current);
    const el = path.current;
    if (!el) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      k.current = to;
      el.setAttribute("d", toD(COOKIE, CLOVER, to));
      return;
    }
    const from = k.current;
    const t0 = performance.now();
    const step = (now: number) => {
      const x = Math.min(1, Math.max(0, now - t0) / 320);
      k.current = from + (to - from) * (1 - Math.pow(1 - x, 3));
      el.setAttribute("d", toD(COOKIE, CLOVER, k.current));
      if (x < 1) raf.current = requestAnimationFrame(step);
    };
    raf.current = requestAnimationFrame(step);
  };
  useEffect(() => () => cancelAnimationFrame(raf.current), []);
  return (
    <span className="me-av" aria-hidden="true" onPointerDown={() => morph(1)} onPointerUp={() => morph(0)} onPointerLeave={() => morph(0)} onPointerCancel={() => morph(0)}>
      <svg viewBox="0 0 48 48">
        <path ref={path} d={toD(COOKIE, COOKIE, 0)} />
      </svg>
      <b>{children}</b>
    </span>
  );
}

/** The caracal peeking over the account card (kind fiddle) or working a calculator over the Tax hero (kind calc), its paws fiddling (the paws are the sibling after the card: FiddlePaws). */
export function ProfileCat({ kind = "fiddle" }: { kind?: "fiddle" | "calc" }) {
  const [part, setPart] = useState<DayPart>("afternoon");
  const [blink, setBlink] = useState(false);
  const [pet, setPet] = useState(false);
  useEffect(() => {
    const h = new Date().getHours();
    const evening = h >= 17;
    const first = setTimeout(() => setPart(h >= 5 && h < 12 ? "morning" : h < 17 ? "afternoon" : "evening"), 0);
    let t: ReturnType<typeof setTimeout>;
    const life = () => {
      t = setTimeout(() => {
        if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches && !document.hidden && !evening) {
          setBlink(true);
          setTimeout(() => setBlink(false), 180);
        }
        life();
      }, 3500 + Math.random() * 4000);
    };
    life();
    return () => {
      clearTimeout(first);
      clearTimeout(t);
    };
  }, []);
  return (
    <div
      className={`cat ${kind} t-${part}${blink ? " blink" : ""}${pet ? " pet" : ""}`}
      aria-hidden="true"
      onClick={() => {
        setPet(false);
        requestAnimationFrame(() => {
          setPet(true);
          setTimeout(() => setPet(false), 900);
        });
      }}
      dangerouslySetInnerHTML={{ __html: CARACAL_ART.CAT }}
    />
  );
}

export const FiddlePaws = () => <div className="cat-paws fiddle" aria-hidden="true" dangerouslySetInnerHTML={{ __html: CARACAL_ART.FIDDLE_PAWS }} />;

/** The Tax page's paws: the caracal's calculator (the sibling after the hero). */
export const CalcPaws = () => <div className="cat-paws calc" aria-hidden="true" dangerouslySetInnerHTML={{ __html: CARACAL_ART.CALC_PAWS }} />;
