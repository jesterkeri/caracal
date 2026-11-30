"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import CaracalMark from "@/components/caracal-mark";
import { Icon, type IconId } from "@/components/icons";
import { supabaseBrowser } from "@/lib/supabase/client";
import { supabaseEnvOrNull } from "@/lib/supabase/env";

// The app's frame, as in the design: on phones a top bar (brand, avatar) and a floating tab bar; on laptops a left
// rail (brand, links, testnet chip, account). The public client pages (/pay, /receipt), /signin and /privacy get none.
// Only routes this build has are linked: Invoices lives on its feature branch and is added here when it is merged, so
// the frame never links to a page that answers 404 (Codex Day 1 R8 #4). Cash out (merged from main) is reached from
// Money's Spending tab, so Money is the link shown as current on /cashout.
const LINKS: { href: string; label: string; icon: IconId; also?: string[] }[] = [
  { href: "/home", label: "Home", icon: "i-home" },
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

/** Who is signed in, for the account chip and avatar. Display only: pages check the sign-in themselves. */
function useMe(): Me | null {
  const [me, setMe] = useState<Me | null>(null);
  useEffect(() => {
    if (!supabaseEnvOrNull()) return;
    let gone = false;
    // Display only: who is signed in, for the account chip. Pages check the sign-in themselves.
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

const labelOf = (me: Me | null) => (me ? `Profile: ${me.name ? `${me.name}, ` : ""}${me.email ?? ""}` : "Profile");

function RailAccount() {
  const me = useMe();
  if (!me) return null;
  return (
    <a className="rail-acct" href="/profile" aria-label={labelOf(me)}>
      <span className="avatar-dot" aria-hidden="true">
        {initials(me)}
      </span>
      <span className="min-w-0">
        {me.name && <b className="block truncate text-sm font-semibold">{me.name}</b>}
        <small className="block truncate text-xs muted">{me.email}</small>
      </span>
    </a>
  );
}

function TopAvatar() {
  const me = useMe();
  return (
    <a className="avatar-dot" href="/profile" aria-label={labelOf(me)}>
      {me ? initials(me) : <Icon id="i-profile" className="ic-sm" />}
    </a>
  );
}

export default function AppNav() {
  const path = usePathname() ?? "/";
  if (path.startsWith("/pay") || path.startsWith("/receipt") || path.startsWith("/signin") || path.startsWith("/privacy")) return null;
  const on = (l: (typeof LINKS)[number]) => [l.href, ...(l.also ?? [])].some((h) => path.startsWith(h));
  return (
    <>
      <aside className="rail" aria-label="Main">
        <a className="brand" href="/home">
          <CaracalMark className="h-7 w-auto text-[var(--c-green)]" />
          Caracal
        </a>
        <nav className="rail-nav">
          {LINKS.map((l) => (
            <a key={l.href} className="rail-link" href={l.href} aria-current={on(l) ? "page" : undefined}>
              <Icon id={l.icon} className="ic" />
              {l.label}
            </a>
          ))}
        </nav>
        <div className="rail-foot">
          <span className="badge-testnet">Stellar testnet, test money</span>
          <RailAccount />
        </div>
      </aside>
      <header className="topbar">
        <a className="brand" href="/home">
          <CaracalMark className="h-7 w-auto text-[var(--c-green)]" />
          Caracal
        </a>
        <span className="badge-testnet">Stellar testnet</span>
        <TopAvatar />
      </header>
      <nav className="tabbar" aria-label="Main">
        {LINKS.map((l) => (
          <a key={l.href} className="tab" href={l.href} aria-current={on(l) ? "page" : undefined} aria-label={l.label}>
            <Icon id={l.icon} className="ic" />
          </a>
        ))}
      </nav>
    </>
  );
}
