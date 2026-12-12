import { verificationLinks } from "@eachid/contracts/verification";

type Mail = { subject: string; text: string; truncated: boolean };

const recovery =
  /\b(?:reset|recover|forgot(?:ten)?|change|update)(?:\s+(?:your|my|the))?\s+password\b|\bpassword\s+(?:reset|recovery|change)\b|إعادة تعيين كلمة المرور/i;
const label = String.raw`(?:\b(?:otp|one[ -]?time (?:pass(?:word|code)|code)|(?:verification|confirmation|activation|security|sign[ -]?up|registration|email|access) code|passcode|your code)\b|رمز (?:التحقق|التأكيد|التفعيل))`;
const before = new RegExp(
  label + String.raw`(?:\s+code)?(?:\s+(?:is|هو))?[\s:：=–—-]*$`,
  "i",
);
const after = new RegExp(
  String.raw`^[\s:–—-]*(?:is\s+)?(?:(?:your|the)\s+)?` + label,
  "i",
);
const signup = new RegExp(
  label + String.raw`|\b(?:verify|confirm|activate)\b`,
  "i",
);

function oneTimeCodes({ subject, text }: Mail) {
  const codes = new Set<string>();
  const context = signup.test(subject);
  for (const part of [subject, text]) {
    // Preserve leading zeroes. Exclude URLs, identifiers, dates and unlabelled numbers.
    const clean = part
      .replace(/https?:\/\/\S+/gi, " [URL] ")
      .replace(/[٠-٩۰-۹]/g, (digit) => String(digit.charCodeAt(0) & 15));
    for (const match of clean.matchAll(
      /(?<![\w/-])(?:\d{3}[ -]\d{3}|[a-zA-Z0-9]{4,8})(?![\w/-])/g,
    )) {
      const value = match[0].replace(/[ -]/g, "");
      if (!/\d/.test(value)) continue;
      const end = match.index + match[0].length;
      const left = clean.slice(Math.max(0, match.index - 80), match.index);
      const right = clean.slice(end, end + 80);
      const standalone =
        context &&
        /^\d+$/.test(value) &&
        /(?:^|\n)[ \t]*$/.test(left) &&
        /^[ \t]*(?:\n|$)/.test(right);
      if (/^\s+\d{3,}\b/.test(right) || /\b\d{3,}\s+$/.test(left)) continue;
      const marked =
        before.test(left) ||
        after.test(right) ||
        standalone ||
        /(?:^|\n)\s*code\s*:\s*$/i.test(left) ||
        (context && /\bcode\s*(?:is|:)\s*$/i.test(left));
      if (!marked) continue;
      codes.add(value);
      const alternative = right.match(/^\s*(?:or|and|,|\/)\s*(\d{4,8})\b/i);
      if (alternative) codes.add(alternative[1]);
      if (codes.size > 1) return codes;
    }
  }
  return codes;
}

export function signupVerification(
  tool: "get_otp" | "get_verification_link",
  mail: Mail,
) {
  const key = tool === "get_otp" ? "otp" : "verificationLink";
  if (mail.truncated) return { [key]: null, reason: "truncated" };
  if (recovery.test(mail.subject) || recovery.test(mail.text))
    return { [key]: null, reason: "unsupported" };
  const values =
    tool === "get_otp" ? oneTimeCodes(mail) : verificationLinks(mail.text);
  if (values.size !== 1)
    return { [key]: null, reason: values.size ? "ambiguous" : "not_found" };
  return { [key]: values.values().next().value };
}
