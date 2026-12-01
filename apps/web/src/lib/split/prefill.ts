// What the Money page hands the split page in a link (design: Savings > Your split, and Move to Spend):
// `?tax=&goal=#change` fills Change the split, and `?move=goal&amount=#move` fills a move from the Goal pot to Spend.
// It only fills the form: the person still checks it and presses the button, and every check runs as for typed values.

export type Prefill = { newTax?: string; newGoal?: string; moveFrom?: "Goal"; moveTo?: "Spend"; moveAmount?: string };

/** 0 to 99.99, or 100 (a whole pot: a saved split can give one side all of it, adversary d15). */
const PCT = /^(\d{1,2}(\.\d{1,2})?|100(\.0{1,2})?)$/;
const USDC = /^\d{1,12}(\.\d{1,7})?$/;

export function prefillOf(search: string): Prefill {
  const q = new URLSearchParams(search);
  const out: Prefill = {};
  const tax = q.get("tax");
  const goal = q.get("goal");
  if (tax !== null && goal !== null && PCT.test(tax) && PCT.test(goal)) Object.assign(out, { newTax: tax, newGoal: goal });
  const amount = q.get("amount");
  if (q.get("move") === "goal" && amount !== null && USDC.test(amount)) Object.assign(out, { moveFrom: "Goal", moveTo: "Spend", moveAmount: amount });
  return out;
}

/** The link to the split page for these values. */
export const splitChangeHref = (tax: string, goal: string) => `/split?tax=${encodeURIComponent(tax)}&goal=${encodeURIComponent(goal)}#change`;
export const splitMoveHref = (amount: string) => `/split?move=goal&amount=${encodeURIComponent(amount)}#move`;

/**
 * Which part of the split page a link opens (Joshua, 1 Dec: "split should only have split"):
 * - "confirm": the Money slider's new split, to sign with the passkey, and nothing else;
 * - "move": a move from the Money page, with the pots it moves between;
 * - "pots": the pots, withdraw and move, from the split page's own link;
 * - "split": the split alone (the default).
 */
export type SplitView = "split" | "confirm" | "move" | "pots";
export function splitViewOf(search: string): SplitView {
  const p = prefillOf(search);
  if (p.newTax !== undefined) return "confirm";
  if (p.moveAmount !== undefined) return "move";
  return new URLSearchParams(search).get("view") === "pots" ? "pots" : "split";
}
/** The split page's pots, withdraw and move. */
export const SPLIT_POTS_HREF = "/split?view=pots";
/** Money's Savings tab with the split slider open. */
export const MONEY_SPLIT_HREF = "/money#split";
