import { accountService, sharedDomain } from "@eachid/contracts";
import { and, eq, exists, gte, isNull, lte, ne, notExists, sql } from "drizzle-orm";
import { parse } from "tldts";
import { z } from "zod";
import { site } from "./browser";
import type { Driver } from "./cloud-drive";
import { ProviderError } from "./cloud-provider";
import { decryptValue } from "./crypto";
import { record } from "./failed-traces";
import { browserJobs as jobs, identities, inventory, messages } from "./schema";
import { signupVerification } from "./signup-verification";

const signup = /\b(?:sign[ -]?up|registration|activation|verification code|email confirmation|(?:verify|confirm|activate) (?:your |my |this )?(?:email|account))\b/i;
const otherPurpose = /\b(?:sign[ -]?in|log[ -]?(?:in|on)|recovery|reset|recover|forgot(?:ten)?|password change|change (?:your )?password|two[ -]?(?:step|factor)|2fa|mfa|payment|purchase|transaction|withdrawal)\b/i;

// Ignore a standalone disclaimer only for the purpose check. The model gets
// the original email, including the footer, without markup or attachments.
const disclaimer = /^[ \t]*if you didn['’]t just try to sign up or sign in to [\w .-]{1,80}, you can safely ignore this email\.[ \t]*$/gim;

async function challenge(d: Driver, subject: string, text: string) {
  await d.check();
  const decision = await d.provider.verifySignup({ subject, text }, d.signal).catch(async () => {
    d.job.meter.incomplete = true;
    await d.saveMeter();
    throw new ProviderError("Signup email verification unavailable");
  });
  d.job.meter.calls.push(decision.usage);
  await d.saveMeter();
  if (decision.failed) throw new ProviderError("Signup email verification unavailable");

  // The model may recognize a layout the shared parser cannot. Still reject
  // conflicts and require the exact value in the message, outside any URL.
  const code = decision.code;
  if (!code || !/^[a-zA-Z0-9]{4,8}$/.test(code)) return null;
  const labelled = /\bverification code:\s*([a-z]{4,8})\s*$/i.exec(subject)?.[1];
  if (labelled && labelled !== code) return null;
  const check = signupVerification("get_otp", { subject, text, truncated: false });
  if (check.otp) return check.otp === code ? code : null;
  if (check.reason !== "not_found") return null;
  const plain = ((/\d/.test(code) ? subject + "\n" : "") + text.replace(disclaimer, ""))
    .replace(/https?:\/\/\S+/gi, " ");
  const token = /^\d+$/.test(code) ? code.split("").join("[ -]?") : code;
  return new RegExp("(?<![\\w/-])" + token + "(?![\\w/-])").test(plain) ? code : null;
}

// The caller supplies the instant immediately before clicking a matched
// password signup form. The destination is always the job's original site.
// From is a selector, never permission to follow links or change destinations.
export async function signupCode(d: Driver, since: Date): Promise<string | null> {
  const { db, job } = d;
  if (job.task !== "signup" || job.mode !== "cloud" || job.meter.websiteTaskVersion !== 1 ||
      !job.lease || !job.startedAt || !job.email.endsWith("@" + sharedDomain) ||
      !Number.isFinite(since.getTime()) || since < job.startedAt || since.getTime() > Date.now() ||
      site(job.target) !== job.target) return null;
  const host = new URL(job.target).hostname;
  const target = parse(host, { allowPrivateDomains: true });
  if (!target.domain || !target.isIcann || target.isPrivate) return null;
  const active = db.select({ id: jobs.id }).from(jobs)
    .innerJoin(identities, and(eq(identities.id, jobs.identityId), eq(identities.workspaceId, jobs.workspaceId),
      eq(identities.email, jobs.email), eq(identities.isForwarding, false), isNull(identities.domainId)))
    .innerJoin(inventory, and(eq(inventory.workspaceId, jobs.workspaceId), eq(inventory.identityId, jobs.identityId),
      eq(inventory.serviceKey, accountService(job.target)!.key), eq(inventory.slot, ""),
      eq(inventory.method, "password"), eq(inventory.status, "pending"), gte(inventory.createdAt, jobs.startedAt)))
    .where(and(eq(jobs.id, job.id), eq(jobs.lease, job.lease), eq(jobs.status, "running"),
      eq(jobs.mode, "cloud"), eq(jobs.task, "signup"), eq(jobs.phase, "verify"),
      eq(jobs.workspaceId, job.workspaceId), eq(jobs.identityId, job.identityId),
      eq(jobs.email, job.email), eq(jobs.target, job.target), isNull(jobs.vaultId)));
  if (!(await active).length) return null;

  const sender = sql`lower(split_part(${messages.fromAddress}, '@', 2))`;
  const matching = and(eq(messages.identityId, job.identityId), isNull(messages.originalRecipient),
    gte(messages.ingestedAt, since), gte(messages.receivedAt, since),
    lte(messages.receivedAt, new Date(since.getTime() + 60_000)),
    sql`(${sender} = ${host} or ${sender} like ${"%." + host})`);
  for (let attempt = 0; attempt < 30 && Date.now() - since.getTime() < 60_000; attempt++) {
    await d.check();
    const rows = await db.select().from(messages).where(matching).limit(2);
    if (!rows.length) {
      await Bun.sleep(1000);
      continue;
    }
    const [row] = rows;
    if (rows.length !== 1 || row.isSpam || row.readAt || row.truncated ||
        !row.fromAddress || !z.email().safeParse(row.fromAddress).success) break;
    const source = parse(row.fromAddress.split("@")[1], { allowPrivateDomains: true });
    if (source.isPrivate || source.domain !== target.domain) return null;
    const body = await decryptValue(d.kek, { ...row, workspaceId: job.workspaceId }, "message");
    const text: string = row.rich ? JSON.parse(body).text : body;
    const content = row.subject + "\n" + text.replace(disclaimer, "");
    if (!signup.test(content) || otherPurpose.test(content)) {
      record(job, { phase: "verify", event: "Verification email declined" });
      return null;
    }
    // Claim before sharing the email so competing reads cannot dispatch it twice.
    const other = db.select({ id: messages.id }).from(messages).where(and(matching, ne(messages.id, row.id)));
    const eligible = and(eq(messages.id, row.id), exists(active), notExists(other));
    const [claimed] = await db.update(messages).set({ readAt: new Date() })
      .where(and(eligible, isNull(messages.readAt)))
      .returning({ id: messages.id });
    if (!claimed) break;
    record(job, { phase: "verify", event: "Verification message matched" });
    const code = await challenge(d, row.subject, text);
    if (!code) {
      record(job, { phase: "verify", event: "Verification email declined" });
      return null;
    }
    // A new email, cancellation or changed registration invalidates the result.
    await d.check();
    const [current] = await db.select({ id: messages.id }).from(messages).where(eligible);
    if (current) return code;
    break;
  }
  record(job, { phase: "verify", event: "No unique verification message" });
  return null;
}
