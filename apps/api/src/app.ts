import {mailActions} from "./mail-actions";
import { historyRoutes, recordActivity } from "./history";
import { enqueueMail, webhookRoutes } from "./webhooks";
import { adminRoutes, type Directory } from "./admin";
import { inventoryRoutes } from "./inventory";
import { allocate, preferences } from "./provision";
import { forwardingRoutes } from "./forwarding";
import { reverificationError } from "@clerk/backend/internal";
import { exportVault, openEntry } from "./vault-export";
import { passwordRoutes } from "./password-changes";
import { provision } from "@eachid/contracts/browser";
import { hasPromotionalText } from "@eachid/contracts/verification";
import { browserRoutes, exercise } from "./browser";
import type { Billing } from "./whop";
import { createHash, timingSafeEqual } from "node:crypto";
import { and, desc, eq, isNotNull, isNull, or, sql } from "drizzle-orm";
import { Hono, type Context, type ErrorHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { accountInput, inventoryStatus, accountService, inboxColors, inboxIcon, suggestIcon, mailboxMaxLength, sharedDomain } from "@eachid/contracts";
import { decryptValue, encryptValue } from "./crypto";
import { safeMailHtml } from "./mail-content";
import { domainRoutes, managedDomain } from "./domains";
import { agentAccountRoutes } from "./agent-accounts";
import { mcpRoutes, type McpAuth } from "./documentation-mcp";
import { siteBot } from "./web-bot-auth";
import { documentationAgentRoutes } from "./documentation-a2a";
import {
  domains,
  agentAllocations,
  identities,
  inboxPrefixes,
  messages,
  vaultEntries, inventory,
  workspaces,
} from "./schema";
import type { AppEnv, Database } from "./types";

export type Session = {
  userId: string;
  domainVerified?: boolean;
  recentlyVerified?: boolean;
  orgId: string | null | undefined;
  orgRole: string | null | undefined;
};
type Dependencies = {
  outlook?: { clientId: string; clientSecret: string };
  ownerId?: string;
  userEmails?:Directory;
  cloudUsers?: string[];
  billing?: Billing;
  db: Database;
  authenticate: (request: Request) => Promise<Session | null>;
  githubUsername?: (userId: string) => Promise<string | null>;
  mcpAuth?: McpAuth;
  origins: string[];
  frontendOrigin?: string;
  kek: CryptoKey;
  ingestSecret: string;
  entri?: { applicationId: string; secret: string };
};

const address = z
  .email()
  .max(254)
  .transform((s) => s.toLowerCase());
const label = z.string().trim().min(1).max(160);
const inboxColor = z.enum(inboxColors);
const nameAndAgent = z.object({ icon: inboxIcon.optional(), name: label, agent: label, color: inboxColor.optional() });
const createIdentity = nameAndAgent.extend({ email: address }).strict();
const editIdentity = nameAndAgent
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0);
const delivery = z
  .object({
    deliveryId: z.string().regex(/^[a-f0-9]{64}$/),
    recipient: address,
    originalRecipient: address.optional().catch(undefined),
    isSpam: z.boolean().optional(),
    // The authenticated Email Worker supplies the SMTP reverse path. Forwarders
    // can rewrite it using SRS, and delivery notifications can use an empty path.
    // This display metadata is never used to authorize delivery or route replies.
    sender: z.string().max(512).regex(/^[^\u0000-\u001f\u007f]*$/u),
    subject: z.string().max(998),
    receivedAt: z.iso.datetime({ offset: true }),
    fromAddress: address.optional().catch(undefined),
    senderName: label.regex(/^[^\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]+$/u).optional().catch(undefined),
    text: z.string().max(262144),
    html: z.string().max(524288).optional(),
    truncated: z.boolean(),
  })
  .strict();

async function readJson<S extends z.ZodType>(
  request: Request,
  schema: S,
): Promise<z.output<S>> {
  if (
    request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !==
    "application/json"
  )
    throw new HTTPException(415, { message: "Expected application/json" });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw new HTTPException(400, { message: "Invalid JSON" });
  }
  const result = schema.safeParse(body);
  if (!result.success)
    throw new HTTPException(400, { message: "Invalid request body" });
  return result.data;
}

function idParam(value: string) {
  if (!z.uuid().safeParse(value).success)
    throw new HTTPException(400, { message: "Invalid ID" });
  return value;
}

