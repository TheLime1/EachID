import { expect, test } from "bun:test";
import { receive } from "./handler";
import { verificationLinks } from "@eachid/contracts/verification";

const env = { EMAIL_API_ORIGIN: "https://api.example.test", EMAIL_INGEST_SECRET: "test-only" };
function makeMessage(trace: string, body: string, to = "ops@example.test") {
  const subject = "=?UTF-8?Q?New_=E2=9C=93?=";
  const headers = new Headers({ subject, "message-id": "<same@example.test>" });
  const encoder = new TextEncoder();
  const raw = new ReadableStream<Uint8Array>({
    start(c) {
      // Split the header/body delimiter to exercise streaming delivery.
      c.enqueue(encoder.encode("Received: " + trace + "\r\nSubject: " + subject + "\r\n\r"));
      c.enqueue(encoder.encode("\n" + body));
      c.close();
    },
  });
  return { to, from: "sender@example.test", raw, rawSize: body.length + 100, headers, setReject(_reason: string) {} };
}

test("retries are idempotent per envelope recipient and MIME body", async () => {
  const records: Array<{ deliveryId: string; subject: string; text: string; truncated: boolean }> = [];
  const send = async (url: URL, request: RequestInit) => {
    expect(url.href).toBe("https://api.example.test/internal/email");
    expect(new Headers(request.headers).get("authorization")).toBe("Bearer test-only");
    expect(request.redirect).toBe("manual");
    records.push(JSON.parse(String(request.body)));
    return Response.json({ accepted: true }, { status: 201 });
  };
  await receive(makeMessage("first hop", "private content"), env, send);
  await receive(makeMessage("second hop", "private content"), env, send);
  await receive(makeMessage("first hop", "other content"), env, send);
  await receive(makeMessage("first hop", "private content", "dev@example.test"), env, send);
  for (const hop of ["first hop", "second hop"]) {
    const headerless = makeMessage(hop, "without message id or date");
    headerless.headers.delete("message-id");
    await receive(headerless, env, send);
  }
  const [a, retry, differentBody, differentRecipient, headerless, headerlessRetry] = records;
  expect(a.deliveryId).toMatch(/^[a-f0-9]{64}$/);
  expect(retry.deliveryId).toBe(a.deliveryId);
  expect(differentBody.deliveryId).not.toBe(a.deliveryId);
  expect(differentRecipient.deliveryId).not.toBe(a.deliveryId);
  expect(headerlessRetry.deliveryId).toBe(headerless.deliveryId);
  expect(a.subject).toBe("New ✓");
  expect(a.text).toBe("private content\n");
  expect(a.truncated).toBe(false);
  expect(Object.keys(a).sort()).toEqual(["deliveryId", "receivedAt", "recipient", "sender", "subject", "text", "truncated"]);
});

test("forwarding traces are hints, never the routing address or sender", async () => {
  const destination = "lime1.forward@eachid.email";
  async function forward(headers: string[], to = destination, body = "Welcome") {
    const message = makeMessage("hop", "", to);
    message.raw = new Response([...headers, "", body].join("\r\n")).body!;
    let data!: { originalRecipient?: string; recipient: string; sender: string; deliveryId: string; isSpam?: boolean };
    await receive(message, env, async (_url, init) => {
      data = JSON.parse(String(init.body));
      return Response.json({accepted:true});
    });
    return data;
  }
  const first = await forward(["Delivered-To: " + destination, "X-Forwarded-For: First@gmail.com " + destination,
    "To: User <First@gmail.com>"]);
  expect(first).toMatchObject({ originalRecipient: "first@gmail.com", recipient: destination, sender: "sender@example.test" });
  expect((await forward(["To: First@gmail.com"])).deliveryId).toBe(first.deliveryId);
  expect((await forward(["X-Original-To: second@gmail.com"])).deliveryId).not.toBe(first.deliveryId);
  expect((await forward(["To: first@gmail.com, second@gmail.com"])).originalRecipient).toBeUndefined();
  expect((await forward(["To: " + destination])).originalRecipient).toBeUndefined();
  expect((await forward(["X-Original-To: one@example.test", "Delivered-To: two@example.test"])).originalRecipient).toBeUndefined();
  expect((await forward(["To: other@example.test"], "lime1.regular@eachid.email")).originalRecipient).toBeUndefined();
  expect((await forward(["List-Unsubscribe: <mailto:example@example.test>"])).isSpam).toBe(true);
  expect((await forward([], destination, "a".repeat(262145) + "Newsletter")).isSpam).toBe(true);
});

test("managed delivery retains the full subaddress in the envelope recipient", async () => {
  const address = "agent+7926d3bf-9657-41f9-bdaf-b55e4e3e7cc9@inbox.eachid.dev";
  await receive(makeMessage("mail gateway", "Build completed", address), env, async (_url, request) => {
    expect(JSON.parse(String(request.body)).recipient).toBe(address);
    return Response.json({ accepted: true }, { status: 201 });
  });
});

