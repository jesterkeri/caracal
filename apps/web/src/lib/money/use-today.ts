"use client";

// Today's Lagos day and the greeting, read in the browser only: a prerender has no "today" (Next refuses new Date()
// there), so both are null until the page runs in the browser. The pages show figures only once data is read anyway.

import { useSyncExternalStore } from "react";
import { lagosToday } from "./derive";

const never = () => () => {};

export const useLagosToday = (): string | null => useSyncExternalStore(never, () => lagosToday(), () => null);

function greetingNow(): string {
  const h = Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hour12: false, timeZone: "Africa/Lagos" }).format(new Date()));
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}

export const useGreeting = (): string | null => useSyncExternalStore(never, greetingNow, () => null);
