import { chromium, type Page, type Locator } from "playwright-core";
import { and, eq, isNull } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { accountService } from "@eachid/contracts";
import type { Phase } from "@eachid/contracts/browser";
import type { Database } from "./types";
import { browserJobs as jobs, messages } from "./schema";
import { activeInbox, localOnly, digest, newGrant, type Job } from "./browser";
import { decryptValue } from "./crypto";
import { signupVerification } from "./signup-verification";
import { ProviderError, type providers } from "./cloud-provider";

export class TaskFailed extends Error {}
export type Driver = {
  db: Database;
  kek: CryptoKey;
  job: Job;
  signal: AbortSignal;
  provider: ReturnType<typeof providers>;
  check: () => Promise<Job>;
  saveMeter: () => Promise<void>;
  session: <T>(phase: Phase, run: (url: string) => Promise<T>) => Promise<T>;
};
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const inputs = {
  email:
    "input[type=email],input[autocomplete=email],input[name=email],input[autocomplete=username]",
  password: "input[type=password]",
  code: "input[autocomplete=one-time-code],input[name=code],input[name=otp]",
};
const buttons = {
  signup: /^(sign up|create account|register|get started|join)$/i,
  verify: /^(verify|verify email|verify code|confirm email)$/i,
  logout: /^(sign ?out|log ?out)$/i,
  signin: /^(sign in|log in|login)$/i,
  continue: /^(next|continue|submit)$/i,
};
async function button(page: Page, re: RegExp) {
  return page
    .getByRole("button", { name: re })
    .or(page.getByRole("link", { name: re }))
    .filter({ visible: true })
    .first();
}
async function controls(page: Page, phase: Phase) {
  const map = new Map<string, Locator>();
  for (const key of Object.keys(inputs) as (keyof typeof inputs)[]) {
    if (phase === "logout" || (phase === "verify") !== (key === "code"))
      continue;
    const all = await page.locator(inputs[key]).filter({ visible: true }).all();
    for (const input of all) {
      if (!(await input.inputValue())) {
        map.set("fill " + key, input);
        break;
      }
    }
  }
  for (const action of [phase, "continue"] as const) {
    if (action === "complete" || (phase === "logout" && action === "continue"))
      continue;
    const found = await button(page, buttons[action]);
    if ((await found.isVisible()) && (await found.isEnabled()))
      map.set("click " + action, found);
  }
  return map;
}

async function getBenchmarkCode(d: Driver) {
  const { job, db, kek } = d;
  if (job.task !== "benchmark") throw new TaskFailed("External verification required");
  for (let attempt = 0; attempt < 20; attempt++) {
    await d.check();
    const [row] = await db
      .select()
      .from(messages)
      .where(
        and(
          eq(messages.identityId, job.identityId),
          eq(messages.deliveryId, "benchmark-" + job.id),
        ),
      );
    if (row) {
      const body = await decryptValue(
        kek,
        { ...row, workspaceId: job.workspaceId },
        "message",
      );
      const code = signupVerification("get_otp", {
        subject: row.subject,
        text: row.rich ? JSON.parse(body).text : body,
        truncated: row.truncated,
      }).otp;
      if (code) {
        await db
          .update(messages)
          .set({ readAt: new Date() })
          .where(and(eq(messages.id, row.id), isNull(messages.readAt)));
        return code;
      }
    }
    await sleep(1500);
  }
  throw new ProviderError("Benchmark verification failed");
}

