"use client";

// Profile's account card as the design draws it (design/site/profile.html: the name above the email, initials from the name).
// Display only, and only for the account the page itself checked: the name is shown when the signed-in user's email is
// the email the page shows, so a sign-in changing in another tab never puts one account's name over another's email.

import { initials, useMe } from "@/components/app-nav";

/** The signed-in name above the email, or nothing. */
export function MeName({ email }: { email: string | null }) {
  const me = useMe();
  const name = me && email !== null && me.email === email ? me.name?.trim() : null;
  return name ? <p className="me-name me-full">{name}</p> : null;
}

/** Two letters for the avatar: from the name when it belongs to this email, else from the email (as before). */
export function MeInitials({ email }: { email: string }) {
  const me = useMe();
  return <>{me && me.email === email && me.name?.trim() ? initials(me) : Array.from(email).slice(0, 2).join("").toUpperCase()}</>;
}
