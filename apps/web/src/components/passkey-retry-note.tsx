"use client";
// Shown for a few seconds when the passkey guard retries a request an extension failed (lib/stellar/passkey-guard.ts):
// the browser's own prompt comes next, and in rare cases a person may be asked to approve twice.
import { useEffect, useState } from "react";
import { PASSKEY_RETRY_EVENT } from "@/lib/stellar/passkey-guard";

export const PASSKEY_RETRY_NOTE = "Your browser may ask you to approve again.";

export default function PasskeyRetryNote() {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const on = () => {
      setShown(true);
      clearTimeout(timer);
      timer = setTimeout(() => setShown(false), 10_000);
    };
    window.addEventListener(PASSKEY_RETRY_EVENT, on);
    return () => {
      window.removeEventListener(PASSKEY_RETRY_EVENT, on);
      clearTimeout(timer);
    };
  }, []);
  return (
    <p className="passkey-retry-note" role="status" hidden={!shown}>
      {shown ? PASSKEY_RETRY_NOTE : ""}
    </p>
  );
}
