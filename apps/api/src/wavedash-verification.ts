import { and, eq, gte, isNull } from "drizzle-orm";
import type { Page, Request, Response } from "playwright-core";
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

// Read the action as soon as headers arrive. After navigation the CDP
// session may no longer have the body of the preceding fetch.
async function outcome(result: Response) {
  const action = await result.json().catch(() => null);
  const status = result.status();
  if (status >= 400 || action?.type === "failure" || action?.type === "error" ||
      action?.verified === false || action?.status >= 400) return { status, state: "rejected" } as const;
  const redirect = action?.type === "redirect" ? action.location : result.headers().location;
  const success = result.ok() && ((action?.type === "success" && action.status === 200) || action?.verified === true);
  const redirected = (result.ok() || [302,303].includes(status)) &&
    typeof redirect === "string" && URL.canParse(redirect, origin) &&
    new URL(redirect, origin).origin === origin &&
    !/^\/auth\/(?:sign-up|verify|error)/.test(new URL(redirect, origin).pathname);
  return { status, state: success || redirected ? "accepted" : "unknown" } as const;
}

async function confirmedSession(page: Page, email: string) {
  // Inspect the result in the original browser. A new document, an empty
  // code field or a successful HTTP transport does not prove activation.
  const signedIn = page.getByRole("button", { name: /^(?:sign out|log out|account menu|user menu|my profile|profile menu)$/i })
    .or(page.getByRole("link", { name: /^(?:sign out|log out|my profile|account settings)$/i }));
  const confirmation = page.getByText(/^(?:your )?(?:email(?: address)? (?:has been )?verified|account (?:successfully )?created)[.!]?$/i);
  const onboarding = page.getByRole("heading", { name: /^(?:choose|pick|create|set) (?:a |your )?(?:username|display name|handle)$/i });
  const signedOut = page.getByRole("button", { name: /^(?:sign in|sign up|create account)$/i });
  for (let i = 0; i < 12; i++) {
    if (new URL(page.url()).origin !== origin) return false;
    if (await confirmation.first().isVisible()) return true;
    if (!await signedOut.count() && (await signedIn.count() ||
        (await onboarding.count() && await page.getByText(email, { exact: true }).count()))) return true;
    await sleep(350);
  }
  // Probe the public sign-in page without filling or submitting anything.
  // An authenticated session redirects to the application instead of the
  // credential form presented to a fresh browser.
  const probe = await page.context().newPage();
  try {
    const res = await probe.goto(origin + "/auth/sign-in", { waitUntil: "domcontentloaded", timeout: 10000 });
    if (!res?.ok() || !res.request().redirectedFrom()) return false;
    const destination = new URL(probe.url());
    if (destination.origin !== origin || destination.pathname !== "/") return false;
    await probe.locator("body").waitFor({ state: "visible" });
    return !await probe.locator('input[type=password]:visible').count() &&
      !await probe.getByRole("button", { name: /^(sign in|sign up)$/i }).count() &&
      await probe.getByText("Home", { exact: true }).count() > 0;
  } finally {
    await probe.close();
  }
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
      { timeout: 15000 }).then(outcome).catch(() => null);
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
    record(job, { phase: "verify", event: "Verification response", result: result.state, status: result.status });
    if (result.state === "rejected") return false;
    await inputs.first().waitFor({ state: "hidden", timeout: 8000 });
    if (result.state === "unknown" && !await confirmedSession(page, job.email)) {
      record(job, { phase: "verify", event: "Verification response unconfirmed", status: result.status });
      return false;
    }
    if (!atSite() || await page.locator('[role=alert]:visible').filter({
      hasText: /invalid|incorrect|expired|failed|denied|error/i,
    }).count()) return false;
    record(job, { phase: "verify", event: "Verification confirmed" });
    return true;
  } finally {
    page.off("request", watch);
  }
}
