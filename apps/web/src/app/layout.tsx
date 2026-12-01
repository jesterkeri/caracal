import { Suspense } from "react";
import type { Metadata } from "next";
import { Poppins, Geist_Mono } from "next/font/google";
import AppNav from "@/components/app-nav";
import PasskeyRetryNote from "@/components/passkey-retry-note";
import { IconSprite } from "@/components/icons";
import { DesignSprite } from "@/components/design/sprite";
import { CatLife } from "@/components/design/cat-life";
import "./globals.css";
import "@/styles/design/tokens.css";
import "@/styles/design/app.css";
import "@/styles/design/bridge.css";

// One sans family (Poppins, as in the design) and one mono for addresses and hashes.
const poppins = Poppins({
  variable: "--font-poppins",
  subsets: ["latin"],
  weight: ["300", "400", "500", "600"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

/**
 * Reads the person's saved display currency and Appearance and sets them on <html>, as the design's prefs.js does: naira and
 * light by default; "system" is resolved to light or dark here, so the design's [data-theme="dark"] rules apply.
 */
const PREFS_BEFORE_PAINT = `(function(){var d=document.documentElement,c="ngn",t="light";try{c=localStorage.getItem("caracal-cur")==="usdc"?"usdc":"ngn";var s=localStorage.getItem("caracal-theme");if(s==="dark"||s==="system")t=s}catch(e){}d.dataset.cur=c;d.dataset.theme=t==="system"?(matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light"):t})()`;

export const metadata: Metadata = {
  title: "Caracal",
  description: "A passkey wallet on Stellar testnet for freelancers paid in USDC: invoices, an automatic tax, goal and spend split, a tax estimate and cash out.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      data-theme="light"
      data-cur="ngn"
      className={`${poppins.variable} ${geistMono.variable} h-full antialiased`}
      suppressHydrationWarning
    >
      <head>
        {/* Profile > Appearance and Show amounts in, applied before the first paint so a dark choice never flashes light. */}
        <script dangerouslySetInnerHTML={{ __html: PREFS_BEFORE_PAINT }} />
      </head>
      {/* body.intro is the design's entrance (the cat's head rises, the paws pop in); CatLife ends it after 1.6 s. */}
      <body className="intro">
        <a className="skip" href="#main">
          Skip to content
        </a>
        {/* The design's icons first: where both sprites have an id, the first in the page is the one drawn. */}
        <DesignSprite />
        <IconSprite />
        {/* The design's .shell: its wash is the page background; on a laptop a grid of the rail and the page. */}
        <div className="shell">
          {/* AppNav reads usePathname: on dynamic routes (/pay, /receipt) a prerender needs it inside Suspense. */}
          <Suspense fallback={null}>
            <AppNav />
          </Suspense>
          {children}
        </div>
        {/* A second passkey prompt may follow when an extension failed the first request (passkey-guard.ts). */}
        <PasskeyRetryNote />
        {/* CatLife reads usePathname too: the /pay prerender failed without Suspense (Vercel build, 1 Dec 23:34). */}
        <Suspense fallback={null}>
          <CatLife />
        </Suspense>
      </body>
    </html>
  );
}
