import { chromium, type Page, type Locator } from "playwright-core";
import { and, eq, gte, desc, isNull } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { accountService } from "@eachid/contracts";
import type { Phase } from "@eachid/contracts/browser";
import type { Database } from "./types";
import { browserJobs as jobs, vaultEntries, messages } from "./schema";
import { activeInbox, digest, newGrant, type Job } from "./browser";
import { encryptValue, decryptValue } from "./crypto";
import { signupVerification } from "./signup-verification";
import type { providers } from "./cloud-provider";

export class Pause extends Error {}
export type Driver = {
  db: Database;
  kek: CryptoKey;
  job: Job;
  signal: AbortSignal;
  provider: ReturnType<typeof providers>;
  check: () => Promise<Job>;
  handoff: (reason: string) => Promise<void>;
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
  logout: /^(sign out|log out)$/i,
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

async function getCode(d: Driver) {
  const { job, db, kek } = d;
  const hostname = new URL(job.target).hostname.replace(/^www\./, "");
  for (let attempt = 0; attempt < 20; attempt++) {
    await d.check();
    const rows = await db
      .select()
      .from(messages)
      .where(
        and(
          eq(messages.identityId, job.identityId),
          gte(messages.receivedAt, job.startedAt!),
          job.task === "benchmark"
            ? eq(messages.deliveryId, "benchmark-" + job.id)
            : undefined,
        ),
      )
      .orderBy(desc(messages.receivedAt))
      .limit(10);
    for (const row of rows) {
      const from = row.fromAddress?.split("@")[1]?.toLowerCase();
      if (
        job.task !== "benchmark" &&
        from !== hostname &&
        !from?.endsWith("." + hostname)
      )
        continue;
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
        await db.update(messages).set({readAt:new Date()}).where(and(eq(messages.id,row.id),isNull(messages.readAt)));
        return code;
      }
    }
    await sleep(1500);
  }
  throw new Pause("Check email verification privately");
}

