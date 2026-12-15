import { createHash } from "node:crypto";
import PostalMime, { type Email } from "postal-mime";
import { compile } from "html-to-text";
import { hasPromotionalText, isVerificationLink, verificationLinks } from "@eachid/contracts/verification";

interface InboundEmail {
  readonly from: string;
  readonly to: string;
  readonly headers: Headers;
  readonly raw: ReadableStream<Uint8Array>;
  readonly rawSize: number;
  setReject(reason: string): void;
}

interface EmailBindings {
  EMAIL_API_ORIGIN: string;
  EMAIL_INGEST_SECRET: string;
}

// PostalMime retains both the incoming MIME and decoded parts in Worker memory.
const maxMimeBytes = 8 * 1024 * 1024;
const maxTextLength = 262144;
const maxHtmlLength = 524288;
const readableHtml = compile({
  wordwrap: false,
  limits: { maxInputLength: maxMimeBytes, maxDepth: 128 },
  formatters: {
    verificationAnchor(element, walk, builder) {
      let label = "";
      builder.pushWordTransform(word => {
        if (label.length < 160) label += word + " ";
        return word;
      });
      walk(element.children, builder);
      builder.popWordTransform();
      const href = element.attribs?.href;
      if (typeof href === "string" && isVerificationLink(href, label) && label.trim() !== href)
        builder.addInline(" [" + href + "]", { noWordTransform: true });
    },
  },
  selectors: [
    { selector: "a", format: "verificationAnchor" },
    { selector: "img", format: "skip" },
    { selector: "script", format: "skip" },
    { selector: "style", format: "skip" },
  ],
});

type Deliver = (url: URL, init: RequestInit) => Promise<Response>;

// Headers are untrusted hints. Neither a trace nor a visible To proves ownership.
function originalRecipient(mail: Email, destination: string) {
  if (!/^[a-z0-9_-]+\.forward@eachid\.email$/.test(destination)) return;
  const hints = new Set<string>();
  for (const { key, value } of mail.headers) {
    if (!["x-forwarded-for", "x-original-to", "delivered-to", "envelope-to", "original-recipient"].includes(key)) continue;
    // Gmail can include both the original address and the forwarding destination.
    for (const part of value.toLowerCase().replace(/^rfc822;\s*/i, "").split(/[\s,]+/)) {
      const addr = part.replace(/^<|>$/g, "");
      if (addr !== destination && addr.length <= 254 && /^[^<>@]+@[^<>@]+$/.test(addr)) hints.add(addr);
    }
  }
  if (hints.size) return hints.size === 1 ? [...hints][0] : undefined;
  if (mail.to?.length !== 1 || mail.cc?.length || mail.bcc?.length) return;
  const addr = mail.to[0].address?.toLowerCase();
  return addr !== destination ? addr : undefined;
}

export async function receive(message: InboundEmail, env: EmailBindings, deliver: Deliver = fetch) {
  const origin = new URL(env.EMAIL_API_ORIGIN);
  if (origin.protocol !== "https:" || origin.href !== origin.origin + "/" || !env.EMAIL_INGEST_SECRET) {
    throw new Error("EachID email origin and credential must be configured");
  }
  if (message.rawSize > maxMimeBytes) {
    message.setReject("EachID accepts messages up to 8 MiB");
    return;
  }
  let parsed;
  try {
    parsed = await new PostalMime({ forceRfc822Attachments: true }).parse(message.raw);
  } catch (error) {
    if (error instanceof Error && "code" in error && String(error.code).startsWith("EMAX")) {
      message.setReject("Message exceeds MIME parsing limits");
      return;
    }
    throw error;
  }
  const { subject = "", text: plainText = "" } = parsed;
  // Display metadata only. Retain the SMTP sender for routing diagnostics and deduplication.
  const fromAddress = parsed.from?.address;
  const senderName = parsed.from?.name.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]+/g, " ").trim().slice(0, 160);
  // Never slice HTML in the middle of markup. Oversize messages still get the text reader.
  const html = parsed.html && parsed.html.length <= maxHtmlLength ? parsed.html : undefined;
  let readable = plainText;
  if (parsed.html && !plainText.trim()) {
    readable = readableHtml(parsed.html);
  } else if (parsed.html && plainText.length < maxTextLength && !verificationLinks(plainText).size) {
    // Some multipart senders provide the signup button only in the HTML alternative.
    const links = verificationLinks(readableHtml(parsed.html));
    for (const link of links) readable += "\nVerification link: <" + link + ">";
  }
  const truncated = readable.length > maxTextLength;
  const text = truncated ? readable.slice(0, maxTextLength).replace(/[\uD800-\uDBFF]$/, "") : readable;
  const recipient = message.to.toLowerCase();
  const original = originalRecipient(parsed, recipient);
  const isSpam = hasPromotionalText(subject, plainText, parsed.html, readable) ||
    parsed.headers.some(h => h.key === "list-unsubscribe");
  const messageId = message.headers.get("message-id");
  const date = message.headers.get("date");
  // Exclude hop-specific headers. A reused Message-ID alone does not identify a retry.
  const bodyFingerprint = createHash("sha256").update(plainText).digest("hex");
  const htmlFingerprint = createHash("sha256").update(parsed.html ?? "").digest("hex");
  const identity = [recipient, message.from, messageId, date, subject, bodyFingerprint, htmlFingerprint];
  if (original) identity.push(original);
  // If both identifying headers are absent, identical payloads share an idempotency key.
  const deliveryId = createHash("sha256").update(JSON.stringify(identity)).digest("hex");
  const response = await deliver(new URL("/internal/email", origin), {
    method: "POST",
    redirect: "manual",
    signal: AbortSignal.timeout(15000),
    headers: {
      Authorization: "Bearer " + env.EMAIL_INGEST_SECRET,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      deliveryId, recipient, sender: message.from,
      originalRecipient: original, isSpam: isSpam || undefined,
      fromAddress, senderName: fromAddress && senderName || undefined, html,
      subject: subject.replace(/[\u0000-\u001f\u007f]+/g, " ").slice(0, 998),
      text, truncated,
      receivedAt: new Date().toISOString(),
    }),
  });
  const result = await response.json().catch(() => null) as { accepted?: boolean; error?: string } | null;
  if (response.status === 404 && result?.error === "Unknown recipient") {
    message.setReject("Unknown recipient");
    return;
  }
  if (response.status === 400 && result?.error === "Invalid request body") {
    message.setReject("Invalid email envelope");
    return;
  }
  if ((response.status !== 200 && response.status !== 201) || result?.accepted !== true) {
    throw new Error("EachID delivery failed with HTTP " + response.status);
  }
}

export default {
  email(message: InboundEmail, env: EmailBindings) {
    return receive(message, env);
  },
};