test("long plain text is truncated without splitting a surrogate pair", async () => {
  const message = makeMessage("hop", "A".repeat(262143) + "🍏B");
  await receive(message, env, async (_url, request) => {
    const body = JSON.parse(String(request.body));
    expect(body.truncated).toBe(true);
    expect(body.text).toBe("A".repeat(262143));
    return Response.json({ accepted: true }, { status: 201 });
  });
});

test("long multipart mail keeps the author separate from its forwarding envelope", async () => {
  const message = makeMessage("hop", "");
  message.from = "SRS0=abc1=AB=example.test=chris@forwardemail.net";
  const text = "hello ".repeat(15000);
  message.raw = new Response([
    "From: =?UTF-8?Q?Chris_Team?= <chris@example.test>",
    "Content-Type: multipart/alternative; boundary=part", "", "--part",
    "Content-Type: text/plain", "", text, "--part",
    "Content-Type: text/html", "", "<strong>Welcome!</strong>", "--part--", "",
  ].join("\r\n")).body!;
  await receive(message, env, async (_url, request) => {
    const body = JSON.parse(String(request.body));
    expect(body).toMatchObject({sender: message.from, fromAddress: "chris@example.test", senderName: "Chris Team", truncated: false});
    expect(body.text.trim()).toBe(text.trim());
    expect(body.html.trim()).toBe("<strong>Welcome!</strong>");
    return Response.json({ accepted: true }, {status:201});
  });
});

test("HTML-only mail produces readable text without markup or remote image URLs", async () => {
  const message = makeMessage("hop", "");
  message.raw = new Response("Content-Type: text/html\r\n\r\n<p>Project &amp; team</p><img src='https://example.test/pixel'><script>hiddenScript()</script>").body!;
  await receive(message, env, async (_url, request) => {
    const body = JSON.parse(String(request.body));
    expect(body.text.trim()).toBe("Project & team");
    expect(body.text).not.toContain("https://example.test/pixel");
    expect(body.html).toContain("<p>Project &amp; team</p>");
    return Response.json({ accepted: true }, { status: 201 });
  });
});

test("verification buttons survive HTML and multipart conversion without loading external content", async () => {
  const html = '<a href="https://id.example.test/t?a=1&amp;b=2"><strong>Verify</strong> your email</a>' +
    '<img src="https://example.test/pixel"><a href="https://example.test/settings">Settings</a>' +
    '<a href="javascript:alert(1)">Confirm your email</a>';
  const htmlPart = "Content-Type: text/html; charset=utf-8\r\n\r\n" + html;
  for (const body of [htmlPart, [
    "Content-Type: multipart/alternative; boundary=section", "", "--section",
    "Content-Type: text/plain", "", "Private text", "--section", htmlPart, "--section--", "",
  ].join("\r\n")]) {
    const message = makeMessage("hop", "");
    message.raw = new Response(body).body!;
    await receive(message, env, async (_url, request) => {
      const {text} = JSON.parse(String(request.body));
      expect([...verificationLinks(text)]).toEqual(["https://id.example.test/t?a=1&b=2"]);
      expect(text).not.toMatch(/pixel|javascript|\/settings/);
      if (body !== htmlPart) expect(text).toContain("Private text");
      return Response.json({ accepted: true }, { status: 201 });
    });
  }
});

test("a MIME attachment is separate from the stored plain text", async () => {
  const message = makeMessage("hop", "");
  message.raw = new Response([
    "Content-Type: multipart/mixed; boundary=section", "", "--section",
    "Content-Type: text/plain", "", "Visible text", "--section",
    "Content-Type: text/plain", "Content-Disposition: attachment; filename=private.txt",
    "", "Attachment content", "--section--", "",
  ].join("\r\n")).body!;
  await receive(message, env, async (_url, request) => {
    expect(JSON.parse(String(request.body)).text.trim()).toBe("Visible text");
    expect(request.body).not.toContain("Attachment content");
    return Response.json({ accepted: true }, { status: 201 });
  });
});

test("unknown inboxes are rejected; a service failure remains retryable", async () => {
  let rejection: string | undefined;
  const message = makeMessage("test", "");
  message.setReject = (reason) => { rejection = reason; };
  await receive(message, env, async () => Response.json({ error: "Unknown recipient" }, { status: 404 }));
  expect(rejection).toBe("Unknown recipient");
  await expect(receive(makeMessage("test", ""), env, async () => new Response(null, { status: 503 })))
    .rejects.toThrow("HTTP 503");
  await expect(receive(makeMessage("test", ""), env, async () => Response.json({ error: "Not found" }, { status: 404 })))
    .rejects.toThrow("HTTP 404");
});
