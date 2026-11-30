// Adversary d10 (1): the same security answer, typed with a different but canonically equal Unicode spelling, does not
// match, so a person who answers truthfully is counted wrong and can be paused for 24 hours.
//
// Promise: lib/money/questions.ts header and `normal`, "Answers match whatever the case and spacing", and the pass's
// goal 4 side: three wrong answers pause early withdrawals, so a right answer must not read as wrong. `normal` is
// trim, toLowerCase and whitespace collapsing only, with no Unicode normalisation, so "Ìbàdàn" typed with precomposed
// letters (U+00CC, U+00E0, as Windows, Android and iOS keyboards send them) and "Ìbàdàn" typed with a base letter and a
// combining mark (I + U+0300, a + U+0300, as macOS input and many Yoruba keyboards send them) hash differently. The
// Nigerian-language answers this app's users give (a city, a school, a friend's name) carry such marks.
//
// Real: lib/money/questions (makeQuestion, answersMatch, the same functions the Move sheet and the goal sheet call).
// Faked: nothing (node's own crypto.subtle).
import { describe, expect, it } from "vitest";
import { answersMatch, makeQuestion } from "../src/lib/money/questions";

const PRECOMPOSED = "Ìbàdàn"; // Ìbàdàn, one code point per accented letter
const DECOMPOSED = "Ìbàdàn"; // the same word, base letters then combining grave accents

describe("adversary d10: a right answer is not counted wrong for its Unicode spelling", () => {
  it("control: the sheet already ignores case and spacing", async () => {
    const q = await makeQuestion("City your mother was born in", "Ibadan");
    expect(await answersMatch([q], ["  IBADAN "])).toBe(true);
    expect(await answersMatch([q], ["Lagos"])).toBe(false);
  });

  it("the two spellings are the same text to a person", () => {
    expect(PRECOMPOSED).not.toBe(DECOMPOSED);
    expect(PRECOMPOSED.normalize("NFC")).toBe(DECOMPOSED.normalize("NFC"));
  });

  it("an answer set precomposed matches when typed decomposed", async () => {
    const q = await makeQuestion("City your mother was born in", PRECOMPOSED);
    expect(await answersMatch([q], [DECOMPOSED])).toBe(true);
  });

  it("an answer set decomposed matches when typed precomposed", async () => {
    const q = await makeQuestion("City your mother was born in", DECOMPOSED);
    expect(await answersMatch([q], [PRECOMPOSED])).toBe(true);
  });
});
