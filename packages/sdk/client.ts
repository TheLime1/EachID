import {
  importVaultSecret,
  encryptedLogin,
  encryptedReplacement,
  openCredential,
  type VaultConfig,
  type EncryptedEntry,
  type UnlockedVault,
} from "./vault.js";
import {
  productionApi,
  workspaceRequest,
  apiOrigin,
  type TokenProvider,
} from "./index";

export type Mailbox = {
  id: string;
  name: string;
  email: string;
  agent: string;
  icon: string;
  color: string;
  isForwarding?: boolean;
};
type ForwardingSource = {
  email: string;
  provider: "manual" | "outlook";
  services: string[];
  testedAt?: string;
};
export type Page<T> = { items: T[]; total: number };
type Search = { page?: number; size?: number; q?: string };
type Filters = Search & { inbox?: string };
type InventoryDetails = {
  status: "pending" | "active" | "suspended" | "closed";
  method: "password" | "passwordless" | "sso" | "unknown";
};
type InventoryInput = InventoryDetails & {
  loginEmail?: string | null;
  accountLabel?: string | null;
  identityId: string;
  service: string;
  username?: string | null;
};
export type InventoryEntry = InventoryInput & {
  revision: number | null;
  vaultId: string | null;
  username: string | null;
  isForwarding: boolean;
  id: string;
  email: string;
  name: string;
  hasPassword: boolean;
  createdAt: string;
  updatedAt: string;
};
type Contact = {
  accountId?: string;
  loginEmail?: string;
  accountLabel?: string;
  identityId: string;
  service: string;
  password: string;
  username?: string;
  status?: InventoryDetails["status"];
};
export type VaultReveal = { confirmPlaintext: true } & (
  | ((
      | { service: string; inbox?: string }
      | { inbox: string; service?: string }
    ) & {
      size?: number;
      after?: string;
      credentialIds?: never;
      accountIds?: never;
    })
  | ((
      | { credentialIds: string[]; accountIds?: never }
      | { accountIds: string[]; credentialIds?: never }
    ) & { service?: string; inbox?: string; size?: never; after?: never })
);
export type VaultLogin = {
  id: string;
  accountId: string;
  identityId: string;
  email: string;
  service: string;
  username: string;
  password: string;
};
type Entry = {
  accountId: string | null;
  id: string;
  label: string;
  revision: number;
  createdAt: string;
  identityId: string | null;
};
type Message = {
  id: string;
  subject: string;
  sender: string;
  senderName: string | null;
  recipient: string;
  receivedAt: string;
};
type Domain = {
  id: string;
  name: string;
  verifiedAt: string | null;
  routingVerifiedAt: string | null;
  lastCheckedAt: string | null;
  nextCheckAt: string;
  verification: { type: "TXT"; name: string; value: string };
};
type Event = {
  id: string;
  identityId: string | null;
  email: string | null;
  clientId: string | null;
  action: string;
  success: boolean;
  createdAt: string;
};
type Preferences = {
  /** @deprecated Domains are selected per request. */
  domain: string | null;
  automatic: boolean;
  prefix: string | null;
  domains: string[];
};
type Webhook = { id: string; host: string; identityId: string | null };
type Task = {
  identityId: string;
  task: "signup" | "signin" | "benchmark";
  mode: "cloud" | "local";
  website?: string;
  accountId?: string;
  loginEmail?: string;
  idempotencyKey: string;
};
type Run = Pick<Task, "identityId" | "mode" | "task"> & {
  id: string;
  status: string;
  phase: string;
  credentialSaved?: boolean | null;
  credits: number;
  pendingCredits: boolean;
  creditsWaived: boolean;
  startedAt: string | null;
  endedAt: string | null;
  reason: string | null;
  target: string;
  email: string;
};
type Usage = {
  from: string;
  until: string;
  plan: string;
  started: number;
  succeeded: number;
  failed: number;
  cancelled: number;
  sessions: number;
  modelCalls: number;
  creditsUsed: number;
  creditsIncluded: number | null;
  creditsRemaining: number | null;
  pending: boolean;
  daily: { date: string; credits: number }[];
  nextPaymentAt: string | null;
  cancelAtPeriodEnd: boolean | null;
  manageUrl: string | null;
};
type Query = Record<string, string | number | boolean | undefined>;
const key = (id: string) => {
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id))
    throw new Error("Expected an EachID UUID.");
  return id;
};

