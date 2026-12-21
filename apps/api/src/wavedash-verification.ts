import { and, eq, gte, isNull } from "drizzle-orm";
import type { Page, Request } from "playwright-core";
import type { Driver } from "./cloud-drive";
import { decryptValue } from "./crypto";
import { messages } from "./schema";
import { record } from "./failed-traces";
import { signupVerification } from "./signup-verification";

const origin = "https://wavedash.com";
const sender = "team@updates.wavedash.com";
const subject = /^Your Wavedash verification code:\s*([a-z0-9]{5})$/i;
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

// From is only a selector. Never let a message choose a URL, a different
// recipient or a different operation. The site checks the one submitted code.
async function signupCode(d: Driver, since: Date) {
  for (let i = 0; i < 30; i++) {
    await d.check();
    const rows = await d.db.select().from(messages).where(and(
      eq(messages.identityId, d.job.identityId), eq(messages.fromAddress, sender),
      gte(messages.ingestedAt, since), gte(messages.receivedAt, since),
    )).limit(2);
    if (rows.length) {
      const [row] = rows;
      if (rows.length !== 1 || row.isSpam || row.truncated || row.readAt) return null;
      const code = subject.exec(row.subject)?.[1];
      if (!code) return null;
      const body = await decryptValue(d.kek, { ...row, workspaceId: d.job.workspaceId }, "message");
      const text: string = row.rich ? JSON.parse(body).text : body;
      const parsed = signupVerification("get_otp", { subject: row.subject, text, truncated: false });
      if (parsed.otp !== code && !(parsed.reason === "not_found" && /^[a-z]{5}$/i.test(code) &&
          new RegExp("\\b" + code + "\\b").test(text))) return null;
      const [claimed] = await d.db.update(messages).set({ readAt: new Date() })
        .where(and(eq(messages.id, row.id), isNull(messages.readAt))).returning({ id: messages.id });
      return claimed ? code : null;
    }
    await sleep(1000);
  }
  return null;
}

// Correlate the form action with this challenge, not background analytics.
// The request body stays in the worker and is never traced.
function verificationRequest(req: Request, code: string) {
  const url = new URL(req.url());
  if (url.origin !== origin || req.method() !== "POST" ||
      !/^\/(?:auth\/|api\/|$)/.test(url.pathname)) return false;
  const data = req.postData();
  return !!data && new RegExp("\\b" + code + "\\b", "i").test(data);
}

export async function verifyWavedash(d: Driver, page: Page, since: Date, selector: string) {
  const { job } = d;
  const atSite = () => new URL(page.url()).origin === origin;
  if (job.task !== "signup" || !/^https:\/\/wavedash\.com\/(?:auth\/sign-up\/?)?$/.test(job.target) || !atSite() ||
      !job.email.endsWith("@eachid.email")) return false;
  const inputs = page.locator(selector).filter({ visible: true });
  const count = await inputs.count();
  if (count !== 1 && count !== 5) return false;
  const code = await signupCode(d, since);
  if (!code) {
    record(job, { phase: "verify", event: "No unique verification message" });
    return false;
  }
  await d.check();
  if (!atSite() || await inputs.count() !== count) return false;
  record(job, { phase: "verify", event: "Verification message matched" });
  let sent = false;
  const watch = (request: Request) => {
    if (verificationRequest(request, code)) sent = true;
  };
  page.on("request", watch);
  try {
    const response = page.waitForResponse(r => verificationRequest(r.request(), code),
      { timeout: 15000 }).catch(() => null);
    if (count === 1) {
      await inputs.pressSequentially(code, { delay: 60 });
    } else {
      for (let i = 0; i < count; i++) await inputs.nth(i).fill(code[i]);
    }
    record(job, { phase: "verify", event: "Verification entered" });
    await sleep(800);
    if (!sent && atSite() && await inputs.count()) {
      const submit = page.getByRole("button", {
        name: /^(?:verify|confirm)(?: (?:my |your )?(?:email|code|account|email address))?$|^(?:continue|submit)$/i,
        disabled: false,
      }).filter({ visible: true });
      if (await submit.count() === 1) {
        await d.check();
        if (!sent && atSite()) await submit.click();
      }
    }
    const result = await response;
    if (!result || !atSite()) {
      record(job, { phase: "verify", event: "Verification response missing" });
      return false;
    }
    // A 200 alone can still be a SvelteKit validation failure.
    const action = await result.json().catch(() => null);
    const redirect = action?.type === "redirect" ? action.location : result.headers().location;
    const success = result.ok() && ((action?.type === "success" && action.status === 200) || action?.verified === true);
    const redirected = (result.ok() || [302,303].includes(result.status())) &&
      typeof redirect === "string" && URL.canParse(redirect, origin) &&
      new URL(redirect, origin).origin === origin &&
      !/^\/auth\/(?:sign-up|verify|error)/.test(new URL(redirect, origin).pathname);
    if (!success && !redirected) {
      record(job, { phase: "verify", event: "Verification response unconfirmed", status: result.status() });
      return false;
    }
    await inputs.first().waitFor({ state: "hidden", timeout: 8000 });
    if (!atSite() || await page.locator('[role=alert]:visible').filter({
      hasText: /invalid|incorrect|expired|failed|denied|error/i,
    }).count()) return false;
    record(job, { phase: "verify", event: "Verification confirmed" });
    return true;
  } finally {
    page.off("request", watch);
  }
}
