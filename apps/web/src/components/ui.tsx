"use client";

// Shared pieces of the design (design/site/assets/app.css and the page scripts): the drawn naira sign, amounts that
// follow Profile > Show amounts in, the bottom sheet, the snackbar and the morphing loader.

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Icon } from "@/components/icons";

/** Poppins has no naira glyph: the sign is drawn (.ngn) and screen readers get the real character. */
export function Naira({ text }: { text: string }) {
  return (
    <span className="nw">
      <span className="ngn" aria-hidden="true">
        N
      </span>
      <span className="sr-only">₦</span>
      {text}
    </span>
  );
}

/**
 * One amount in both currencies. `first` is shown in the person's chosen currency (naira unless they chose USDC);
 * `swap` shows the other one instead, for the line under a big number. CSS picks, from <html data-cur>.
 */
export function Amt({ ngn, usdc, swap = false }: { ngn: ReactNode; usdc: ReactNode; swap?: boolean }) {
  return swap ? (
    <>
      <span className="p-n">{usdc}</span>
      <span className="p-u">{ngn}</span>
    </>
  ) : (
    <>
      <span className="p-n">{ngn}</span>
      <span className="p-u">{usdc}</span>
    </>
  );
}

/** A bottom sheet on phones, a centred dialog on laptops: a native modal <dialog>, so Escape and the focus trap are the browser's. */
export function Sheet({ open, onClose, title, children, labelledBy }: { open: boolean; onClose: () => void; title?: string; children: ReactNode; labelledBy?: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  const downOutside = useRef(false);
  /** The event landed on the dialog itself, outside its drawn shape: on the backdrop. The shape is the box with its
   *  rounded corners, so the bare patch beside a corner counts as outside (adversary zf1). */
  const outside = (e: { target: EventTarget; clientX: number; clientY: number }) => {
    const d = ref.current;
    if (!d || e.target !== d) return false;
    const r = d.getBoundingClientRect();
    const x = e.clientX;
    const y = e.clientY;
    if (x < r.left || x > r.right || y < r.top || y > r.bottom) return true;
    const cs = getComputedStyle(d);
    // The computed radius is unscaled, the box is not: while the sheet pops in (scale 0.92) the drawn radius is smaller too (zg1).
    const scale = d.offsetWidth > 0 ? r.width / d.offsetWidth : 1;
    const px = (v: string) => (parseFloat(v) || 0) * scale;
    const tl = px(cs.borderTopLeftRadius), tr = px(cs.borderTopRightRadius), br = px(cs.borderBottomRightRadius), bl = px(cs.borderBottomLeftRadius);
    /** In the square of a rounded corner of radius k centred at (cx, cy), but beyond the curve. */
    const off = (k: number, cx: number, cy: number, inSquare: boolean) => k > 0 && inSquare && (x - cx) ** 2 + (y - cy) ** 2 > k * k;
    return (
      off(tl, r.left + tl, r.top + tl, x < r.left + tl && y < r.top + tl) ||
      off(tr, r.right - tr, r.top + tr, x > r.right - tr && y < r.top + tr) ||
      off(br, r.right - br, r.bottom - br, x > r.right - br && y > r.bottom - br) ||
      off(bl, r.left + bl, r.bottom - bl, x < r.left + bl && y > r.bottom - bl)
    );
  };
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal?.();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      className={open ? "sheet open" : "sheet"}
      aria-labelledby={labelledBy ?? (title ? "sheet-h" : undefined)}
      onClose={onClose}
      onPointerDown={(e) => {
        downOutside.current = outside(e);
      }}
      onPointerCancel={() => {
        downOutside.current = false;
      }}
      onClick={(e) => {
        // A click on the backdrop closes it. The dialog element is the white sheet itself, padding included, so a click
        // counts only when it lands outside its box (zd3) and the press also began outside it: a drag that starts in the
        // sheet and ends on the page is not a backdrop click (ze1), and a keyboard click has no press at all.
        const began = downOutside.current;
        downOutside.current = false;
        if (began && outside(e)) onClose();
      }}
    >
      {open && (
        <div className="sheet-in">
          <span className="grabber" aria-hidden="true" />
          {title !== undefined && (
            <div className="sheet-h">
              <h2 id="sheet-h" className="h2">
                {title}
              </h2>
              <button className="sheet-x" type="button" aria-label="Close" onClick={onClose}>
                <Icon id="i-x" className="ic-sm" />
              </button>
            </div>
          )}
          {children}
        </div>
      )}
    </dialog>
  );
}

