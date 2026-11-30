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