export async function drive(
  d: Driver,
  connect = (url: string) => chromium.connectOverCDP(url, { timeout: 12000 }),
) {
  const { db, job } = d;
  // Defense in depth for leases issued by older workers. Only the isolated
  // exercise uses a disposable password, never a website login or API token.
  if (job.task !== "benchmark") throw new TaskFailed(localOnly);
  const { workspaceId, identityId, target } = job;
  const origin = new URL(target).origin;
  const password = randomBytes(24).toString("base64url") + "aA1!";
  const inbox = await activeInbox(db, workspaceId, identityId);
  if (inbox.email !== job.email) throw new TaskFailed("Mailbox changed");
  const owned = and(
    eq(jobs.id, job.id),
    eq(jobs.lease, job.lease!),
    eq(jobs.status, "running"),
  );
  for (const initial of ["signup", "signin"] as const) {
    await d.check();
    await d.session(initial, async (url) => {
      const browser = await connect(url).catch(() => {
        throw new ProviderError("Browser connection failed");
      });
      const close = () => {
        void browser.close().catch(() => {});
      };
      d.signal.addEventListener("abort", close, { once: true });
      try {
        const context = browser.contexts()[0];
        const page = context.pages()[0] ?? (await context.newPage());
        page.setDefaultTimeout(6000);
        await context.route("**/*", (route) => {
          const req = route.request(),
            dest = new URL(req.url());
          if (
            dest.protocol !== "https:" ||
            !accountService(dest.origin) ||
            /\.(local|internal|localhost|lan)$/.test(dest.hostname)
          )
            return route.abort();
          if (
            dest.origin !== origin &&
            (req.isNavigationRequest() ||
              !["GET", "HEAD"].includes(req.method())) &&
            !(
              dest.origin === "https://api.eachid.dev" &&
              dest.pathname === "/v1/exercise/" + job.id
            )
          )
            return route.abort();
          return route.continue();
        });
        const grant = newGrant();
        await db
          .update(jobs)
          .set({
            grantHash: digest(grant),
            expiresAt: new Date(Date.now() + 300000),
          })
          .where(owned);
        await page.addInitScript(
          ({ origin, id, grant, email, phase }) => {
            if (
              location.origin === origin &&
              ["/benchmark", "/benchmark/", "/benchmark/run"].includes(
                location.pathname,
              ) &&
              window.top === window
            )
              sessionStorage.setItem(
                "exercise:" + id,
                JSON.stringify({ grant, email, phase }),
              );
          },
          { origin, id: job.id, grant, email: job.email, phase: initial },
        );
        await page
          .goto(target + "?id=" + job.id, {
            waitUntil: "domcontentloaded",
            timeout: 20000,
          })
          .catch(() => {
            throw new TaskFailed("Browser navigation failed");
          });
        const submitted = new Set<Phase>();
        for (let step = 0; step < 24; step++) {
          await sleep(450);
          const state = await d.check();
          if (state.phase === "complete" || (state.phase === "signin" && initial === "signup"))
            return;
          const phase = state.phase;
          if (new URL(page.url()).origin !== origin)
            throw new TaskFailed("Review the destination");
          if (
            await page
              .locator("[role=alert]:visible")
              .filter({
                hasText:
                  /error|incorrect|invalid|failed|denied|expired|already/i,
              })
              .count()
          )
            throw new TaskFailed("The site reported an error");
          const options = await controls(page, phase);
          // Never offer submission while a supported field is still blank.
          if ([...options.keys()].some((key) => key.startsWith("fill "))) {
            for (const name of options.keys())
              if (name.startsWith("click ")) options.delete(name);
          }
          if (!options.size) {
            if (step > 6)
              throw new TaskFailed("The site requires an unsupported step");
            await sleep(500);
            continue;
          }
          // Only the normalized action names go to the model. No page text, screenshots, URLs or values.
          const { action, usage, reason } = await d.provider
            .decide(phase, [...options.keys()], d.signal, true)
            .catch(async (err) => {
              job.meter.incomplete = true;
              await d.saveMeter();
              throw err;
            });
          job.meter.calls.push(usage);
          await d.saveMeter();
          const control = options.get(action);
          if (!control) {
            if (reason === "Model response could not be read" || reason === "Model response incomplete")
              throw new ProviderError(reason);
            throw new TaskFailed(reason ?? "No suitable action");
          }
          const code =
            action === "fill code" ? await getBenchmarkCode(d) : undefined;
          await d.check();
          if (new URL(page.url()).origin !== origin)
            throw new TaskFailed("Review the destination");
          if (action.startsWith("fill ")) {
            await control.fill(
              action === "fill email"
                ? job.email
                : action === "fill password"
                  ? password
                  : code!,
            );
          } else {
            if (submitted.has(phase))
              throw new TaskFailed("Submission could not be confirmed. Check the site before retrying.");
            if (
              phase === "logout" ||
              (await page
                .locator(
                  "input:is([type=password],[type=email],[autocomplete=one-time-code]):visible",
                )
                .count())
            )
              submitted.add(phase);
            await control.click();
          }
        }
        throw new TaskFailed("Step limit reached");
      } finally {
        d.signal.removeEventListener("abort", close);
        await browser.close().catch(() => {});
      }
    });
  }
}
