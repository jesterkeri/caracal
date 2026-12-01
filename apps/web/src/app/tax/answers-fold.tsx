"use client";

import { useState } from "react";
import { group } from "./result-view";

// The Tax page's questions, folded to one line while an estimate is being worked out or shown, so a person whose answers
// this browser kept sees their estimate, not the questions again (Joshua, 1 Dec). "Change your answers" opens them.
// Its own component so the page's hooks stay as they are.
export function AnswersFold(p: {
  folded: boolean;
  running: boolean;
  scope: "all" | "elsewhere" | null;
  elsewhere: string;
  rent: string;
  children: React.ReactNode;
}) {
  const [opened, setOpened] = useState(false);
  if (!p.folded || opened || p.scope === null) return <>{p.children}</>;
  const parts = [
    p.scope === "all" ? "All your income arrives in this wallet" : `Income elsewhere: N${group(p.elsewhere || "0")}`,
    p.rent.trim() ? `Rent: N${group(p.rent.trim())}` : "No rent given",
  ];
  return (
    <div className="mo-sec tx-form tx-folded">
      <p className="mo-note" role="status">
        {p.running ? "Working out your estimate from your answers..." : "Estimated from your answers."} {parts.join(". ")}.
      </p>
      <button className="btn btn-ghost" type="button" onClick={() => setOpened(true)}>
        Change your answers
      </button>
    </div>
  );
}
