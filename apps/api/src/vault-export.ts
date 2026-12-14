import { eq } from "drizzle-orm";
import { accountService } from "@eachid/contracts";
import { decryptValue } from "./crypto";
import { vaultEntries } from "./schema";
import type { Database } from "./types";

type Entry = typeof vaultEntries.$inferSelect;
export async function openEntry(kek: CryptoKey, row: Entry) {
  const value = await decryptValue(kek, row, "vault");
  const { id, label, identityId, serviceKey } = row;
  if (!identityId) return { id, label, value };
  const account = JSON.parse(value);
  if (
    account.identityId !== identityId ||
    account.service !== serviceKey ||
    typeof account.username !== "string" ||
    typeof account.password !== "string"
  )
    throw new Error("Invalid account metadata");
  return {
    id,
    label,
    identityId,
    username: account.username as string,
    password: account.password as string,
  };
}

// Password-manager CSV must preserve quotes, line breaks and leading symbols.
const quote = (field: string) => '"' + field.replaceAll('"', '""') + '"';
export async function exportVault(
  db: Database,
  kek: CryptoKey,
  workspaceId: string,
  format: "csv" | "txt",
) {
  const csv = format === "csv";
  const parts: string[] = csv ? ["website,username,password\r\n"] : [];
  // One consistent snapshot, independent of the directory search or current page.
  // Finish authenticating every record before returning any part of the file.
  const count = await db.transaction(
    async (tx) => {
      const batch = 100;
      for (let offset = 0; ; offset += batch) {
        const rows = await tx
          .select()
          .from(vaultEntries)
          .where(eq(vaultEntries.workspaceId, workspaceId))
          .orderBy(vaultEntries.createdAt, vaultEntries.id)
          .limit(batch)
          .offset(offset);
        const lines = await Promise.all(
          rows.map(async (row) => {
            const entry = await openEntry(kek, row);
            const service = accountService(entry.label);
            const website = service?.key.includes(".")
              ? "https://" + service.key
              : entry.label;
            const username = entry.username ?? "";
            const password = entry.password ?? entry.value;
            return csv
              ? [website, username, password].map(quote).join(",") + "\r\n"
              : `Website: ${website}\r\nUsername: ${username}\r\nPassword: ${password}\r\n\r\n`;
          }),
        );
        parts.push(lines.join(""));
        if (rows.length < batch) return offset + rows.length;
      }
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
  if (!count) return null;
  return new Blob(parts, {
    type: csv ? "text/csv;charset=utf-8" : "text/plain;charset=utf-8",
  });
}