const digest = (s: string) => createHash("sha256").update(s).digest();
const identityView = {
  isForwarding: identities.isForwarding,
  id: identities.id,
  name: identities.name,
  email: identities.email,
  agent: identities.agent,
  color: identities.color,
  icon: identities.icon,
  domain: sql<string>`split_part(${identities.email}, '@', 2)`,
};
const pageFilters = z.object({
  page: z.coerce.number().int().min(1).max(1_000_000),
  size: z.coerce.number().int().min(1).max(100).default(25),
  q: z.string().trim().max(254).optional(),
  id: z.uuid().optional(),
  inbox: z.uuid().optional(),
  unread: z.literal("true").optional(),
});
function filters(raw: Record<string,string>) {
  const parsed = pageFilters.safeParse(raw);
  if (!parsed.success) throw new HTTPException(400,{message:"Invalid page filters"});
  return { ...parsed.data, offset: (parsed.data.page-1)*parsed.data.size };
}
const matches = (term:string | undefined, columns: unknown[]) => term
  ? or(...columns.map(column => sql`strpos(lower(${column}), lower(${term})) > 0`)) : undefined;

const vaultMetadata = {
  id: vaultEntries.id,
  revision: vaultEntries.revision,
  label: vaultEntries.label,
  identityId: vaultEntries.identityId,
  createdAt: vaultEntries.createdAt,
};
// Older deliveries only retained the reverse path. Decode recognizable SRS0
// addresses for display/search only. Neither source proves who sent a message.
const visibleSender = sql<string>`coalesce(${messages.fromAddress}, regexp_replace(${messages.sender},
  '^SRS0[+=-][^=@ ]+=[a-z0-9]{2}=([a-z0-9.-]+)=([^@ ]+)@[^@ ]+$', '\\2@\\1', 'i'))`;
const messageMetadata = {
  id: messages.id,
  originalRecipient: messages.originalRecipient,
  isSpam: messages.isSpam,
  recipient: identities.email,
  sender: visibleSender,
  senderName: messages.senderName,
  subject: messages.subject,
  receivedAt: messages.receivedAt,
};

