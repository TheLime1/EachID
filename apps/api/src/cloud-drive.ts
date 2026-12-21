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
import { ProviderError, type providers, type AccountState } from "./cloud-provider";
import { handleAgreement } from "./cloud-agreements";
import { fillBirthday, profileBirthday } from "./cloud-birthday";
import { record } from "./failed-traces";
import { publicLogin, verifySignupEmail } from "./cloud-verification";
import { accountActions, matchingAccount } from "./cloud-actions";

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
  code: "input[autocomplete=one-time-code],input[name=code i],input[name=otp i],input[name=verificationCode i],input[name=verification_code i]",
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
  const handle = "user" + randomBytes(5).toString("hex");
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
        let emailStepComplete = false;
        let idleSteps = 0;
        const recentActions: string[] = [];
        let filledPassword = false;
        let submittedPassword = false;
        let signupSentAt: Date | undefined;
        let loginLink: string | undefined;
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
          if (!bench && await page.getByRole("heading", { name: /captcha|verify (?:that )?you(?: are|'re) (?:a )?human|are you (?:a )?(?:human|robot)/i })
            .or(page.locator('iframe[title*="captcha challenge" i],iframe[title*="challenge expires" i]'))
            .filter({visible: true}).count()) {
            record(job, { phase, step, event: "CAPTCHA required" });
            throw new TaskFailed("The site requires a CAPTCHA. Complete it privately.");
          }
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
              if (task !== "signup" || !submittedPassword ||
                  !signupSentAt || inbox.isForwarding || inbox.domainId || verifiedSignup)
                throw new TaskFailed("The site requires a verification code. Cloud stopped without reading your mail.");
              verifiedSignup = await verifySignupEmail(d, page, signupSentAt, inputs.code, loginLink);
              if (!verifiedSignup)
                throw new TaskFailed("Cloud could not confirm the signup verification code. Check the pending registration.");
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
          const accountState: AccountState | undefined = task === "benchmark" ? undefined : {
            goal: task, fields: { email: 0, password: 0, handle: 0 }, submitted: submitted.size > 0,
            emailStepComplete, recentActions: recentActions.slice(-8),
          };
          let account = accountState ? await accountActions(page, accountState) : undefined;
          const options = account?.options ?? await controls(page, phase);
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
            if (++idleSteps > 6)
              throw new TaskFailed("The site requires an unsupported step");
            await sleep(500);
            continue;
          }
          idleSteps = 0;
          let action: string;
          let reason: string | undefined;
          // A password confirmation looks like a repeated fill to the model.
          // The worker can verify the sole signup action against the live form below.
          if (task === "signup" && phase === "signup" && filledPassword &&
              options.size === 1 && options.has("click signup")) {
            action = "click signup";
            record(job, { phase, event: "Controls", step, controls: [action], action, state: accountState });
          } else {
            // Only normalized actions and state go to the model. No site text, URLs or values.
            const available = [...options.keys()];
            record(job, { phase, event: "Model input", step, controls: available, state: accountState });
            const decision = await d.provider
              .decide(phase, available, d.signal, bench, (model, instructions) => {
                if (job.meter.trace) Object.assign(job.meter.trace, { model, instructions });
              }, accountState)
              .catch(async (err) => {
                job.meter.incomplete = true;
                await d.saveMeter();
                throw err;
              });
            ({ action, reason } = decision);
            job.meter.calls.push(decision.usage);
            record(job, { phase, event: "Model decision", step, action: options.has(action) ? action : "stop" });
            await d.saveMeter();
          }
          let control = options.get(action);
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
          // Hydration or navigation may have replaced the form during the
          // model call. Recompute the authorized locator before using it.
          if (accountState) {
            account = await accountActions(page, { ...accountState, fields: { ...accountState.fields } });
            control = account.options.get(action);
            if (!control) continue;
          }
          recentActions.push(action);
          if (account && (action.startsWith("open ") || action === "choose email" || action === "advance email")) {
            if (action === "advance email" &&
                !await matchingAccount(control, account.fields, username, undefined, handle, false))
              throw new TaskFailed("Could not confirm the email step.");
            await control.click();
            if (action === "advance email") emailStepComplete = true;
            record(job, { phase, step, event: "Account navigation", action });
          } else if (action.startsWith("fill ")) {
            await control.fill(
              action === "fill email"
                ? username
                : action === "fill password"
                  ? password
                  : action === "fill handle" ? handle : code!,
            );
            if (action === "fill password") filledPassword = true;
            record(job, { phase, step, event: "Field filled", action });
          } else {
            if (submitted.has(phase))
              throw new TaskFailed("Submission could not be confirmed. Check the site before retrying.");
            // A signed-in page alone cannot prove a password was used. Only
            // save after a matching, unedited signup form was actually clicked.
            const matches = account && filledPassword &&
              await matchingAccount(control, account.fields, username, password, handle, emailStepComplete);
            const matchingForm = task === "signup" && phase === "signup" && matches;
            if (task === "signin" && !matches)
              throw new TaskFailed("Could not confirm the login. Sign-in was not submitted.");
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
              loginLink = await publicLogin(page, origin);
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
