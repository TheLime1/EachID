// Dashboard heuristic only. Flagged mail remains available for search and verification.
export function hasPromotionalText(...parts: (string | undefined)[]) {
  return parts.some(value => value && /unsubscribe|newsletter/i.test(value));
}

// Used at MIME conversion and when reading the encrypted text. Never fetch a URL.
const verificationAction =
  /(?:\b(?:verify|confirm|activate|validate)(?:\s+(?:your|my|the|this))?\s+(?:e-?mail(?: address)?|account|registration|sign[ -]?up|address)\b|\b(?:verification|activation|confirmation)\s+link\b|تأكيد البريد الإلكتروني|تفعيل الحساب)/i;
const verificationPath =
  /(?:^|[\/._-])(?:verify(?:[-_]?email)?|activate(?:[-_]?account)?|confirm(?:[-_]?email)?|email[-_]?verification|account[-_]?activation|verification|confirmation)(?:$|[\/._-])/i;
const unrelated =
  /unsubscribe|opt[-_]?out|password|recovery|reset|preferences|privacy|support|\/help\b|\/terms\b/i;

export function isVerificationLink(href: string, label: string) {
  if (
    href.length > 4096 ||
    !/^https:\/\//i.test(href) ||
    /[\s\\<>"\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(href)
  )
    return false;
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return false;
  }
  if (
    url.username ||
    url.password ||
    !url.hostname.includes(".") ||
    url.hostname.endsWith(".localhost") ||
    /^[\d.]+$/.test(url.hostname) ||
    unrelated.test(url.pathname + url.search + url.hash)
  )
    return false;
  return verificationPath.test(url.pathname) || verificationAction.test(label);
}

export function verificationLinks(text: string) {
  const links = new Set<string>();
  for (const match of text.matchAll(
    /(?:^|[\s<(\[])(https:\/\/[^\s<>"\]]+)/gi,
  )) {
    let href = match[1]!.replace(/[.,;!]+$/, "");
    if (match[0].startsWith("(")) href = href.replace(/\)$/, "");
    const prefix = text.slice(Math.max(0, match.index - 96), match.index);
    const label = prefix.split(/[\n.!?]|https?:\/\//i).at(-1) || "";
    if (isVerificationLink(href, label)) links.add(href);
    if (links.size > 1) break;
  }
  return links;
}
