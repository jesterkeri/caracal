// A failed code exchange is "unreachable" only when Supabase gave no usable
// answer: no status, status 0 (no answer, the deadline) or a 502, 503 or 504
// gateway status. auth-js reports a 500 Supabase did answer as
// AuthRetryableFetchError too (adversary s2), returned or thrown.
import { AuthRetryableFetchError } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { exchangeErrorCode, thrownExchangeErrorCode } from "../src/lib/auth/signin-errors";

describe("sign-in code exchange: unreachable only without a usable answer", () => {
  it.each([0, 502, 503, 504])("AuthRetryableFetchError with status %i is unreachable, returned or thrown", (status) => {
    const e = new AuthRetryableFetchError("no usable answer", status);
    expect(exchangeErrorCode(e)).toBe("unreachable");
    expect(thrownExchangeErrorCode(e)).toBe("unreachable");
  });

  it.each([500, 501, 520, 530])("AuthRetryableFetchError with status %i is the generic message, returned or thrown", (status) => {
    const e = new AuthRetryableFetchError("Supabase answered", status);
    expect(exchangeErrorCode(e)).toBe("failed");
    expect(thrownExchangeErrorCode(e)).toBe("failed");
  });

  it("the deadline thrown by the fetch wrapper is unreachable", () => {
    expect(thrownExchangeErrorCode(new DOMException("Supabase did not answer in time", "TimeoutError"))).toBe("unreachable");
  });
});