export async function drive(
  d: Driver,
  connect = (url: string) => chromium.connectOverCDP(url, { timeout: 12000 }),
) {
  const { db, job, kek } = d;
  const { workspaceId, identityId, target, task } = job;
  const bench = task === "benchmark",
    origin = new URL(target).origin;
  const service = accountService(target)!;
  let password = randomBytes(24).toString("base64url") + "aA1!",
    username = job.email;
  await activeInbox(db, workspaceId, identityId);
  if (task === "signin") {
    const [record] = await db
      .select()
      .from(vaultEntries)
      .where(
        and(
          eq(vaultEntries.id, job.vaultId!),
          eq(vaultEntries.workspaceId, workspaceId),
          eq(vaultEntries.identityId, identityId),
          eq(vaultEntries.serviceKey, service.key),
        ),
      );
    if (!record) throw new Pause("Vault login unavailable");
    const data = JSON.parse(await decryptValue(kek, record, "vault"));
    if (data.service !== service.key || data.identityId !== identityId)
      throw Error("Invalid Vault binding");
    username = data.username;
    password = data.password;
  }
  const owned = and(
    eq(jobs.id, job.id),
    eq(jobs.lease, job.lease!),
    eq(jobs.status, "running"),
  );
  for (const initial of bench ? (["signup", "signin"] as const) : [job.phase]) {
    await d.check();
    await d.session(initial, async (url) => {
      const browser = await connect(url).catch(() => {
        throw new Pause("Browser connection failed");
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
              bench &&
              dest.origin === "https://api.eachid.dev" &&
              dest.pathname === "/v1/exercise/" + job.id
            )
          )
            return route.abort();
          return route.continue();
        });
        if (bench) {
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
                ["/benchmark", "/benchmark/", "/benchmark/run"].includes(location.pathname) &&
                window.top === window
              )
                sessionStorage.setItem(
                  "exercise:" + id,
                  JSON.stringify({ grant, email, phase }),
                );
            },
            { origin, id: job.id, grant, email: job.email, phase: initial },
          );
        }
        await page
          .goto(bench ? target + "?id=" + job.id : target, {
            waitUntil: "domcontentloaded",
            timeout: 20000,
          })
          .catch(() => {
            throw new Pause("Browser navigation failed");
          });
        let phase: Phase = initial;
        const submitted = new Set<Phase>();
        for (let step = 0; step < 24; step++) {
          await sleep(450);
          const state = await d.check();
          if (bench) {
            if (
              state.phase === "complete" ||
              (state.phase === "signin" && initial === "signup")
            )
              return;
            phase = state.phase;
          }
          if (new URL(page.url()).origin !== origin)
            throw new Pause("Review the destination");
          if (
            await page
              .locator("[role=alert]:visible")
              .filter({
                hasText:
                  /error|incorrect|invalid|failed|denied|expired|already/i,
              })
              .count()
          )
            throw new Pause("Review the site response privately");
          if (!bench) {
            if (
              (await page
                .locator(inputs.code)
                .filter({ visible: true })
                .count()) &&
              phase !== "verify"
            ) {
              const now = new Date();
              await db
                .update(jobs)
                .set({
                  phase: "verify",
                  phaseAt: now,
                  timings: {
                    ...state.timings,
                    [phase]: now.getTime() - state.phaseAt!.getTime(),
                  },
                })
                .where(owned);
              phase = "verify";
            }
            if (
              submitted.size &&
              (await (await button(page, buttons.logout)).isVisible()) &&
              (await page
                .getByText(username, { exact: true })
                .first()
                .isVisible())
            ) {
              if (task === "signup") {
                const id = crypto.randomUUID();
                const envelope = await encryptValue(
                  kek,
                  workspaceId,
                  id,
                  JSON.stringify({
                    username,
                    password,
                    identityId,
                    service: service.key,
                  }),
                  "vault",
                );
                await d.check();
                const [saved] = await db
                  .insert(vaultEntries)
                  .values({
                    id,
                    workspaceId,
                    identityId,
                    label: service.label,
                    serviceKey: service.key,
                    ...envelope,
                  })
                  .onConflictDoNothing()
                  .returning({ id: vaultEntries.id });
                if (!saved) throw new Pause("Existing Vault entry preserved");
              }
              if (state.phase === phase)
                await db
                  .update(jobs)
                  .set({
                    timings: {
                      ...state.timings,
                      [phase]: Date.now() - state.phaseAt!.getTime(),
                    },
                  })
                  .where(owned);
              return;
            }
          }
          const options = await controls(page, phase);
          // Never offer submission while a supported field is still blank.
          if ([...options.keys()].some((key) => key.startsWith("fill "))) {
            for (const name of options.keys())
              if (name.startsWith("click ")) options.delete(name);
          }
          if (!options.size) {
            if (step > 6) {
              await d.handoff("Complete the private challenge, then resume");
              continue;
            }
            await sleep(500);
            continue;
          }
          // Only the normalized action names go to the model. No page text, screenshots, URLs or values.
          const { action, usage, reason } = await d.provider
            .decide(phase, [...options.keys()], d.signal, bench)
            .catch(async (err) => {
              job.meter.incomplete = true;
              await d.saveMeter();
              throw err;
            });
          job.meter.calls.push(usage);
          await d.saveMeter();
          const control = options.get(action);
          if (!control) {
            await d.handoff(
              reason ?? "Review this step privately, then resume",
            );
            continue;
          }
          const code = action === "fill code" ? await getCode(d) : undefined;
          await d.check();
          if (new URL(page.url()).origin !== origin)
            throw new Pause("Review the destination");
          if (action.startsWith("fill ")) {
            await control.fill(
              action === "fill email"
                ? username
                : action === "fill password"
                  ? password
                  : code!,
            );
          } else {
            if (submitted.has(phase)) {
              await d.handoff("Check the result privately before continuing");
              continue;
            }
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
        throw new Pause("Step limit reached");
      } finally {
        d.signal.removeEventListener("abort", close);
        await browser.close().catch(() => {});
      }
    });
  }
}
