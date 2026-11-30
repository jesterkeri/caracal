// Flexible goals: before money leaves the Goal pot early, the person answers two security questions of their own.
// They are a pause to think twice, not protection (the passkey protects the money), as the design says. Only a salted
// SHA-256 of each answer is kept, in this browser, never on chain. Three wrong tries pause early moves from the Money
// page's Move sheet for 24 hours. The Split page (with the passkey) can still move the Goal pot, and the pages say so:
// a browser check cannot bind the person's own contract (Codex design R1 #2).

export const QLIST = ["Name of your first primary school", "City your mother was born in", "Your first phone's brand", "Your childhood best friend's first name", "Street you grew up on"];

export type Question = { q: string; salt: string; hash: string };

const enc = new TextEncoder();
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
/** Answers match whatever the case, spacing and Unicode spelling (an accented letter typed as one character or as a letter and a mark, adversary d10). */
export const normal = (a: string) => a.normalize("NFC").trim().toLowerCase().replace(/\s+/g, " ");
/** The form answers were kept in before d10, without Unicode normalisation. */
const legacyNormal = (a: string) => a.trim().toLowerCase().replace(/\s+/g, " ");

const digest = async (salt: string, text: string) => hex(await crypto.subtle.digest("SHA-256", enc.encode(`${salt}:${text}`)));

export async function hashAnswer(answer: string, salt: string): Promise<string> {
  return digest(salt, normal(answer));
}

/** One answer against its kept hash: the NFC form, or, for an answer kept before d10 in whichever spelling it was typed, the decomposed or as-typed form. */
async function answerMatches(x: Question, answer: string): Promise<boolean> {
  const forms = new Set([normal(answer), legacyNormal(answer.normalize("NFD")), legacyNormal(answer)]);
  for (const f of forms) if ((await digest(x.salt, f)) === x.hash) return true;
  return false;
}

export async function makeQuestion(q: string, answer: string): Promise<Question> {
  const salt = hex(crypto.getRandomValues(new Uint8Array(16)).buffer);
  return { q, salt, hash: await hashAnswer(answer, salt) };
}

export async function answersMatch(qs: Question[], answers: string[]): Promise<boolean> {
  const got = await Promise.all(qs.map((x, i) => answerMatches(x, answers[i] ?? "")));
  return got.every(Boolean);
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
    let at = typeof v?.at === "number" ? v.at : 0;
    // A pause stamped while the device clock was ahead would last until that future time plus 24 hours: it is restamped
    // to now, so it ends 24 hours after the clock is right again (adversary d5).
    if (tries >= MAX_TRIES && at > now) {
      at = now;
      try {
        store.setItem(tKey(wallet), JSON.stringify({ tries, at }));
      } catch {
        // Not kept: the next read restamps it again, so the pause still holds.
      }
    }
    if (tries >= MAX_TRIES && now - at < PAUSE_MS) return { tries, pausedUntil: at + PAUSE_MS };
    if (tries >= MAX_TRIES) return { tries: 0, pausedUntil: null };
    return { tries, pausedUntil: null };
  } catch {
    return { tries: 0, pausedUntil: null };
  }
}

/** Saves the count of wrong tries and reads it back. False when this browser did not keep it. */
export function writeTries(store: Store, wallet: string, tries: number, now = Date.now()): boolean {
  try {
    if (tries === 0) {
      store.removeItem(tKey(wallet));
      return store.getItem(tKey(wallet)) === null;
    }
    const text = JSON.stringify({ tries, at: now });
    store.setItem(tKey(wallet), text);
    return store.getItem(tKey(wallet)) === text;
  } catch {
    return false;
  }
}

/**
 * Whether this browser keeps the count of wrong tries (it writes the record it holds back over itself). The questions
 * are checked only where it does, so storage that refuses writes cannot give unlimited guesses (adversary d5).
 */
export function keepsTries(store: Store, wallet: string): boolean {
  const probe = JSON.stringify({ tries: 0, at: 0 });
  try {
    const was = store.getItem(tKey(wallet));
    store.setItem(tKey(wallet), was ?? probe);
    const ok = store.getItem(tKey(wallet)) === (was ?? probe);
    if (was === null) store.removeItem(tKey(wallet));
    return ok;
  } catch {
    return false;
  }
}
