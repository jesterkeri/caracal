"use client";

import CaracalMark from "@/components/caracal-mark";
import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { supabaseBrowser } from "@/lib/supabase/client";
import { supabaseEnvOrNull } from "@/lib/supabase/env";
import { SPLIT_POTS_HREF, MONEY_SPLIT_HREF } from "@/lib/split/prefill";

// The app's frame, 1:1 with the Claude Design mockup (design/site/home.html: .sidebar, .tabbar, .fab, .fab-menu; styles in
// src/styles/design/app.css). Laptops: the expanded navigation rail (brand, links, testnet chip, account). Phones: the
// floating toolbar (icons, the current tab with its name) and the + button with its menu. The public client pages (/pay,
// /receipt), /signin and /privacy get none. Only routes this build has are linked, so the frame never links to a page that
// answers 404 (Codex Day 1 R8 #4). Invoices is how money comes in, so it sits next to Home. Cash out is
// reached from Money's Spending tab and the + menu, so Money is the link shown as current on /cashout.
const LINKS: { href: string; label: string; icon: string; also?: string[] }[] = [
  { href: "/home", label: "Home", icon: "i-home" },
  { href: "/invoices", label: "Invoices", icon: "i-invoice" },
  { href: "/money", label: "Money", icon: "i-money", also: ["/split", "/cashout"] },
  { href: "/tax", label: "Tax", icon: "i-tax" },
  { href: "/profile", label: "Profile", icon: "i-profile", also: ["/wallet"] },
];

type Me = { name: string | null; email: string | null };

/** Two letters for the avatar: from the name, else the email. */
export function initials(me: Me): string {
  // By whole characters, not UTF-16 units: half of an emoji is a broken character (adversary d17).
  const chars = (t: string) => Array.from(t);
  const words = (me.name ?? "").trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) return (chars(words[0]!)[0]! + chars(words[words.length - 1]!)[0]!).toUpperCase();
  if (words.length === 1) return chars(words[0]!).slice(0, 2).join("").toUpperCase();
  return chars(me.email ?? "").slice(0, 2).join("").toUpperCase();
}

/** Who is signed in, for the account chip. Display only: pages check the sign-in themselves. */
export function useMe(): Me | null {
  const [me, setMe] = useState<Me | null>(null);
  useEffect(() => {
    if (!supabaseEnvOrNull()) return;
    let gone = false;
    supabaseBrowser()
      .auth.getUser()
      .then(({ data }) => {
        if (gone || !data.user) return;
        const m = data.user.user_metadata as Record<string, unknown> | undefined;
        const name = typeof m?.full_name === "string" ? m.full_name : typeof m?.name === "string" ? m.name : null;
        setMe({ name, email: data.user.email ?? null });
      })
      .catch(() => {});
    return () => {
      gone = true;
    };
  }, []);
  return me;
}

/** ", Ada" after Home's greeting, as the design writes it: the first word of the signed-in name, or nothing without one. */
export function GreetName() {
  const me = useMe();
  const first = me?.name?.trim().split(/\s+/)[0];
  return first ? (
    <>
      ,<span className="gbr" /> {first}
    </>
  ) : null;
}

const labelOf = (me: Me | null) => (me ? `Profile: ${me.name ? `${me.name}, ` : ""}${me.email ?? ""}` : "Profile");

const I = ({ id, cls = "i" }: { id: string; cls?: string }) => (
  <svg className={cls} aria-hidden="true">
    <use href={`#${id}`} />
  </svg>
);

/** The Caracal mark and name, as the mockup's .brand. */
export function Brand() {
  return (
    <a className="brand" href="/home">
      <CaracalMark className="mark brand-mark" />
      Caracal
    </a>
  );
}

function Account() {
  const me = useMe();
  if (!me) return null;
  return (
    <a className="acct sl" href="/profile" aria-label={labelOf(me)}>
      <span className="acct-av" aria-hidden="true">
        {initials(me)}
      </span>
      <span>
        {me.name && <b className="name">{me.name}</b>}
        <small>{me.email}</small>
      </span>
    </a>
  );
}

