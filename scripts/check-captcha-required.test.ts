import { describe, expect, it } from "vitest";
import { captchaVerdict } from "./check-captcha-required";

describe("captchaVerdict", () => {
  it("accepts a refusal that names the captcha", () => {
    expect(
      captchaVerdict(400, {
        error_code: "captcha_failed",
        msg: "captcha protection: request disallowed",
      }),
    ).toEqual({
      kind: "required",
    });
  });

  it("reports the created user when the sign-up went through, so it can be deleted", () => {
    expect(
      captchaVerdict(200, { access_token: "secret", user: { id: "user-1" } }),
    ).toEqual({
      kind: "not-required",
      userId: "user-1",
    });
  });

  it("is inconclusive for another refusal, a server error and an unexpected body", () => {
    expect(
      captchaVerdict(429, { error_code: "over_request_rate_limit" }),
    ).toEqual({
      detail: "HTTP 429 over_request_rate_limit",
      kind: "inconclusive",
    });
    expect(captchaVerdict(500, null)).toEqual({
      detail: "HTTP 500",
      kind: "inconclusive",
    });
    expect(captchaVerdict(200, { user: null })).toEqual({
      detail: "HTTP 200",
      kind: "inconclusive",
    });
  });
});
