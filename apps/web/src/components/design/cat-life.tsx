"use client";

// The caracal's life, ported from the design's caracal-eggs.js and the page scripts (home.html lifeLoop, pointermove, click).
// Display only. It never renders anything: it finds the cat (.cat) in the page and toggles the classes the design CSS
// already animates. The cat is aria-hidden decoration, so nothing here changes what a person reads or does.
//   1. Idle life: now and then it blinks or flicks an ear (not asleep, not with the tab hidden).
//   2. The eyes follow a mouse pointer (fine pointers only).
//   3. A tap pets it: a head wiggle, blushing cheeks and, over a card, three little hearts.
//   4. Four quick pets flick the ear tufts one by one, then a slow blink.
//   5. The page intro: the design's entrance (head rises, paws pop in) runs once per page.
// Every part is off under prefers-reduced-motion, except that four pets then give a held blink instead of the tuft flick.

import { useEffect } from "react";
import { usePathname } from "next/navigation";

/** The design's body.intro class lasts this long after a page opens (home.html 1600 ms, the others 1400 ms). */
const INTRO_MS = 1600;

const firstCat = (): HTMLElement | null => document.querySelector<HTMLElement>(".cat");

/** Restart a one-shot class so a second tap plays the animation again. */
function restart(el: HTMLElement, cls: string) {
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
}

export function CatLife() {
  const path = usePathname();

  // The page intro. The server paints body.intro, so the entrance already runs; here it ends, and a tab change replays it.
  useEffect(() => {
    const b = document.body;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      b.classList.remove("intro");
      return;
    }
    b.classList.add("intro");
    const t = setTimeout(() => b.classList.remove("intro"), INTRO_MS);
    return () => clearTimeout(t);
  }, [path]);

  useEffect(() => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
    const fine = window.matchMedia("(hover: hover) and (pointer: fine)");
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const later = (fn: () => void, ms: number) => {
      const t = setTimeout(() => {
        timers.delete(t);
        fn();
      }, ms);
      timers.add(t);
    };

    // 1. idle life
    let alive = true;
    const life = () =>
      later(() => {
        if (!alive) return;
        const cat = firstCat();
        if (cat && !reduce.matches && !document.hidden && !cat.classList.contains("t-evening")) {
          if (Math.random() < 0.6) {
            cat.classList.add("blink");
            later(() => cat.classList.remove("blink"), 180);
          } else if (!cat.classList.contains("droop")) {
            const ear = cat.querySelectorAll(".ear-g")[Math.random() < 0.5 ? 0 : 1];
            if (ear) {
              ear.classList.add("flick");
              later(() => ear.classList.remove("flick"), 650);
            }
          }
        }
        life();
      }, 3500 + Math.random() * 5000);
    life();

    // 2. the eyes follow the pointer
    let frame = 0;
    const onMove = (e: PointerEvent) => {
      if (!fine.matches || reduce.matches || frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const c = firstCat();
        if (!c || c.classList.contains("t-evening")) return;
        const r = c.getBoundingClientRect();
        const dx = e.clientX - (r.left + r.width / 2);
        const dy = e.clientY - (r.top + r.height * 0.78);
        const d = Math.hypot(dx, dy) || 1;
        const m = Math.min(2.6, d / 60);
        c.style.setProperty("--lx", `${((dx / d) * m).toFixed(2)}px`);
        c.style.setProperty("--ly", `${((dy / d) * m).toFixed(2)}px`);
      });
    };

    // 3 and 4. pet it, and four quick pets flick the tufts
    let taps: number[] = [];
    const onClick = (e: MouseEvent) => {
      const target = e.target instanceof Element ? e.target : null;
      const cat = target?.closest<HTMLElement>(".cat");
      if (!cat) return;
      restart(cat, "pet");
      later(() => cat.classList.remove("pet"), 900);
      const now = performance.now();
      taps = taps.filter((t) => now - t < 1600);
      taps.push(now);
      if (!reduce.matches) {
        // hearts rise from the cat's head inside its nearest positioned parent
        const wrap = cat.offsetParent as HTMLElement | null;
        if (wrap && wrap !== document.body) {
          const r = cat.getBoundingClientRect();
          const w = wrap.getBoundingClientRect();
          for (let i = 0; i < 3; i++) {
            const heart = document.createElement("span");
            heart.className = "heart";
            heart.setAttribute("aria-hidden", "true");
            heart.textContent = "♥";
            heart.style.left = `${r.left - w.left + r.width * (0.3 + i * 0.2)}px`;
            heart.style.top = `${r.top - w.top + 6}px`;
            heart.style.animationDelay = `${i * 120}ms`;
            wrap.appendChild(heart);
            later(() => heart.remove(), 1500);
          }
        }
      }
      if (taps.length < 4 || cat.classList.contains("tufts")) return;
      taps = [];
      if (reduce.matches) {
        cat.classList.add("rm-blink");
        later(() => cat.classList.remove("rm-blink"), 1100);
        return;
      }
      cat.classList.add("tufts");
      later(() => {
        cat.classList.remove("tufts");
        cat.classList.add("slowblink");
      }, 760);
      later(() => cat.classList.remove("slowblink"), 760 + 1500);
    };

    document.addEventListener("pointermove", onMove, { passive: true });
    document.addEventListener("click", onClick);
    return () => {
      alive = false;
      cancelAnimationFrame(frame);
      document.removeEventListener("pointermove", onMove);
      document.removeEventListener("click", onClick);
      timers.forEach(clearTimeout);
      document.querySelectorAll(".heart").forEach((h) => h.remove());
    };
  }, []);

  return null;
}