/** The + button's menu on phones (the mockup's .fab-menu), with the actions this build has. */
const FAB_ITEMS: { href: string; label: string; cls: string; disc: string; icon: string }[] = [
  { href: MONEY_SPLIT_HREF, label: "Edit split", cls: "fi-green", disc: "disc-green", icon: "i-goal" },
  { href: SPLIT_POTS_HREF, label: "Move or withdraw", cls: "fi-green", disc: "disc-green", icon: "i-money" },
  { href: "/cashout", label: "Cash out to naira", cls: "fi-brown", disc: "disc-brown", icon: "i-cashout" },
  { href: "/home#receive", label: "Receive money", cls: "fi-green", disc: "disc-green", icon: "i-invoice" },
];

function Fab() {
  const [open, setOpen] = useState(false);
  const menu = useRef<HTMLDivElement>(null);
  const plus = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    // Escape closes the menu and hands focus back to the + button, rather than to the page's start
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      plus.current?.focus();
    };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [open]);
  // A show/hide button and two links in a labelled group, not an ARIA menu: a menu role promises arrow-key movement, and these
  // are ordinary links that Tab reaches (Codex design R3).
  // Opened, the menu takes focus at its first action; Tab and Shift+Tab move between the + button and the actions, and focus
  // leaving both closes it, so a keyboard user never tabs onto the page behind the scrim (adversary p28's note, measured at 390 px).
  useEffect(() => {
    if (open) menu.current?.querySelector<HTMLElement>(".fab-item")?.focus();
  }, [open]);
  // Only focus moving to something else closes it. A tap on + in Safari moves focus nowhere (Safari does not focus a tapped
  // button), so a blur with no new target must not close the menu, or the tap's click would open it again (adversary p29).
  const leave = (e: React.FocusEvent<HTMLDivElement>) => {
    const to = e.relatedTarget as Node | null;
    if (to && !e.currentTarget.contains(to)) setOpen(false);
  };
  return (
    <>
      <div className={open ? "fab-scrim open" : "fab-scrim"} onClick={() => setOpen(false)} />
      <div className="fab-wrap" onBlur={leave}>
        <button ref={plus} className="fab sl" type="button" aria-expanded={open} aria-controls="fabmenu" aria-label="Quick actions" onClick={() => setOpen((o) => !o)}>
          <svg aria-hidden="true">
            <use href="#i-plus" />
          </svg>
        </button>
        <div ref={menu} className={open ? "fab-menu open" : "fab-menu"} id="fabmenu" role="group" aria-label="Quick actions" aria-hidden={!open} inert={!open}>
          {FAB_ITEMS.map((f) => (
            <a key={f.href} className={`fab-item ${f.cls} sl`} href={f.href} tabIndex={open ? 0 : -1} onClick={() => setOpen(false)}>
              {f.label}
              <span className={`disc ${f.disc}`}>
                <I id={f.icon} cls="i-sm" />
              </span>
            </a>
          ))}
        </div>
      </div>
    </>
  );
}

export default function AppNav() {
  const path = usePathname() ?? "/";
  if (path.startsWith("/pay") || path.startsWith("/receipt") || path.startsWith("/signin") || path.startsWith("/privacy")) return null;
  const on = (l: (typeof LINKS)[number]) => [l.href, ...(l.also ?? [])].some((h) => path.startsWith(h));
  return (
    <>
      <aside className="sidebar" aria-label="Main">
        <Brand />
        <nav className="side-nav">
          {LINKS.map((l) => (
            <a key={l.href} className="side-link sl" href={l.href} aria-current={on(l) ? "page" : undefined}>
              <I id={l.icon} />
              {l.label}
            </a>
          ))}
        </nav>
        <div className="side-foot">
          <span className="chip chip-testnet">Stellar testnet, test money</span>
          <Account />
        </div>
      </aside>
      {/* Phones have no rail, so the test-money notice the rail carries sits at the top of the page (adversary p6; 651a990's phone top bar had it). */}
      <p className="net-strip">
        <span className="chip chip-testnet">Stellar testnet, test money</span>
      </p>
      <nav className="tabbar" aria-label="Main">
        {LINKS.map((l) => (
          <a key={l.href} className="tab sl" href={l.href} aria-current={on(l) ? "page" : undefined} aria-label={l.label}>
            <I id={l.icon} />
            <span className="tl" aria-hidden="true">
              {l.label}
            </span>
          </a>
        ))}
      </nav>
      <Fab />
    </>
  );
}