export function createApp({
  outlook,
  db,
  authenticate,
  cloudUsers, ownerId, userEmails,
  billing,
  githubUsername,
  mcpAuth,
  origins,
  frontendOrigin,
  kek,
  ingestSecret,
  entri,
}: Dependencies) {
  if (ingestSecret.length < 32)
    throw new Error("EMAIL_INGEST_SECRET must contain at least 32 characters");
  const ingestDigest = digest(ingestSecret);
  const app = new Hono<AppEnv>();
  if (frontendOrigin && !origins.includes(frontendOrigin)) {
    throw new Error("FRONTEND_ORIGIN must be one of CLERK_AUTHORIZED_PARTIES");
  }
  const handleError: ErrorHandler = (error, c) => {
    if (error instanceof HTTPException)
      return c.json({ error: error.message }, error.status);
    // Database and authentication errors can include SQL parameters. Never log their raw text.
    console.error("EachID API operation failed", c.req.method, c.req.routePath);
    return c.json({ error: "Internal server error" }, 500);
  };
  app.onError(handleError);
  app.notFound((c) => c.json({ error: "Not found" }, 404));
  app.use("*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    await next();
    if (/^\/(v1|oauth|mcp)(\/|$)/.test(c.req.path)) {
      c.header("Content-Signal", "search=no, ai-train=no");
      c.header("X-Robots-Tag", "noindex, noarchive");
    }
  });
  app.get("/health", async (c) => {
    await db.execute(sql`select 1`);
    return c.json({ status: "ok" });
  });
  if (frontendOrigin) {
    for (const path of ["/", "/workspace", "/docs", "/benchmark", "/pricing"]) {
      app.get(path, (c) => c.redirect(new URL(path, frontendOrigin).href, 302));
    }
  }
  app.use(
    "/v1/*",
    cors({
      origin: (origin) => (origins.includes(origin) ? origin : null),
      allowHeaders: ["Authorization", "Content-Type", "X-EachID-Workspace", "Idempotency-Key"],
      allowMethods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
      maxAge: 600,
    }),
  );
  const limit = (maxSize: number) => bodyLimit({
    maxSize, onError: (c) => c.json({ error: "Request too large" }, 413),
  });
  const normalLimit = limit(256 * 1024);
  const mailLimit = limit(5 * 1024 * 1024);
  app.use("*", (c, next) => c.req.path === "/internal/email" ? next() : normalLimit(c, next));
  // The internal workspace router accepts a verified session through Hono's
  // in-process bindings. No request header can supply that binding.
  type WorkspaceEnv = AppEnv & { Bindings: { session: Session; mcp?: boolean; clientId?: string; tool?: string } };
  const workspaceApi = new Hono<WorkspaceEnv>();
  workspaceApi.onError(handleError);
  app.route("/", mcpRoutes(origins, async (userId, request, clientId, tool) => {
    // Keep deletion exclusive to the session-authenticated API, even for a complete MCP grant.
    if (!["GET", "POST", "PATCH"].includes(request.method))
      return new Response(null, { status: 405 });
    return workspaceApi.fetch(request, {
      session: { userId, orgId: null, orgRole: null }, mcp: true, clientId, tool,
    });
  }, mcpAuth));
  const bot = siteBot(db, kek);
  // The public Worker serves this proof only at the canonical EachID origin.
  app.get("/web-bot-auth/directory", bot.directoryResponse);
  app.route("/", documentationAgentRoutes(bot.readBlog));
  app.route("/", agentAccountRoutes(db));
  // A per-exercise grant never enters the workspace session router.
  app.post("/v1/exercise/:id", async (c) =>
    c.json(await exercise(db, kek, idParam(c.req.param("id")),
      c.req.header("Authorization"), await readJson(c.req.raw, z.unknown()))),
  );
  app.all("/v1/*", async (c) => {
    if (!/^Bearer \S+$/i.test(c.req.header("Authorization") ?? ""))
      return c.json({ error: "Session bearer token required" }, 401);
    const session = await authenticate(c.req.raw);
    if (!session?.userId) return c.json({ error: "Invalid session" }, 401);
    return workspaceApi.fetch(c.req.raw, { session });
  });
  workspaceApi.use("/v1/*", async (c, next) => {
    const { session } = c.env;
    const mode = c.req.header("X-EachID-Workspace") ?? "personal";
    if (mode !== "organization" && mode !== "personal")
      return c.json({ error: "Unknown workspace selector" }, 400);
    const ownerId = mode === "personal" ? session.userId : session.orgId;
    if (!ownerId) return c.json({ error: "Select an organization" }, 403);
    const isAdmin = mode === "personal" || session.orgRole === "org:admin";
    if (!isAdmin && !["GET", "HEAD"].includes(c.req.method))
      return c.json({ error: "Organization administrator required" }, 403);
    const ownerColumn = mode === "personal" ? workspaces.clerkUserId : workspaces.clerkOrganizationId;
    const owner = mode === "personal" ? { clerkUserId: ownerId } : { clerkOrganizationId: ownerId };
    const [found] = await db
      .select({ id: workspaces.id })
      .from(workspaces)
      .where(eq(ownerColumn, ownerId))
      .limit(1);
    let workspace = found;
    if (!workspace) {
      // A simultaneous first request may create the workspace before this insert.
      [workspace] = await db
        .insert(workspaces)
        .values(owner)
        .onConflictDoUpdate({
          target: ownerColumn,
          set: owner,
        })
        .returning({ id: workspaces.id });
    }
    c.set("workspaceId", workspace.id);
    c.set("isAdmin", isAdmin);
    c.set("isPersonal", mode === "personal");
    c.set("domainVerified", !!session.domainVerified);
    await next();
    await recordActivity(db, c, c.env.clientId, c.env.tool).catch(() => console.error("Activity recording failed"));
  });
  workspaceApi.route("/v1/history", historyRoutes(db));
  workspaceApi.route("/v1/admin", adminRoutes(db,ownerId,billing,userEmails));
  workspaceApi.route("/v1/inventory", inventoryRoutes(db));
  workspaceApi.route("/v1/webhooks", webhookRoutes(db,kek));
  workspaceApi.route("/v1/domains", domainRoutes(db, bot.resolveDns, entri, kek));

  async function inboxPrefix(c: Context<WorkspaceEnv>) {
    if (!c.get("isPersonal")) return null;
    const workspaceId = c.get("workspaceId");
    const lookup = async () => (await db.select().from(inboxPrefixes)
      .where(eq(inboxPrefixes.workspaceId, workspaceId)))[0]?.prefix;
    const existing = await lookup();
    if (existing) return existing;
    const prefix = (await githubUsername?.(c.env.session.userId))?.toLowerCase();
    if (!prefix || !/^[a-z0-9_-]{1,39}$/.test(prefix)) return null;
    // Simultaneous first visits can race. Never reassign a previous owner's prefix.
    await db.transaction(async tx => {
      const [reserved] = await tx.insert(inboxPrefixes).values({ workspaceId, prefix }).onConflictDoNothing().returning();
      if (reserved) await tx.insert(identities).values({
        workspaceId, email: prefix + ".forward@" + sharedDomain, isForwarding: true,
        name: "Forward", agent: "Forward", icon: "inbox",
      });
    });
    const assigned = await lookup();
    if (!assigned) throw new HTTPException(409, { message: "This GitHub prefix is already reserved" });
    return assigned;
  }

  workspaceApi.get("/v1/inbox-prefix", async (c) => c.json({ prefix: await inboxPrefix(c), ...(ownerId && c.get("isPersonal") && !c.env.mcp && c.env.session.userId===ownerId ? {owner:true}: {}) }));
  workspaceApi.route("/v1/forwarding", forwardingRoutes<WorkspaceEnv>(db, readJson, inboxPrefix,
    outlook && frontendOrigin ? { ...outlook, frontendOrigin } : undefined));

  workspaceApi.use("/v1/inboxes/*", async (c, next) => {
    if (!c.get("isPersonal"))
      return c.json({ error: "Use your personal workspace" }, 403);
    return next();
  });
  workspaceApi.get("/v1/inboxes/preferences", async (c) =>
    c.json(await preferences(db, c.get("workspaceId"), await inboxPrefix(c))),
  );
  workspaceApi.patch("/v1/inboxes/preferences", async (c) =>
    c.json(
      await preferences(
        db,
        c.get("workspaceId"),
        await inboxPrefix(c),
        await readJson(
          c.req.raw,
          z.strictObject({
            domain: z.string().max(253).nullable().optional(),
            automatic: z.boolean(),
          }),
        ),
      ),
    ),
  );
  workspaceApi.post("/v1/inboxes/provision", async (c) =>
    {
      const batch = await allocate(
        db,
        c.get("workspaceId"),
        await inboxPrefix(c),
        await readJson(c.req.raw, provision),
      );
      if ("results" in batch && batch.results)
        c.set("activityIds", batch.results.flatMap(r => "id" in r ? [r.id] : []));
      return c.json(batch);
    },
  );
  workspaceApi.route(
    "/v1/browser",
    browserRoutes(
      db,
      cloudUsers,
      frontendOrigin ?? origins[0],
      readJson,
      idParam,
      billing,
    ),
  );
  workspaceApi.post("/v1/agents", async (c) => {
    if (!c.get("isPersonal")) return c.json({ error: "Use your personal workspace" }, 403);
    const { name, color = "lime", email, icon } = await readJson(
      c.req.raw, z.strictObject({ name: label, color: inboxColor.optional(), icon: inboxIcon.optional(), email: address }),
    );
    const key = c.req.header("Idempotency-Key");
    if (key !== undefined && !z.uuid().safeParse(key).success)
      return c.json({ error: "Idempotency-Key must be a UUID" }, 400);
    return provisionInbox(c, { name, agent: name, color, email, icon }, key);
  });

  workspaceApi.get("/v1/identities", async (c) => {
    const workspace = eq(identities.workspaceId, c.get("workspaceId"));
    if (c.req.query("page") === undefined)
      return c.json(await db.select(identityView).from(identities).where(workspace).orderBy(desc(identities.isForwarding),identities.email));
    const {id,q,size,offset} = filters(c.req.query());
    const filter = c.req.query("forService");
    if (filter !== undefined && (!c.get("isAdmin") || c.env.mcp))
      return c.json({ error: "Vault access required" }, 403);
    const service = filter === undefined ? undefined : accountService(filter);
    if (service === null) return c.json({ error: "Invalid service name or website" }, 400);
    const where = and(workspace, id ? eq(identities.id,id) : undefined,
      matches(q,[identities.name,identities.agent,identities.email]));
    const directory = service
      ? db.select({...identityView, linked: sql<boolean>`${vaultEntries.id} is not null`})
          .from(identities)
          .leftJoin(vaultEntries, and(eq(vaultEntries.workspaceId, identities.workspaceId),
            eq(vaultEntries.identityId, identities.id), eq(vaultEntries.serviceKey, service.key)))
      : db.select(identityView).from(identities);
    const [items, [counts]] = await Promise.all([
      directory.where(where).orderBy(desc(identities.isForwarding),identities.name,identities.id).limit(size).offset(offset),
      db.select({total:sql<number>`count(*)::int`,shared:sql<number>`(count(*) filter (where ${identities.email} like '%@eachid.email'))::int`}).from(identities).where(where),
    ]);
    return c.json({items,...counts});
  });
  workspaceApi.post("/v1/identities", async (c) =>
    provisionInbox(c, await readJson(c.req.raw, createIdentity)),
  );

  async function provisionInbox(
    c: Context<WorkspaceEnv>,
    data: z.output<typeof createIdentity>,
    requestKey?: string,
  ) {
    const workspaceId = c.get("workspaceId");
    const [local, host] = data.email.split("@");
    if (host === managedDomain)
      return c.json({ error: "Choose a verified domain in your workspace" }, 422);
    const shared = host === sharedDomain;
    if (shared) {
      const prefix = await inboxPrefix(c);
      if (!prefix || !local.startsWith(prefix + "."))
        return c.json({ error: "Use your assigned GitHub prefix on eachid.email" }, 422);
      const mailbox = local.slice(prefix.length + 1);
      if (mailbox.length > mailboxMaxLength(prefix) || !/^[a-z0-9_-]+(?:[.][a-z0-9_-]+)*$/.test(mailbox))
        return c.json({ error: "Invalid eachid.email mailbox name" }, 422);
    } else if (!/^[a-z0-9._-]{1,41}$/.test(local))
      return c.json({ error: "Use up to 41 letters, digits, dots, underscores or hyphens for the mailbox name" }, 422);

    const result = await db.transaction(async (tx) => {
      let domainId: string | null = null;
      if (!shared) {
        // Hold verification stable until the mailbox is committed.
        const [domain] = await tx.select({ id: domains.id, ready: domains.routingVerifiedAt }).from(domains)
          .where(and(eq(domains.workspaceId, workspaceId), eq(domains.name, host), isNotNull(domains.verifiedAt)))
          .for("update");
        if (!domain) throw new HTTPException(422, { message: "Verify this domain in your workspace first" });
        if (!domain.ready) throw new HTTPException(422, { message: "Verify the domain mail records before creating an inbox" });
        domainId = domain.id;
      }

      let id: string | undefined;
      let created = true;
      if (requestKey) {
        const [allocation] = await tx.insert(agentAllocations)
          .values({ workspaceId, requestKey, requestedName: data.name, requestedColor: data.color, requestedIcon:data.icon })
          .onConflictDoNothing({ target: [agentAllocations.workspaceId, agentAllocations.requestKey] })
          .returning({ id: agentAllocations.id });
        if (allocation) id = allocation.id;
        else {
          const [previous] = await tx.select().from(agentAllocations)
            .where(and(eq(agentAllocations.workspaceId, workspaceId), eq(agentAllocations.requestKey, requestKey)));
          if (previous.requestedName !== data.name || previous.requestedColor !== data.color || previous.requestedIcon !== (data.icon ?? null))
            throw new HTTPException(409, { message: "Idempotency-Key was used for a different agent request" });
          id = previous.id;
          created = false;
        }
      }
      let row;
      if (!created) {
        [row] = await tx.select(identityView).from(identities)
          .where(and(eq(identities.workspaceId, workspaceId), eq(identities.id, id!))).for("update");
        if (!row) throw new HTTPException(410, { message: "This agent was retired" });
        if (row.email !== data.email)
          throw new HTTPException(409, { message: "Idempotency-Key was used for a different agent request" });
      } else {
        [row] = await tx.insert(identities)
          .values({ ...data, icon:data.icon ?? suggestIcon(data.name), id, workspaceId, domainId })
          .onConflictDoNothing()
          .returning(identityView);
        if (!row) throw new HTTPException(409, { message: "Address already in use" });
      }
      return { created, inbox: row };
    });
    c.set("activityIds", [result.inbox.id]);
    return c.json(result.inbox, result.created ? 201 : 200);
  }
  workspaceApi.patch("/v1/identities/:id", async (c) => {
    const id = idParam(c.req.param("id"));
    const data = await readJson(c.req.raw, editIdentity);
    if (data.name || data.agent || data.icon) {
      const [protectedInbox] = await db.select({ id: identities.id }).from(identities)
        .where(and(eq(identities.workspaceId, c.get("workspaceId")), eq(identities.id, id), eq(identities.isForwarding, true)));
      if (protectedInbox) throw new HTTPException(409, { message: "Only the Forward inbox color can be changed" });
    }
    c.set("activityIds", [id]);
    const [row] = await db
      .update(identities)
      .set(data)
      .where(
        and(
          eq(identities.workspaceId, c.get("workspaceId")),
          eq(identities.id, id),
        ),
      )
      .returning(identityView);
    return row
      ? c.json(row)
      : c.json({ error: "Identity not found" }, 404);
  });
  // Addresses are permanent, including those linked to disconnected domains.
  workspaceApi.delete("/v1/identities/:id", (c) =>
    c.json({ error: "Mailbox addresses are permanent. Only the display name can change." }, 405));

  const mail=mailActions(db,visibleSender);
  workspaceApi.route("/v1/messages",mail.api);
  workspaceApi.get("/v1/messages", async (c) => {
    const hint = address.optional().safeParse(c.req.query("originalRecipient"));
    if (!hint.success) return c.json({ error: "Invalid inbox filters" }, 400);
    const original = hint.data ? eq(messages.originalRecipient, hint.data) : undefined;
    const visible = c.req.query("hideSpam") === "true" ? sql`${messages.isSpam} is not true` : undefined;
    if (c.req.query("page") !== undefined) {
      const {q,inbox,unread,offset,size} = filters(c.req.query());
      const join = eq(messages.identityId, identities.id);
      const where = and(eq(identities.workspaceId,c.get("workspaceId")), visible, original,
        inbox ? eq(identities.id,inbox) : undefined, unread ? isNull(messages.readAt) : undefined,
        matches(q,[identities.name,identities.agent,identities.email,visibleSender,messages.senderName,messages.subject,messages.originalRecipient]));
      const [items,[counts]] = await Promise.all([
        db.select({...messageMetadata,readAt:messages.readAt,mailbox:identityView}).from(messages).innerJoin(identities,join)
          .where(where).orderBy(desc(messages.receivedAt),desc(messages.id)).limit(size).offset(offset),
        db.select({total:sql<number>`count(*)::int`}).from(messages).innerJoin(identities,join).where(where)
      ]);
      return c.json({items,...counts});
    }
    const messageFilters = z.object({
      inbox: z.uuid().optional(),
      q: z.string().trim().max(254).optional(),
      before: z.uuid().optional(),
    }).safeParse(c.req.query());
    if (!messageFilters.success) return c.json({ error: "Invalid inbox filters" }, 400);
    const { inbox, q, before } = messageFilters.data;
    const workspace = eq(identities.workspaceId, c.get("workspaceId"));
    // Match both sort columns so deliveries at the same instant never skip a page.
    const cursor = before && db.select({ at: messages.receivedAt, id: messages.id })
      .from(messages).innerJoin(identities, eq(messages.identityId, identities.id))
      .where(and(workspace, eq(messages.id, before)));
    return c.json(
      await db
        .select(messageMetadata)
        .from(messages)
        .innerJoin(identities, eq(messages.identityId, identities.id))
        .where(
          and(
            workspace,
            visible,
            original,
            inbox ? eq(identities.id, inbox) : undefined,
            q ? or(...[identities.name, identities.agent, identities.email, visibleSender, messages.senderName, messages.subject, messages.originalRecipient]
              .map(column => sql`strpos(lower(${column}), lower(${q})) > 0`)) : undefined,
            cursor ? sql`(${messages.receivedAt}, ${messages.id}) < ${cursor}` : undefined,
          ),
        )
        .orderBy(desc(messages.receivedAt), desc(messages.id))
        .limit(200),
    );
  });
  workspaceApi.get("/v1/messages/:id", async (c) => {
    const workspaceId = c.get("workspaceId");
    const [row] = await db
      .select({
        ...messageMetadata,
        identityId: messages.identityId,
        truncated: messages.truncated,
        rich: messages.rich,
        wrappedKey: messages.wrappedKey,
        wrapIv: messages.wrapIv,
        ciphertext: messages.ciphertext,
        dataIv: messages.dataIv,
      })
      .from(messages)
      .innerJoin(identities, eq(messages.identityId, identities.id))
      .where(
        and(
          eq(identities.workspaceId, workspaceId),
          eq(messages.id, idParam(c.req.param("id"))),
        ),
      );
    if (!row) return c.json({ error: "Message not found" }, 404);
    c.set("activityIds", [row.identityId]);
    const body = await decryptValue(kek, { ...row, workspaceId }, "message");
    const { text, html } = row.rich ? JSON.parse(body) as { text: string; html: string } : { text: body, html: undefined };
    // Mark only an authorized, successfully decrypted message. Listing headers is read-only.
    if(c.req.method==="GET") await db.update(messages).set({readAt:new Date()}).where(and(eq(messages.id,row.id), isNull(messages.readAt)));
    return c.json({
      id: row.id,
      recipient: row.recipient,
      originalRecipient: row.originalRecipient,
      isSpam: row.isSpam,
      sender: row.sender,
      senderName: row.senderName,
      html: c.req.query("format") === "html" ? html : undefined,
      subject: row.subject,
      receivedAt: row.receivedAt,
      truncated: row.truncated,
      text,
    });
  });
  workspaceApi.delete("/v1/messages/:id", async (c) => {
    if (!c.get("isAdmin")) return c.json({ error: "Administrator required" }, 403);
    const [removed] = await db.delete(messages).where(and(
      eq(messages.id, idParam(c.req.param("id"))),
      sql`${messages.identityId} in (select ${identities.id} from ${identities} where ${identities.workspaceId} = ${c.get("workspaceId")})`,
    )).returning({ id: messages.id, identityId: messages.identityId });
    if (removed) c.set("activityIds", [removed.identityId]);
    return removed ? c.body(null, 204) : c.json({ error: "Message not found" }, 404);
  });
  app.post("/internal/email", async (c, next) => {
    const token = /^Bearer (\S+)$/i.exec(c.req.header("Authorization") ?? "")?.[1];
    if (!token || !timingSafeEqual(digest(token), ingestDigest))
      return c.json({ error: "Unauthorized" }, 401);
    return next();
  }, mailLimit, async (c) => {
    const data = await readJson(c.req.raw, delivery);
    const html = safeMailHtml(data.html);
    let arrived:string|undefined;
    // Hold the routing rows until commit so domain revocation cannot race acceptance.
    const status = await db.transaction(async (tx) => {
      const [local, host] = data.recipient.split("@");
      const [managed] = host === managedDomain || host === sharedDomain ? await tx
        .select({ id: identities.id, workspaceId: identities.workspaceId, isForwarding: identities.isForwarding })
        .from(identities)
        .where(and(eq(identities.email, data.recipient), isNull(identities.domainId)))
        .for("share") : [];
      if (host === sharedDomain && !managed) return 404;
      const route = host === managedDomain ? /^agent\+([a-f0-9]{16})-([a-z0-9._-]{1,41})$/.exec(local) : null;
      if (host === managedDomain && !managed && !route) return 404;
      const recipient = route
        ? and(eq(domains.routeKey, route[1]), eq(identities.email, sql`${route[2]} || '@' || ${domains.name}`))
        : and(eq(domains.name, host), eq(identities.email, data.recipient));
      const [identity] = managed ? [managed] : await tx
        .select({ id: identities.id, workspaceId: identities.workspaceId })
        .from(identities)
        .innerJoin(domains, and(eq(domains.id, identities.domainId), eq(domains.workspaceId, identities.workspaceId)))
        .where(
          and(
            recipient,
            isNotNull(domains.verifiedAt),
            isNotNull(domains.routingVerifiedAt),
          ),
        )
        .for("share");
      if (!identity) return 404;
      const id = crypto.randomUUID();
      const envelope = await encryptValue(
        kek,
        identity.workspaceId,
        id,
        html ? JSON.stringify({ text: data.text, html }) : data.text,
        "message",
      );
      const [row] = await tx
        .insert(messages)
        .values({
          id,
          ...envelope,
          truncated: data.truncated,
          identityId: identity.id,
          deliveryId: data.deliveryId,
          sender: data.sender,
          originalRecipient: managed?.isForwarding && data.originalRecipient !== data.recipient ? data.originalRecipient : null,
          isSpam: data.isSpam || hasPromotionalText(data.subject, data.text, data.html),
          fromAddress: data.fromAddress,
          senderName: data.fromAddress ? data.senderName : null,
          rich: Boolean(html),
          subject: data.subject,
          receivedAt: new Date(data.receivedAt),
        })
        .onConflictDoNothing({
          target: [messages.identityId, messages.deliveryId],
        })
        .returning({ id: messages.id });
      if (row) {await enqueueMail(tx, identity.workspaceId, identity.id, id); arrived=identity.id;}
      return row ? 201 : 200;
    });
    if(arrived)mail.wake(arrived);
    return status === 404
      ? c.json({ error: "Unknown recipient" }, 404)
      : c.json({ accepted: true }, status);
  });

  workspaceApi.route("/v1", passwordRoutes(db, kek, frontendOrigin ?? origins[0], readJson, idParam));
  workspaceApi.get("/v1/vault", async (c) => {
    if (!c.get("isAdmin"))
      return c.json({ error: "Organization administrator required" }, 403);
    const standalone=c.req.query("standalone")==="1"?isNull(vaultEntries.identityId):undefined;
    const filter = c.req.query("service");
    const service = filter === undefined ? undefined : accountService(filter);
    if (service === null) return c.json({ error: "Invalid service name or website" }, 400);
    if (c.req.query("page") !== undefined) {
      const {size,offset,q} = filters(c.req.query());
      const join = and(eq(identities.id,vaultEntries.identityId),eq(identities.workspaceId,vaultEntries.workspaceId));
      const where = and(eq(vaultEntries.workspaceId,c.get("workspaceId")),
        standalone, service ? eq(vaultEntries.serviceKey,service.key) : undefined,
        matches(q,[vaultEntries.label,identities.email,identities.name,identities.agent]));
      const [items,[counts]] = await Promise.all([
        db.select({...vaultMetadata,mailbox:identityView}).from(vaultEntries).leftJoin(identities,join)
          .where(where).orderBy(desc(vaultEntries.createdAt),desc(vaultEntries.id)).limit(size).offset(offset),
        db.select({total:sql<number>`count(*)::int`}).from(vaultEntries).leftJoin(identities,join).where(where),
      ]);
      return c.json({items,...counts});
    }
    return c.json(
      await db
        .select(vaultMetadata)
        .from(vaultEntries)
        .where(and(eq(vaultEntries.workspaceId, c.get("workspaceId")),
          standalone, service ? eq(vaultEntries.serviceKey, service.key) : undefined))
        .orderBy(vaultEntries.createdAt),
    );
  });
  workspaceApi.post("/v1/vault", async (c) => {
    const data = await readJson(c.req.raw, accountInput.extend({status:inventoryStatus.optional()}));
    const service = accountService(data.service);
    if (!service) return c.json({ error: "Invalid service name or website" }, 400);
    const id = crypto.randomUUID();
    const workspaceId = c.get("workspaceId");
    const record = await db.transaction(async (tx) => {
      const [mailbox] = await tx.select({id: identities.id, email: identities.email, isForwarding: identities.isForwarding})
        .from(identities).where(and(eq(identities.workspaceId,workspaceId),
          eq(identities.id,data.identityId))).for("share");
      if (!mailbox) throw new HTTPException(404, {message:"Identity not found"});
      if (mailbox.isForwarding && !data.username)
        throw new HTTPException(422, {message:"Provide the original login for the Forward inbox"});
      const value = JSON.stringify({
        username: data.username || mailbox.email, password: data.password,
        identityId: mailbox.id, service: service.key,
      });
      const envelope = await encryptValue(kek, workspaceId, id, value, "vault");
      const [saved] = await tx.insert(vaultEntries)
        .values({ id, workspaceId, label: service.label, identityId: mailbox.id, serviceKey: service.key, ...envelope })
        .onConflictDoNothing({ target: [vaultEntries.workspaceId, vaultEntries.identityId, vaultEntries.serviceKey] })
        .returning(vaultMetadata);
      if(saved){
        // Only the forwarded delivery address may double as routing metadata.
        // Keep ordinary credentials exclusively in the encrypted record.
        const login=mailbox.isForwarding && data.username && z.email().safeParse(data.username).success ? data.username.toLowerCase() : null;
        await tx.update(inventory).set({username:login,method:"password",status:data.status,updatedAt:sql`now()`})
          .where(and(eq(inventory.workspaceId,workspaceId),eq(inventory.identityId,mailbox.id),eq(inventory.serviceKey,service.key)));
      }
      return saved;
    });
    if (!record) return c.json({ error: "This mailbox already has an account for this service" },409);
    c.set("activityIds", [data.identityId]);
    return c.json(record, 201);
  });
  workspaceApi.post("/v1/vault/export", async (c) => {
    if (c.env.mcp || !c.get("isAdmin"))
      return c.json({ error: "Workspace administrator session required" }, 403);
    const { format } = await readJson(c.req.raw, z.strictObject({
      format: z.enum(["csv", "txt"]), confirmPlaintext: z.literal(true),
    }));
    if (!c.env.session.recentlyVerified)
      return c.json(reverificationError("strict"), 403);
    const file = await exportVault(db, kek, c.get("workspaceId"), format);
    if (!file) return c.body(null, 204);
    c.header("Content-Type", file.type);
    c.header("Content-Disposition", `attachment; filename="eachid-vault.${format}"`);
    c.header("Cache-Control", "private, no-store");
    c.header("X-Content-Type-Options", "nosniff");
    return c.body(file.stream());
  });
  workspaceApi.get("/v1/vault/:id", async (c) => {
    if (!c.get("isAdmin"))
      return c.json({ error: "Organization administrator required" }, 403);
    const [row] = await db
      .select()
      .from(vaultEntries)
      .where(
        and(
          eq(vaultEntries.workspaceId, c.get("workspaceId")),
          eq(vaultEntries.id, idParam(c.req.param("id"))),
        ),
      );
    if (!row) return c.json({ error: "Entry not found" }, 404);
    if (row.identityId) c.set("activityIds", [row.identityId]);
    return c.json(await openEntry(kek, row));
  });
  workspaceApi.delete("/v1/vault/:id", async (c) => {
    const [row] = await db
      .delete(vaultEntries)
      .where(
        and(
          eq(vaultEntries.workspaceId, c.get("workspaceId")),
          eq(vaultEntries.id, idParam(c.req.param("id"))),
        ),
      )
      .returning({ id: vaultEntries.id, identityId: vaultEntries.identityId });
    if (row?.identityId) c.set("activityIds", [row.identityId]);
    return row ? c.body(null, 204) : c.json({ error: "Entry not found" }, 404);
  });
  return app;
}
