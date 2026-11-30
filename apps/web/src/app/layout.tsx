import { Suspense } from "react";
import type { Metadata } from "next";
import { Poppins, Geist_Mono } from "next/font/google";
import AppNav from "@/components/app-nav";
import { IconSprite } from "@/components/icons";
import "./globals.css";

// One sans family (Poppins, as in the design) and one mono for addresses and hashes.
const poppins = Poppins({
  variable: "--font-poppins",
  subsets: ["latin"],
  weight: ["400", "500", "600"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

/** Reads the person's saved Appearance (light, dark or system) and display currency, and sets them on <html>. */
const PREFS_BEFORE_PAINT = `try{var t=localStorage.getItem("caracal-theme");if(t==="light"||t==="dark")document.documentElement.dataset.theme=t;var c=localStorage.getItem("caracal-cur");if(c==="usdc")document.documentElement.dataset.cur=c}catch(e){}`;

export const metadata: Metadata = {
  title: "Caracal",
  description: "A passkey wallet on Stellar testnet for freelancers paid in USDC: invoices, an automatic tax, goal and spend split, a tax estimate and cash out.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${poppins.variable} ${geistMono.variable} h-full antialiased`}
      suppressHydrationWarning
    >
      <head>
        {/* Profile > Appearance and Show amounts in, applied before the first paint so a dark choice never flashes light. */}
        <script dangerouslySetInnerHTML={{ __html: PREFS_BEFORE_PAINT }} />
      </head>
      <body className="min-h-full flex flex-col">
        <IconSprite />
        {/* AppNav reads usePathname: on dynamic routes (/pay, /receipt) a prerender needs it inside Suspense. */}
        <Suspense fallback={null}>
          <AppNav />
        </Suspense>
        {children}
      </body>
    </html>
  );
}