export class EachID {
  #base: string;
  #token: TokenProvider;
  constructor(token: string | TokenProvider, baseUrl = productionApi) {
    this.#base = apiOrigin(baseUrl);
    this.#token = typeof token === "string" ? async () => token : token;
  }
  private call<T>(
    path: string,
    method = "GET",
    body?: unknown,
    filters: Query = {},
    retryKey?: string,
  ) {
    const query = new URLSearchParams();
    for (const [k, v] of Object.entries(filters))
      if (v !== undefined) query.set(k, String(v));
    return workspaceRequest<T>(
      this.#base,
      this.#token,
      "/v1/" + path,
      method,
      body,
      query,
      retryKey,
    );
  }
  inboxPrefix() {
    return this.call<{ prefix: string | null }>("inbox-prefix");
  }
  forwarding() {
    return this.call<{
      destination: string;
      sources: ForwardingSource[];
    }>("forwarding");
  }
  testForwarding(email: string, check = false) {
    return this.call<{ subject: string } | { received: boolean }>(
      "forwarding/test",
      "POST",
      { email, check },
    );
  }
  setForwardingSource(email: string, services: string[]) {
    return this.call<ForwardingSource>("forwarding/sources", "POST", {
      email,
      services,
    });
  }
  removeForwardingSource(email: string) {
    return this.call<void>("forwarding/sources", "DELETE", { email });
  }
  listIdentities(query: Search = {}) {
    return this.call<Page<Mailbox>>("identities", "GET", undefined, {
      page: 1,
      ...query,
    });
  }
  createAgent(
    input: { name: string; email: string; icon?: string; color?: string },
    idempotencyKey: string,
  ) {
    return this.call<Mailbox>("agents", "POST", input, {}, key(idempotencyKey));
  }
  updateAgent(
    id: string,
    changes: { name?: string; icon?: string; color?: string },
  ) {
    return this.call<Mailbox>("identities/" + key(id), "PATCH", {
      ...changes,
      agent: changes.name,
    });
  }
  provisionInboxes(input: {
    service: string;
    idempotencyKey: string;
    count?: number;
    domain?: string;
    /** Use a suitable mailbox for another service by default. Names and addresses always request new mailboxes. */
    reuse?: boolean;
    /** @deprecated Accepted for compatibility and ignored. */
    remember?: boolean;
    names?: string[];
    addresses?: string[];
    icon?: string;
  }) {
    return this.call<
      | { results: (Mailbox | { error: string })[] }
      | { needs: string; domains?: string[]; prefix?: string; url?: string }
    >("inboxes/provision", "POST", input);
  }
  inboxPreferences() {
    return this.call<Preferences>("inboxes/preferences");
  }
  setInboxPreferences({
    automatic,
  }: {
    automatic: boolean;
    /** @deprecated Domain preferences are ignored. */
    domain?: string | null;
  }) {
    return this.call<Preferences>("inboxes/preferences", "PATCH", {
      automatic,
    });
  }
  listMessages(query: Filters & { unread?: boolean } = {}) {
    return this.call<
      Page<Message & { mailbox: Mailbox; readAt: string | null }>
    >("messages", "GET", undefined, {
      page: 1,
      ...query,
      unread: query.unread || undefined,
    });
  }
  readMessage(id: string, html = false) {
    return this.call<
      Message & { text: string; html?: string; truncated: boolean }
    >("messages/" + key(id), "GET", undefined, {
      format: html ? "html" : undefined,
    });
  }
  /** Wait once for matching mail metadata. Reading the message is a separate action. */
  waitForMessage(
    inbox: string,
    {
      sender,
      since,
      timeoutSeconds,
      originalRecipient,
    }: {
      originalRecipient?: string;
      sender?: string;
      since?: string;
      timeoutSeconds?: number;
    } = {},
  ) {
    if (
      timeoutSeconds !== undefined &&
      (!Number.isInteger(timeoutSeconds) ||
        timeoutSeconds < 1 ||
        timeoutSeconds > 60)
    )
      throw new RangeError("timeoutSeconds must be an integer from 1 to 60.");
    return this.call<
      | { timedOut: true; message: null }
      | { timedOut: false; ambiguous: true; message: null }
      | {
          timedOut: false;
          message: Pick<Message, "id" | "sender" | "receivedAt">;
        }
    >("messages/wait", "POST", {
      inbox: key(inbox),
      sender,
      since,
      timeoutSeconds,
      originalRecipient,
    });
  }
  /** Mark every message in the mailbox as read. Omit the ID for all mailboxes. */
  markAllAsRead(inbox?: string) {
    return this.call<{ updated: number }>(
      "messages/read-all",
      "POST",
      inbox === undefined ? {} : { inbox: key(inbox) },
    );
  }
  deleteMessage(id: string) {
    return this.call<void>("messages/" + key(id), "DELETE");
  }
  listInventory(
    query: Filters &
      Partial<InventoryDetails> & {
        service?: string;
        id?: string;
        vaultId?: string;
        loginEmail?: string;
      } = {},
  ) {
    const {
      page,
      size,
      q,
      inbox,
      status,
      method,
      service,
      id,
      vaultId,
      loginEmail,
    } = query;
    return this.call<Page<InventoryEntry>>("inventory", "GET", undefined, {
      page,
      size,
      q,
      inbox: inbox === undefined || inbox.includes("@") ? inbox : key(inbox),
      id: id && key(id),
      vaultId: vaultId && key(vaultId),
      loginEmail,
      status,
      method,
      service,
    });
  }
  createInventoryEntry({
    identityId,
    service,
    status,
    method,
    username,
    loginEmail,
    accountLabel,
  }: InventoryInput) {
    return this.call<InventoryEntry>("inventory", "POST", {
      identityId: key(identityId),
      service,
      status,
      method,
      username,
      loginEmail,
      accountLabel,
    });
  }
  updateInventoryEntry(
    id: string,
    {
      status,
      method,
      username,
      loginEmail,
      accountLabel,
    }: InventoryDetails &
      Pick<InventoryInput, "username" | "loginEmail" | "accountLabel">,
  ) {
    return this.call<InventoryEntry>("inventory/" + key(id), "PATCH", {
      status,
      method,
      username,
      loginEmail,
      accountLabel,
    });
  }
  /** Remove a record only when it has no linked Vault login. */
  deleteInventoryEntry(id: string) {
    return this.call<{ id: string }>("inventory/" + key(id), "DELETE");
  }
  listVault(
    query: Filters & {
      service?: string;
      standalone?: boolean;
      id?: string;
      accountId?: string;
    } = {},
  ) {
    return this.call<Page<Entry & { mailbox: Mailbox | null }>>(
      "vault",
      "GET",
      undefined,
      {
        page: 1,
        ...query,
        standalone: query.standalone ? 1 : undefined,
      },
    );
  }
  #vault?: UnlockedVault;
  async unlockVault(secret: string, options?: { requireReadOnlyToken: boolean }) {
    this.lockVault();
    const local = await importVaultSecret(secret);
    const config = await this.call<VaultConfig>("vault/config");
    if (options?.requireReadOnlyToken &&
        (config.permissions?.reveal !== true || config.permissions.save !== false))
      throw new Error("Expected a read-only Vault token.");
    if (local.keyId !== config.keyId)
      throw new Error(
        "Check your Vault key or complete setup in the dashboard.",
      );
    this.#vault = { ...local, workspaceId: config.workspaceId };
  }
  lockVault() {
    this.#vault = undefined;
  }
  private unlocked() {
    if (!this.#vault) throw new Error("Unlock Vault locally first.");
    return this.#vault;
  }
  async saveAccount(input: Contact) {
    const body = await encryptedLogin(this.unlocked(), input);
    return this.call<Entry>("vault", "POST", body);
  }
  async revealAccounts(input: VaultReveal) {
    const vault = this.unlocked();
    const result = await this.call<{
      items: (EncryptedEntry & { accountId: string; email: string })[];
      nextCursor: string | null;
    }>("vault/reveal", "POST", input);
    const items: VaultLogin[] = await Promise.all(
      result.items.map(async (row) => {
        const login = await openCredential(vault, row);
        if (!row.identityId || !("username" in login))
          throw new Error("Expected a Vault login.");
        return {
          id: row.id,
          identityId: row.identityId,
          service: row.label,
          accountId: row.accountId,
          email: row.email,
          ...login,
        };
      }),
    );
    return { items, nextCursor: result.nextCursor };
  }
  private async encryptedEntry(id: string) {
    const row = await this.call<EncryptedEntry>("vault/" + key(id));
    if (row.id !== id.toLowerCase()) throw new Error("Incorrect Vault entry.");
    return row;
  }
  async revealAccount(id: string) {
    return openCredential(this.unlocked(), await this.encryptedEntry(id));
  }
  async updatePassword(
    id: string,
    input: {
      password: string;
      revision: number;
      reason: "change" | "recovery";
    },
  ) {
    const body = await encryptedReplacement(
      this.unlocked(),
      await this.encryptedEntry(id),
      input,
    );
    return this.call<Pick<Entry, "id" | "revision" | "identityId">>(
      "vault/" + key(id) + "/password",
      "PATCH",
      body,
    );
  }
  deleteAccount(id: string) {
    return this.call<void>("vault/" + key(id), "DELETE");
  }
  listDomains() {
    return this.call<Domain[]>("domains");
  }
  addDomain(name: string) {
    return this.call<Domain>("domains", "POST", { name });
  }
  domainSetup(id: string) {
    return this.call<Record<string, unknown>>("domains/" + key(id) + "/setup");
  }
  verifyDomain(id: string) {
    return this.call<Domain>("domains/" + key(id) + "/verify", "POST");
  }
  removeDomain(id: string, confirmDomain?: string) {
    return this.call<void>(
      "domains/" + key(id),
      "DELETE",
      confirmDomain ? { confirmDomain } : undefined,
    );
  }
  listHistory(query: Filters = {}) {
    return this.call<Page<Event>>("history", "GET", undefined, query);
  }
  listWebhooks() {
    return this.call<
      (Webhook & {
        email: string | null;
        createdAt: string;
        last: {
          attempts: number;
          delivered: boolean;
          nextAt: string | null;
        } | null;
      })[]
    >("webhooks");
  }
  createWebhook(url: string, identityId?: string) {
    return this.call<Webhook & { secret: string }>("webhooks", "POST", {
      url,
      identityId,
    });
  }
  /** Send one signed test event without mailbox data. */
  testWebhook(id: string) {
    return this.call<{ id: string; delivered: true }>(
      "webhooks/" + key(id) + "/test",
      "POST",
    );
  }
  deleteWebhook(id: string) {
    return this.call<void>("webhooks/" + key(id), "DELETE");
  }
  cloudTasks(
    query: { page?: number; status?: "active" | "finished" | "all" } = {},
  ) {
    return this.call<
      Page<Run> & {
        active: number;
        running: number;
        queued: number;
        pending: number;
      }
    >("browser/cloud", "GET", undefined, query);
  }
  /** Usage for a UTC month (YYYY-MM). Defaults to the current month. */
  cloudUsage(month?: string) {
    return this.call<Usage>("browser/usage", "GET", undefined, { month });
  }
  notifications() {
    return this.call<{
      items: Pick<Run, "id" | "task" | "endedAt" | "status" | "target">[];
    }>("browser/notifications");
  }
  checkSubscription() {
    return this.call<{ active: boolean; linked?: boolean; checkout?: string }>(
      "browser/subscription",
      "POST",
    );
  }
  requestBrowserTask(task: Task) {
    if (task.task !== "benchmark")
      throw new Error("Use your own browser for website logins.");
    return this.call<Run & { url: string }>("browser", "POST", task);
  }
  getBrowserTask(id: string) {
    return this.call<Run & { url: string }>("browser/" + key(id));
  }
  cancelBrowserTask(id: string) {
    return this.call<Run & { url: string }>(
      "browser/" + key(id) + "/cancel",
      "POST",
    );
  }
}

export async function verifyWebhook(
  secret: string,
  rawBody: string | Uint8Array,
  headers: Headers,
) {
  const stamp = headers.get("EachID-Timestamp"),
    sig = headers.get("EachID-Signature");
  if (
    !secret ||
    !stamp ||
    !/^\d+$/.test(stamp) ||
    Math.abs(Date.now() / 1000 - Number(stamp)) > 300 ||
    !sig ||
    !/^sha256=[0-9a-f]{64}$/.test(sig)
  )
    return false;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  );
  const prefix = enc.encode(stamp + ".");
  const body = typeof rawBody === "string" ? enc.encode(rawBody) : rawBody;
  const bytes = new Uint8Array(prefix.length + body.length);
  bytes.set(prefix);
  bytes.set(body, prefix.length);
  const mac = Uint8Array.from(sig.slice(7).match(/../g)!, (pair) =>
    parseInt(pair, 16),
  );
  return crypto.subtle.verify("HMAC", key, mac, bytes);
}
