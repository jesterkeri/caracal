// The privacy page Google's consent screen links to (Google Auth Platform > Branding needs a privacy policy URL on the
// app's own domain before the app can leave "Testing"). Public: no sign-in, no app frame. It says only what the app does.
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Privacy - Caracal",
  description: "What Caracal keeps about you, where, and who else sees it.",
};

const UPDATED = "30 November 2026";

export default function PrivacyPage() {
  return (
    <main className="mx-auto w-full max-w-2xl px-4 py-10 leading-relaxed" id="main" tabIndex={-1}>
      <h1 className="h1">Privacy</h1>
      <p className="lead">
        Caracal is a passkey wallet on the Stellar <strong>test</strong> network, built for the Stellar Buildathon 2026. It
        moves test money only. Last updated {UPDATED}.
      </p>

      <h2 className="mt-8 text-lg font-semibold">What Caracal keeps</h2>
      <ul className="mt-2 list-disc space-y-2 pl-5">
        <li>
          <strong>Your Google sign-in.</strong> When you sign in with Google, Caracal&apos;s sign-in service (Supabase) keeps
          your email address, your name and picture as Google shares them, and an account id. Caracal asks Google for
          nothing else: no contacts, no files, no mail.
        </li>
        <li>
          <strong>Invoice details you type.</strong> If you create an invoice, its client name and description are stored in
          Caracal&apos;s database, where only your account can read or delete them.
        </li>
        <li>
          <strong>Settings in your browser.</strong> Your wallet address, appearance, currency, goals and your latest tax
          estimate are kept in this browser&apos;s own storage. They are not sent to Caracal&apos;s servers.
        </li>
      </ul>

      <h2 className="mt-8 text-lg font-semibold">What Caracal never has</h2>
      <p className="mt-2">
        Your passkey stays on your device or in your password manager. Caracal never sees it, holds no key to your wallet,
        and cannot move your money. Google sign-in cannot sign for your wallet either.
      </p>

      <h2 className="mt-8 text-lg font-semibold">What is public</h2>
      <p className="mt-2">
        Your wallet address, your split contract and every payment, invoice opening and withdrawal are recorded on the
        public Stellar test network, where anyone can read them. Your name and email are never written there.
      </p>

      <h2 className="mt-8 text-lg font-semibold">Who else sees what</h2>
      <ul className="mt-2 list-disc space-y-2 pl-5">
        <li>Google, to sign you in.</li>
        <li>Supabase, which runs the sign-in and the database.</li>
        <li>Vercel, which hosts the app and, like any web host, sees the address your requests come from.</li>
        <li>
          OpenZeppelin Channels and the Stellar Development Foundation&apos;s test relay, which pay network fees for your
          transactions and see those transactions, as the whole network does.
        </li>
        <li>
          The Stellar Development Foundation&apos;s test anchor, if you use Cash out: it receives your wallet address and
          whatever you enter in its own form.
        </li>
      </ul>
      <p className="mt-2">Caracal does not sell your data, show ads or use trackers.</p>

      <h2 className="mt-8 text-lg font-semibold">Deleting your data</h2>
      <p className="mt-2">
        To have your sign-in account and everything stored with it deleted, open an issue at{" "}
        <a className="underline" href="https://github.com/jesterkeri/caracal/issues">
          github.com/jesterkeri/caracal/issues
        </a>{" "}
        (do not post your email there) and we will arrange it with you. What is on the Stellar network cannot be deleted
        by anyone.
      </p>

      <p className="mt-10">
        <a className="underline" href="/signin">
          Back to Caracal
        </a>
      </p>
    </main>
  );
}
