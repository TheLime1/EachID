import { chromium, type Page, type Locator } from "playwright-core";
import { and, eq, isNull } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { accountService } from "@eachid/contracts";
import type { Phase } from "@eachid/contracts/browser";
import type { Database } from "./types";
import { browserJobs as jobs, vaultEntries, messages, inventory, identities } from "./schema";
import { activeInbox, checkBrowserLogin, site, digest, newGrant, type Job } from "./browser";
import { decryptValue } from "./crypto";
import { protectCredential, revealCredential } from "./vault-export";
import { signupVerification } from "./signup-verification";
import { ProviderError, type providers } from "./cloud-provider";
import { handleAgreement } from "./cloud-agreements";
import { fillBirthday, profileBirthday } from "./cloud-birthday";
import { record } from "./failed-traces";
import { verifyWavedash } from "./wavedash-verification";

export class TaskFailed extends Error {}
export type Driver = {
  db: Database;
  kek: CryptoKey;
  credentialKek?: CryptoKey;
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
    let found = await button(page, buttons[action]);
    if (action === "signup") {
      // A modal can leave its launcher visible behind the actual form.
      const submit = page.locator("form").filter({ has: page.locator("input[type=password]:visible") })
        .getByRole("button", { name: buttons.signup }).filter({ visible: true });
      if (await submit.count() === 1) found = submit;
    }
    if ((await found.isVisible()) && (await found.isEnabled()))
      map.set("click " + action, found);
  }
  return map;
}

