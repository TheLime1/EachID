import { accountService, sharedDomain } from "@eachid/contracts";
import { and, eq, exists, gte, isNull, lte, ne, notExists, sql } from "drizzle-orm";
import { parse } from "tldts";
import { z } from "zod";
import { site } from "./browser";
import type { Driver } from "./cloud-drive";
import { decryptValue } from "./crypto";
import { browserJobs as jobs, identities, inventory, messages } from "./schema";
import { signupVerification } from "./signup-verification";

const signup = /\b(?:sign[ -]?up|registration|activation|verification code|email confirmation|(?:verify|confirm|activate) (?:your |my |this )?(?:email|account))\b/i;
const otherPurpose = /\b(?:sign[ -]?in|log[ -]?(?:in|on)|recovery|reset|recover|forgot(?:ten)?|password change|change (?:your )?password|two[ -]?(?:step|factor)|2fa|mfa|payment|purchase|transaction|withdrawal)\b/i;

function challenge(subject: string, text: string) {
  const content = subject + "\n" + text;
  if (!signup.test(content) || otherPurpose.test(content)) return null;
  const result = signupVerification("get_otp", { subject, text, truncated: false });
  const token = /\bverification code:\s*([a-z]{5})\s*$/i.exec(subject)?.[1];
  if (result.otp) return token ? null : result.otp;
  // The shared extractor excludes all-letter words. Accept a five-letter
  // token only when explicitly labelled in the subject and repeated in text.
  if (result.reason !== "not_found" || !token) return null;
  return new RegExp("\\b" + token + "\\b").test(text.replace(/https?:\/\/\S+/gi, "")) ? token : null;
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
        !row.fromAddress || !z.email().safeParse(row.fromAddress).success) return null;
    const source = parse(row.fromAddress.split("@")[1], { allowPrivateDomains: true });
    if (source.isPrivate || source.domain !== target.domain) return null;
    const body = await decryptValue(d.kek, { ...row, workspaceId: job.workspaceId }, "message");
    const code = challenge(row.subject, row.rich ? JSON.parse(body).text : body);
    if (!code) return null;
    await d.check();
    // Check the live registration and ambiguity again, atomically with claiming
    // this message. Never replay a previously consumed challenge.
    const other = db.select({ id: messages.id }).from(messages).where(and(matching, ne(messages.id, row.id)));
    const [claimed] = await db.update(messages).set({ readAt: new Date() })
      .where(and(eq(messages.id, row.id), isNull(messages.readAt), exists(active), notExists(other)))
      .returning({ id: messages.id });
    return claimed ? code : null;
  }
  return null;
}
