import type { Page, Request, Response } from "playwright-core";
import type { Driver } from "./cloud-drive";
import { record } from "./failed-traces";
import { signupCode } from "./cloud-signup-mail";

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

// Correlate the form action with this challenge, not background analytics.
// The request body stays in the worker and is never traced.
function verificationRequest(req: Request, code: string, origin: string) {
  const url = new URL(req.url());
  if (url.origin !== origin || req.method() !== "POST") return false;
  const data = req.postData();
  return !!data && new RegExp("\\b" + code + "\\b", "i").test(data);
}

// Read the action as soon as headers arrive. After navigation the CDP
// session may no longer have the body of the preceding fetch.
async function outcome(result: Response, origin: string) {
  const action = await result.json().catch(() => null);
  const status = result.status();
  if (status >= 400 || action?.type === "failure" || action?.type === "error" ||
      action?.verified === false || action?.status >= 400) return { status, state: "rejected" } as const;
  const redirect = action?.type === "redirect" ? action.location : result.headers().location;
  const success = result.ok() && ((action?.type === "success" && action.status === 200) || action?.verified === true);
  const redirected = (result.ok() || [302,303].includes(status)) &&
    typeof redirect === "string" && URL.canParse(redirect, origin) &&
    new URL(redirect, origin).origin === origin &&
    !/(?:error|failed|denied|sign-?(?:up|in)|log-?in|register|verify|challenge|reset)/i.test(redirect);
  return { status, state: success || redirected ? "accepted" : "unknown" } as const;
}

// Remember only a public, same-origin login link from the original signup page.
// Ignore redirects, tokens, fragments, userinfo and arbitrary site paths.
export async function publicLogin(page: Page, origin: string) {
  const links = await page.locator("a[href]").evaluateAll(nodes => nodes
    .filter((node): node is HTMLAnchorElement => node instanceof HTMLAnchorElement)
    .map(node => node.href).filter(url => /^https:\/\/[^/?#]+\/(?:(?:auth|accounts?|users?)\/)?(?:sign-?in|log-?in)\/?$/i.test(url)));
  return links.find(link => link.startsWith(origin + "/"));
}

async function confirmedSession(page: Page, email: string, origin: string, login?: string) {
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
  if (!login || new URL(page.url()).origin !== origin) return false;
  // Some apps navigate before the verification response body is available.
  // Check the public login route in the same session without submitting again.
  const probe = await page.context().newPage();
  try {
    const res = await probe.goto(login, { waitUntil: "domcontentloaded", timeout: 10000 });
    if (!res?.ok() || !res.request().redirectedFrom()) return false;
    const destination = new URL(probe.url());
    if (destination.origin !== origin || destination.pathname !== "/") return false;
    await probe.locator("body").waitFor({ state: "visible", timeout: 4000 });
    return !await probe.locator("input[type=password]:visible").count() &&
      !await probe.getByRole("button", { name: /^(sign in|sign up)$/i }).count() &&
      await probe.getByText("Home", { exact: true }).isVisible();
  } finally {
    await probe.close();
  }
}

export async function verifySignupEmail(d: Driver, page: Page, since: Date, selector: string, login?: string) {
  const { job } = d;
  const origin = new URL(job.target).origin;
  const atSite = () => new URL(page.url()).origin === origin;
  if (job.task !== "signup" || !atSite() || !job.email.endsWith("@eachid.email")) return false;
  const inputs = page.locator(selector).filter({ visible: true });
  const count = await inputs.count();
  if (count !== 1 && (count < 4 || count > 8)) return false;
  const code = await signupCode(d, since);
  if (!code || (count > 1 && count !== code.length)) {
    record(job, { phase: "verify", event: "No unique verification message" });
    return false;
  }
  await d.check();
  if (!atSite() || await inputs.count() !== count) return false;
  record(job, { phase: "verify", event: "Verification message matched" });
  let sent = false;
  const watch = (request: Request) => {
    if (verificationRequest(request, code, origin)) sent = true;
  };
  page.on("request", watch);
  try {
    const response = page.waitForResponse(r => verificationRequest(r.request(), code, origin),
      { timeout: 15000 }).then(r => outcome(r, origin)).catch(() => null);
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
    if (result.state === "unknown" && !await confirmedSession(page, job.email, origin, login)) {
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