// Read the specific form associated with the submit button. Never send the
// expected password to a second page context to make this comparison.
async function matchesSignup(
  control: Locator,
  username: string,
  password: string,
) {
  const form = await control.evaluate((button, emailSelector) => {
    if (
      !(
        button instanceof HTMLButtonElement ||
        button instanceof HTMLInputElement
      ) ||
      button.type !== "submit" ||
      !button.form
    )
      return null;
    const fields = Array.from(button.form.elements).filter(
      (el): el is HTMLInputElement =>
        el instanceof HTMLInputElement && !el.matches(":disabled"),
    );
    return {
      username: fields.find((el) => el.matches(emailSelector))?.value,
      passwords: fields
        .filter((el) => el.type === "password")
        .map((el) => el.value),
    };
  }, inputs.email);
  return (
    form?.username === username &&
    form.passwords.length > 0 &&
    form.passwords.every((value) => value === password)
  );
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
  const { db, job, credentialKek } = d;
  const { workspaceId, identityId, target, task } = job;
  if (task !== "benchmark" && (job.mode !== "cloud" || job.meter?.websiteTaskVersion !== 1 ||
      !credentialKek || site(target) !== target || job.phase !== task))
    throw new TaskFailed("Request a new Cloud task");
  const bench = task === "benchmark",
    origin = new URL(target).origin;
  const service = accountService(target)!;
  const birthday = task === "signup" ? profileBirthday() : undefined;
  let password = randomBytes(24).toString("base64url") + "aA1!",
    username = job.email;
  const inbox = await activeInbox(db, workspaceId, identityId);
  await checkBrowserLogin(db, inbox, job);
  // A Forward signup gets its own slot. The inventory trigger activates that
  // exact pending registration when the encrypted entry is inserted.
  const slot = inbox.isForwarding && task === "signup" ? job.id : "";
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
    if (!record) throw new TaskFailed("Vault login unavailable");
    const data = await revealCredential(credentialKek!, record);
    if (!("password" in data) || accountService(data.label)?.key !== service.key || data.identityId !== identityId)
      throw Error("Invalid Vault binding");
    if (inbox.isForwarding && data.username.includes("@") && data.username.toLowerCase() !== job.email)
      throw new TaskFailed("Check the saved login against the forwarding address");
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
        let phase: Phase = initial;
        record(job, { phase, event: "Browser connected" });
        page.on("response", response => {
          const request = response.request();
          if (new URL(response.url()).origin !== origin) return;
          if (request.isNavigationRequest() || request.method() === "POST")
            record(job, { phase, event: request.method() === "POST" ? "Form response" : "Document response",
              status: response.status() });
        });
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
        }
        record(job, { phase, event: "Navigation" });
        await page
          .goto(bench ? target + "?id=" + job.id : target, {
            waitUntil: "domcontentloaded",
            timeout: 20000,
          })
          .catch(() => {
            throw new TaskFailed("Browser navigation failed");
          });
        const submitted = new Set<Phase>();
        let openedSignup = false;
        let filledPassword = false;
        let submittedPassword = false;
        let signupSentAt: Date | undefined;
        let verifiedSignup = false;
        let agreementWaits = 0;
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
          let agreementDisabled = false;
          if (!bench) {
            const needsCode = await page
              .locator(inputs.code)
              .filter({ visible: true })
              .count();
            if (needsCode && phase !== "verify") {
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
            if (needsCode) {
              record(job, { phase, event: "Verification required", step });
              if (origin !== "https://wavedash.com" || task !== "signup" || !submittedPassword ||
                  !signupSentAt || inbox.isForwarding || inbox.domainId || verifiedSignup)
                throw new TaskFailed("The site requires a verification code. Cloud stopped without reading your mail.");
              verifiedSignup = await verifyWavedash(d, page, signupSentAt, inputs.code);
              if (!verifiedSignup)
                throw new TaskFailed("Cloud could not confirm the Wavedash email challenge. Check the pending registration.");
              continue;
            }
            // Updated agreements can cover a page that already shows the
            // account and logout button. Resolve them before declaring success.
            const agreement = await handleAgreement(page);
            if (agreement !== "none") record(job, { phase, event: "Agreement", result: agreement, step });
            if (agreement === "handled") {
              agreementWaits = 0;
              continue;
            }
            agreementDisabled = agreement === "disabled";
            if (
              !agreementDisabled &&
              (submitted.size || phase === "verify") &&
              (verifiedSignup || ((await (await button(page, buttons.logout)).isVisible()) &&
              (await page
                .getByText(username, { exact: true })
                .first()
                .isVisible())))
            ) {
              if (task === "signup") {
                if (!submittedPassword)
                  throw new TaskFailed("Could not verify the submitted login. No password saved.");
                const id = crypto.randomUUID();
                const envelope = await protectCredential(credentialKek!,
                  { id, workspaceId, identityId, label: service.label, revision: 1 },
                  { username, password },
                );
                await d.check();
                // Record the outcome with the credential. If ownership or the
                // lease changed after submission, roll back both writes.
                await db.transaction(async (tx) => {
                  const [running] = await tx
                    .update(jobs)
                    .set({ vaultId: id })
                    .where(owned)
                    .returning({ id: jobs.id });
                  if (!running) throw new TaskFailed("Task stopped");
                  const [saved] = await tx
                    .insert(vaultEntries)
                    .values({
                      id,
                      workspaceId,
                      identityId,
                      slot,
                      label: service.label,
                      serviceKey: service.key,
                      ...envelope,
                    })
                    .onConflictDoNothing()
                    .returning({ id: vaultEntries.id });
                  if (!saved) throw new TaskFailed("Existing Vault entry preserved");
                });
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
          // Handle the profile date locally, including forms that keep the
          // submit button disabled until every date component is selected.
          if (birthday && phase === "signup" && filledPassword && !submittedPassword) {
            const form = page.locator("form")
              .filter({ has: page.locator(inputs.email).filter({ visible: true }) })
              .filter({ has: page.locator(inputs.password).filter({ visible: true }) });
            if (await form.count() === 1) {
              const result = await fillBirthday(form, birthday).catch(() => "unsupported" as const);
              if (result !== "none") record(job, { phase, event: "Birthday", result, step });
              if (result === "private")
                throw new TaskFailed("This signup requires a real birth date. Enter it privately.");
              if (result === "unsupported")
                throw new TaskFailed("Could not confirm the birthday fields. Signup was not submitted.");
              if (result === "filled") continue;
            }
          }
          const options = await controls(page, phase);
          // Never offer submission while a supported field is still blank.
          if ([...options.keys()].some((key) => key.startsWith("fill "))) {
            agreementWaits = 0;
            for (const name of options.keys())
              if (name.startsWith("click ")) options.delete(name);
          } else if (agreementDisabled) {
            // Allow a scroll event to enable the control. Never force it or
            // submit a form while a required agreement is outstanding.
            if (++agreementWaits > 4)
              throw new TaskFailed("The site kept agreement acceptance disabled");
            continue;
          }
          if (!options.size) {
            record(job, { phase, event: "Controls", step, controls: [] });
            if (step > 6)
              throw new TaskFailed("The site requires an unsupported step");
            await sleep(500);
            continue;
          }
          // Only the normalized action names go to the model. No page text, screenshots, URLs or values.
          record(job, { phase, event: "Model input", step, controls: [...options.keys()] });
          const { action, usage, reason } = await d.provider
            .decide(phase, [...options.keys()], d.signal, bench, (model, instructions) => {
              if (job.meter.trace) Object.assign(job.meter.trace, { model, instructions });
            })
            .catch(async (err) => {
              job.meter.incomplete = true;
              await d.saveMeter();
              throw err;
            });
          job.meter.calls.push(usage);
          record(job, { phase, event: "Model decision", step, action: options.has(action) ? action : "stop" });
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
                ? username
                : action === "fill password"
                  ? password
                  : code!,
            );
            if (action === "fill password") filledPassword = true;
            record(job, { phase, step, event: "Field filled", action });
          } else {
            if (submitted.has(phase))
              throw new TaskFailed("Submission could not be confirmed. Check the site before retrying.");
            // A landing-page Sign up button opens the form. It is not a
            // credential submission and must not reserve an inventory slot.
            if (task === "signup" && action === "click signup" && !openedSignup && !filledPassword &&
                !await page.locator("input:visible:not([type=search],[type=button],[type=submit])").count() &&
                await control.evaluate(el =>
                  (el instanceof HTMLButtonElement && el.type === "button" && !el.form) ||
                  (el instanceof HTMLAnchorElement && el.origin === location.origin && !el.download &&
                    (!el.target || el.target === "_self") && !el.closest("form"))
                )) {
              openedSignup = true;
              record(job, { phase, step, event: "Signup link" });
              await control.click();
              continue;
            }
            // A signed-in page alone cannot prove a password was used. Only
            // save after a matching, unedited signup form was actually clicked.
            const matchingForm =
              task === "signup" &&
              phase === "signup" &&
              filledPassword &&
              (await matchesSignup(control, username, password));
            if (task === "signup") record(job, { phase, step, event: "Signup form",
              result: matchingForm ? "match" : filledPassword ? "mismatch" : "missing password" });
            // Do not create a passwordless or edited account that Cloud
            // would be unable to save and sign back into.
            if (task === "signup" && !matchingForm)
              throw new TaskFailed("Could not confirm the email and password. Signup was not submitted.");
            if (
              phase === "logout" ||
              (await page
                .locator(
                  "input:is([type=password],[type=email],[autocomplete=one-time-code]):visible",
                )
                .count())
            )
              submitted.add(phase);
            const registration = {
              workspaceId, identityId, serviceKey: service.key, service: service.label,
              slot, loginEmail: slot ? job.email : null,
              method: "password", status: "pending",
            };
            if (matchingForm) {
              // Lock the same mailbox as Vault saves. Two approved jobs must
              // never submit the same address before either records a login.
              await db.transaction(async tx => {
                await tx.select({ id: identities.id }).from(identities)
                  .where(and(eq(identities.workspaceId, workspaceId), eq(identities.id, identityId)))
                  .for("update");
                await checkBrowserLogin(tx, inbox, job);
                const [reserved] = await tx.insert(inventory).values(registration)
                  .onConflictDoNothing().returning({ id: inventory.id });
                if (!reserved) throw new TaskFailed("This registration already exists");
              });
              await d.check();
            }
            record(job, { phase, step, event: "Submit requested", action });
            if (matchingForm) signupSentAt = new Date();
            await control.click();
            record(job, { phase, step, event: "Click completed", action });
            if (matchingForm) {
              submittedPassword = true;
            }
          }
        }
        throw new TaskFailed("Step limit reached");
      } catch (error) {
        if (!(error instanceof ProviderError || error instanceof TaskFailed))
          record(job, { phase: job.meter.trace?.events.at(-1)?.phase ?? initial, event: "Browser error",
            result: error instanceof Error && error.name === "TimeoutError" ? "timeout" : "unexpected" });
        throw error;
      } finally {
        d.signal.removeEventListener("abort", close);
        await browser.close().catch(() => {});
      }
    });
  }
}