/** The snackbar: one message at a time, read out politely, gone after about 4 seconds. */
export function useToast(): [ReactNode, (text: string) => void] {
  const [text, setText] = useState<string | null>(null);
  const [shown, setShown] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toast = useCallback((t: string) => {
    if (timer.current) clearTimeout(timer.current);
    setText(t);
    setShown(true);
    timer.current = setTimeout(() => setShown(false), 3800);
  }, []);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  const node = (
    <div className={`snackbar ${shown ? "show" : ""}`} role="status" aria-live="polite">
      {text}
    </div>
  );
  return [node, toast];
}

/** The M3 morphing loader used for loading and passkey waits (a shape that turns; still under reduced motion). */
export function Loader() {
  return (
    <span className="m3-loader" aria-hidden="true">
      <svg viewBox="0 0 48 48">
        <path d="M24 4c3 0 4 3 6.5 4s5.5-.5 7.5 1.5 0 5 1.5 7.5S44 20.5 44 24s-3 4-4 6.5.5 5.5-1.5 7.5-5 0-7.5 1.5S27.5 44 24 44s-4-3-6.5-4-5.5.5-7.5-1.5 0-5-1.5-7.5S4 27.5 4 24s3-4 4-6.5-.5-5.5 1.5-7.5 5 0 7.5-1.5S20.5 4 24 4z" />
      </svg>
    </span>
  );
}

/** Profile > Show amounts in, read from <html data-cur> (set before paint) and kept in step with other tabs. */
export function useDisplayCurrency(): ["ngn" | "usdc", (c: "ngn" | "usdc") => void] {
  const [cur, setCur] = useState<"ngn" | "usdc">("ngn");
  useEffect(() => {
    const read = () => setCur(document.documentElement.dataset.cur === "usdc" ? "usdc" : "ngn");
    read();
    const onStorage = (e: StorageEvent) => {
      if (e.key !== "caracal-cur") return;
      if (e.newValue === "usdc") document.documentElement.dataset.cur = "usdc";
      else delete document.documentElement.dataset.cur;
      read();
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);
  const set = useCallback((c: "ngn" | "usdc") => {
    if (c === "usdc") document.documentElement.dataset.cur = "usdc";
    else delete document.documentElement.dataset.cur;
    try {
      localStorage.setItem("caracal-cur", c);
    } catch {
      // A per-device convenience: if this browser will not keep it, it lasts until the page is left.
    }
    setCur(c);
  }, []);
  return [cur, set];
}

export type Theme = "light" | "dark" | "system";

/** Profile > Appearance: light, dark, or follow the system (Auto). Saved as the design's prefs.js saves it; <html data-theme> gets light or dark. */
export function useTheme(): [Theme, (t: Theme) => void] {
  const [theme, setThemeState] = useState<Theme>("light");
  useEffect(() => {
    const read = () => {
      let t: Theme = "light";
      try {
        const s = localStorage.getItem("caracal-theme");
        if (s === "dark" || s === "system") t = s;
      } catch {
        // Unreadable storage: the default, as layout.tsx applied it.
      }
      setThemeState(t);
    };
    read();
  }, []);
  const set = useCallback((t: Theme) => {
    document.documentElement.dataset.theme = t === "system" ? (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light") : t;
    try {
      localStorage.setItem("caracal-theme", t);
    } catch {
      // As above: lasts until the page is left.
    }
    setThemeState(t);
  }, []);
  return [theme, set];
}
