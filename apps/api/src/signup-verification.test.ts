import { expect, test } from "bun:test";
import { signupVerification } from "./signup-verification";

const mail = (text: string, subject = "") => ({
  text,
  subject,
  truncated: false,
});
const code = (text: string, subject?: string) =>
  signupVerification("get_otp", mail(text, subject));
const link = (text: string) =>
  signupVerification("get_verification_link", mail(text));

test("signup codes keep leading zeros and exclude surrounding private text", () => {
  expect(
    code(
      "Your verification code is:\n001 234\nExpires in 10 minutes. Reference 29384.",
      "001234 is your verification code",
    ),
  ).toEqual({ otp: "001234" });
  expect(code("OTP: 0802")).toEqual({ otp: "0802" });
  expect(code("OTP code: 082-331")).toEqual({ otp: "082331" });
  expect(code("Code: 293812")).toEqual({ otp: "293812" });
  expect(code("رمز التحقق هو ٠١٢٣٤٥")).toEqual({ otp: "012345" });
  expect(code("Confirmation code: A1c9F8")).toEqual({ otp: "A1c9F8" });
  expect(code("Welcome\n\n002918\n\nThanks", "Verify your email")).toEqual({
    otp: "002918",
  });
  expect(code("Private note", "318527 is your one-time passcode")).toEqual({
    otp: "318527",
  });
});

test("never guess between possible codes or report unrelated IDs", () => {
  expect(code("OTP: 213409\nOTP: 310290")).toEqual({
    otp: null,
    reason: "ambiguous",
  });
  expect(code("OTP: 213409 or 310290")).toEqual({
    otp: null,
    reason: "ambiguous",
  });
  expect(code("OTP: 123 456 789")).toEqual({ otp: null, reason: "not_found" });
  for (const text of [
    "Invoice 213409, phone 800-123-4567",
    "ZIP code: 10219",
    "https://example.test/verify?otp=012345",
    "OTP: 123456789",
    "Your code expires in 2026.",
    "Order tracking 009401",
  ]) {
    expect(code(text)).toEqual({ otp: null, reason: "not_found" });
  }
});

test("return only a single HTTPS signup link with the full opaque token", () => {
  const url = "https://id.example.test/verify-email?token=a%2Bb&other=1#ok";
  expect(
    link(
      "Ignore this https://example.test/privacy\n" + url + ".\n<" + url + ">",
    ),
  ).toEqual({ verificationLink: url });
  const opaque = "https://id.example.test/v?a=1&b=2";
  expect(link("Verify your email: " + opaque)).toEqual({
    verificationLink: opaque,
  });
  expect(link(url + "\nhttps://id.example.test/activate/another")).toEqual({
    verificationLink: null,
    reason: "ambiguous",
  });
});

test("ignore unrelated, malformed and unsafe destinations", () => {
  for (const text of [
    "Website https://example.test/",
    "Check https://example.test/?next=/verify",
    "Verify your email: http://example.test/confirm",
    "Verify your email: https://example.test/unsubscribe",
    "https://example.test@other.test/verify",
    "https://localhost/activate",
    "https://127.0.0.1/verify",
    "https://example.test/reset-password?verify=true",
    "https://example.test/help/verify",
    "Verify your email: javascript:alert(1)",
  ]) {
    expect(link(text)).toEqual({ verificationLink: null, reason: "not_found" });
  }
});

test("never expose partial values or handle password recovery", () => {
  const body = "OTP: 082109\nhttps://id.example.test/verify?token=private";
  for (const [tool, key] of [
    ["get_otp", "otp"],
    ["get_verification_link", "verificationLink"],
  ] as const) {
    expect(
      signupVerification(tool, { ...mail(body), truncated: true }),
    ).toEqual({ [key]: null, reason: "truncated" });
    expect(signupVerification(tool, mail(body, "Reset your password"))).toEqual(
      { [key]: null, reason: "unsupported" },
    );
  }
});
