// Flexible goals: before money leaves the Goal pot early, the person answers two security questions of their own.
// They are a pause to think twice, not protection (the passkey protects the money), as the design says. Only a salted
// SHA-256 of each answer is kept, in this browser, never on chain. Three wrong tries pause early withdrawals for 24 hours.

export const QLIST = ["Name of your first primary school", "City your mother was born in", "Your first phone's brand", "Your childhood best friend's first name", "Street you grew up on"];

export type Question = { q: string; salt: string; hash: string };

const enc = new TextEncoder();
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
/** Answers match whatever the case and spacing. */
export const normal = (a: string) => a.trim().toLowerCase().replace(/\s+/g, " ");

export async function hashAnswer(answer: string, salt: string): Promise<string> {
  return hex(await crypto.subtle.digest("SHA-256", enc.encode(`${salt}:${normal(answer)}`)));
}

export async function makeQuestion(q: string, answer: string): Promise<Question> {
  const salt = hex(crypto.getRandomValues(new Uint8Array(16)).buffer);
  return { q, salt, hash: await hashAnswer(answer, salt) };
}

export async function answersMatch(qs: Question[], answers: string[]): Promise<boolean> {
  const got = await Promise.all(qs.map((x, i) => hashAnswer(answers[i] ?? "", x.salt)));
  return got.every((h, i) => h === qs[i]!.hash);
}

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
const qKey = (wallet: string) => `caracal-goal-questions-v1:${wallet}`;
const tKey = (wallet: string) => `caracal-goal-tries-v1:${wallet}`;
export const MAX_TRIES = 3;
const PAUSE_MS = 24 * 3_600_000;

export function readQuestions(store: Store, wallet: string): Question[] | null {
  try {
    const v = JSON.parse(store.getItem(qKey(wallet)) ?? "null") as unknown;
    if (!Array.isArray(v) || v.length !== 2) return null;
    const ok = v.every((x) => typeof x === "object" && x !== null && typeof x.q === "string" && /^[0-9a-f]{32}$/.test(x.salt) && /^[0-9a-f]{64}$/.test(x.hash));
    return ok ? (v as Question[]) : null;
  } catch {
    return null;
  }
}

export function writeQuestions(store: Store, wallet: string, qs: Question[]): boolean {
  const text = JSON.stringify(qs);
  try {
    store.setItem(qKey(wallet), text);
    return store.getItem(qKey(wallet)) === text;
  } catch {
    return false;
  }
}

/** Wrong tries so far, and until when early withdrawals are paused (ms since epoch), if they are. */
export function readTries(store: Store, wallet: string, now = Date.now()): { tries: number; pausedUntil: number | null } {
  try {
    const v = JSON.parse(store.getItem(tKey(wallet)) ?? "null") as { tries?: unknown; at?: unknown } | null;
    const tries = typeof v?.tries === "number" ? v.tries : 0;
    const at = typeof v?.at === "number" ? v.at : 0;
    if (tries >= MAX_TRIES && now - at < PAUSE_MS) return { tries, pausedUntil: at + PAUSE_MS };
    if (tries >= MAX_TRIES) return { tries: 0, pausedUntil: null };
    return { tries, pausedUntil: null };
  } catch {
    return { tries: 0, pausedUntil: null };
  }
}

export function writeTries(store: Store, wallet: string, tries: number, now = Date.now()): void {
  try {
    if (tries === 0) store.removeItem(tKey(wallet));
    else store.setItem(tKey(wallet), JSON.stringify({ tries, at: now }));
  } catch {
    // If this browser will not keep the count, the questions still have to be answered each time.
  }
}
