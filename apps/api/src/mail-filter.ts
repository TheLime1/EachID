import { hasPromotionalText } from "@eachid/contracts/verification";
import { and, asc, eq, gt, isNull } from "drizzle-orm";
import { decryptValue } from "./crypto";
import { identities, messages } from "./schema";
import type { Database } from "./types";

// Existing bodies are encrypted. Classify once in bounded batches without marking
// mail read or rewriting its contents. Unreadable messages stay visible.
export async function classifyLegacyMail(db: Database, kek: CryptoKey) {
  let cursor: string | undefined;
  for (;;) {
    const rows = await db.select({ mail: messages, workspaceId: identities.workspaceId })
      .from(messages).innerJoin(identities, eq(identities.id, messages.identityId))
      .where(and(isNull(messages.isSpam), cursor ? gt(messages.id, cursor) : undefined))
      .orderBy(asc(messages.id)).limit(20);
    for (const { mail, workspaceId } of rows) {
      cursor = mail.id;
      const body = await decryptValue(kek, { ...mail, workspaceId }, "message").catch(() => null);
      if (body === null) continue;
      await db.update(messages).set({ isSpam: hasPromotionalText(mail.subject, body) })
        .where(and(eq(messages.id, mail.id), isNull(messages.isSpam)));
    }
    if (rows.length < 20) return;
  }
}
