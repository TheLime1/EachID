import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import {
  useInfiniteQuery,
  useQueryClient,
  useMutation,
  useQuery,
  type UseQueryResult,
} from "@tanstack/react-query";
import { Dialog } from "radix-ui";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Inbox,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Maximize2,
  Minimize2,
  X,
} from "lucide-react";
import { workspaceRequest, type TokenProvider } from "@eachid/sdk";
import { AgentTag, ColorDot } from "./agent-tag";
import type { Identity, Message } from "./workspace-overview";

type Connection = { api: string; getToken: TokenProvider };

export function InboxShortcuts({
  agents,
  active,
}: {
  agents?: Identity[];
  active?: string;
}) {
  if (!agents?.length) return null;
  return (
    <section className="inbox-shortcuts" aria-label="Agent inboxes">
      <div className="ws-kicker">
        Agent inboxes{" "}
        <Link
          to="/workspace"
          search={{ view: "Agents" }}
          aria-label="Create inbox"
        >
          <Plus size={16} />
        </Link>
      </div>
      <div>
        {agents.map((agent) => (
          <Link
            key={agent.id}
            to="/workspace"
            search={{ view: "Messages", inbox: agent.id }}
            title={agent.email}
            aria-current={active === agent.id ? "true" : undefined}
          >
            <ColorDot color={agent.color ?? "lime"} />
            <span>{agent.name}</span>
          </Link>
        ))}
      </div>
    </section>
  );
}

const shortTime = new Intl.DateTimeFormat(undefined, {
  hour: "numeric",
  minute: "2-digit",
});
const shortDate = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
});
function received(iso: string) {
  const date = new Date(iso),
    now = new Date();
  if (date.toDateString() === now.toDateString()) return shortTime.format(date);
  return date.getFullYear() === now.getFullYear()
    ? shortDate.format(date)
    : date.toLocaleDateString();
}

function Sender({ message, full = false }: { message: Message; full?: boolean }) {
  const { sender, senderName } = message;
  const name = senderName && senderName !== sender ? senderName : null;
  const label = name || sender || "Unknown sender";
  const initials = (name || sender.split("@")[0]).split(/[\s._+-]+/).filter(Boolean)
    .slice(0, 2).map(part => Array.from(part)[0]).join("").toUpperCase();
  return (
    <span className="mail-sender" title={sender}>
      <span className="mail-avatar" aria-hidden>{initials || "?"}</span>
      <span className="mail-byline">
        <bdi>{label}</bdi>
        {name && <bdi className="mail-from-address">{sender}</bdi>}
        {full && <span className="mail-recipient">To <bdi>{message.recipient}</bdi></span>}
      </span>
    </span>
  );
}

// Only the API's filtered HTML enters this scriptless, opaque-origin document.
function FormattedMail({ html }: { html: string }) {
  const source = `<!doctype html><html><head>
    <meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
    <meta name="referrer" content="no-referrer">
    <style>
      :root {color-scheme:dark;color:#e3e5ea;font:15px/1.65 system-ui,sans-serif;overflow-wrap:anywhere}
      body {margin:0;padding:20px clamp(14px,4vw,30px) 36px}
      * {box-sizing:border-box;max-width:100%!important}
      table {border-collapse:collapse;table-layout:fixed}
      td,th {overflow-wrap:anywhere}
      h1,h2,h3 {line-height:1.25;letter-spacing:-.03em}
      a {color:#b8ee4d;text-underline-offset:3px}
      blockquote {margin-inline:0;padding-inline-start:14px;border-inline-start:2px solid #79818c}
      pre,code {white-space:pre-wrap;word-break:break-word}
      hr {border:none;border-top:1px solid #868c9970}
      @media(max-width:480px) {td,th {padding-inline:5px!important} h1 {font-size:1.4em!important}}
    </style></head><body dir="auto">${html}</body></html>`;
  return <iframe title="Formatted message" className="mail-html" referrerPolicy="no-referrer"
    sandbox="allow-popups allow-popups-to-escape-sandbox" srcDoc={source} />;
}

function Reader({
  api,
  getToken,
  message,
  agent,
  onPrevious,
  onNext,
  onClose,
}: Connection & {
  message: Message;
  agent?: Identity;
  onPrevious?: () => void;
  onNext?: () => void;
  onClose: () => void;
}) {
  const [plain, setPlain] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const client = useQueryClient();
  const path = "/v1/messages/" + message.id;
  const remove = useMutation({
    mutationFn: () => workspaceRequest(api, getToken, path, "DELETE"),
    onSuccess: async () => {
      onClose();
      client.removeQueries({ queryKey: ["message", message.id] });
      await Promise.all(["mail", "messages"].map(key => client.invalidateQueries({ queryKey: [key] })));
    },
  });
  const detail = useQuery({
    queryKey: ["message", message.id],
    queryFn: () =>
      workspaceRequest<Message & { text: string; html?: string; truncated: boolean }>(
        api,
        getToken,
        path, "GET", undefined, new URLSearchParams({ format: "html" }),
      ),
  });
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Dialog.Overlay className="mail-shade" />
      <Dialog.Content className="mail-reader" data-expanded={expanded}>
        <div className="mail-reader-tools">
          <Dialog.Close className="mail-icon" aria-label="Close message">
            <X size={19} />
          </Dialog.Close>
          <button className="mail-icon mail-expand" aria-label={expanded ? "Restore reader" : "Expand reader"}
            title={expanded ? "Restore reader" : "Expand reader"} onClick={() => setExpanded(!expanded)}>
            {expanded ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
          </button>
          <button className="mail-icon mail-delete" aria-label="Delete message" title="Delete message"
            disabled={remove.isPending} onClick={() => { remove.reset(); setConfirm(!confirm); }}>
            <Trash2 size={17} />
          </button>
          <button className="mail-icon" disabled={!onPrevious || remove.isPending}
            onClick={onPrevious} aria-label="Newer message"><ChevronLeft size={18} /></button>
          <button className="mail-icon" disabled={!onNext || remove.isPending}
            onClick={onNext} aria-label="Older message"><ChevronRight size={18} /></button>
        </div>
        {confirm && <div className="mail-confirm" role="group" aria-label="Confirm deletion">
          <strong>Permanently delete this message?</strong>
          <button className="secondary" disabled={remove.isPending} onClick={() => setConfirm(false)}>Cancel</button>
          <button className="secondary dns-danger" disabled={remove.isPending} onClick={() => remove.mutate()}>
            {remove.isPending ? "Deleting…" : "Delete permanently"}
          </button>
          {remove.error && <p role="alert">{remove.error.message}</p>}
        </div>}
        <div className="mail-letter">
          <div className="mail-meta">
            {agent && <AgentTag agent={agent} />}
            <time dateTime={message.receivedAt} title={new Date(message.receivedAt).toLocaleString()}>
              {new Date(message.receivedAt).toLocaleString(undefined, {dateStyle: "medium", timeStyle: "short"})}
            </time>
          </div>
          <Dialog.Title dir="auto">{message.subject || "(No subject)"}</Dialog.Title>
          <div className="mail-author">
            <Dialog.Description><Sender message={message} full /></Dialog.Description>
            {detail.data?.html && <div className="mail-mode" role="group" aria-label="Message format">
              <button aria-pressed={!plain} onClick={() => setPlain(false)}>Formatted</button>
              <button aria-pressed={plain} onClick={() => setPlain(true)}>Text</button>
            </div>}
          </div>
        </div>
        {detail.isLoading && <p className="mail-feedback" role="status">Loading message…</p>}
        {detail.error && <p className="mail-feedback" role="alert">
          {detail.error.message}{" "}
          <button className="ws-link" onClick={() => void detail.refetch()}>Try again</button>
        </p>}
        {detail.data && (detail.data.html && !plain
          ? <FormattedMail html={detail.data.html} />
          : <div className="mail-plain" tabIndex={0}>
              <pre dir="auto">{detail.data.text || "No text in this message."}</pre>
              {detail.data.truncated && <p>Only the beginning of this message was saved.</p>}
            </div>)}
      </Dialog.Content>
    </Dialog.Root>
  );
}

export function WorkspaceInbox({
  api,
  getToken,
  inboxes,
  inbox,
  onInbox,
}: Connection & {
  inboxes: UseQueryResult<Identity[]>;
  inbox?: string;
  onInbox: (id?: string) => void;
}) {
  const [search, setSearch] = useState("");
  const [term, setTerm] = useState("");
  const [openId, setOpenId] = useState<string>();
  useEffect(() => {
    const timer = setTimeout(() => setTerm(search.trim()), 250);
    return () => clearTimeout(timer);
  }, [search]);
  const mail = useInfiniteQuery({
    queryKey: ["mail", inbox, term],
    initialPageParam: "",
    queryFn: ({ pageParam }) => {
      const query = new URLSearchParams();
      if (inbox) query.set("inbox", inbox);
      if (term) query.set("q", term);
      if (pageParam) query.set("before", pageParam);
      return workspaceRequest<Message[]>(
        api,
        getToken,
        "/v1/messages",
        "GET",
        undefined,
        query,
      );
    },
    getNextPageParam: (page) =>
      page.length === 200 ? page.at(-1)?.id : undefined,
    // Avoid reloading the entire history while someone is reading older mail.
    refetchInterval: (query) =>
      query.state.data?.pages.length === 1 ? 30000 : false,
  });
  const agents = inboxes.data ?? [];
  const byEmail = new Map(agents.map((agent) => [agent.email, agent]));
  const current = agents.find((a) => a.id === inbox);
  const messages = mail.data?.pages.flat() ?? [];
  const index = openId ? messages.findIndex((m) => m.id === openId) : -1;
  const selected = messages[index];
  const filtered = !!(inbox || search);
  function clear() {
    setSearch("");
    setTerm("");
    if (inbox) onInbox();
  }
  function refresh() {
    void inboxes.refetch();
    void mail.refetch();
  }
  const error = inboxes.error || mail.error;
  const pending = mail.isLoading || inboxes.isLoading;
  return (
    <main className="ws-panel mail-panel">
      <header className="ws-page-heading">
        <h1>Inbox</h1>
        <Link className="primary" to="/workspace" search={{ view: "Agents" }}>
          <Plus size={17} /> New inbox
        </Link>
        <p>Read incoming mail and filter messages by agent.</p>
      </header>
      <div className="mail-toolbar">
        <label className="mail-search">
          <Search size={17} />
          <input
            type="search"
            placeholder="Search by agent, email, sender or subject"
            aria-label="Search mail"
            maxLength={254}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <label className="mail-agent secondary">
          {current && <ColorDot color={current.color ?? "lime"} />}
          <span>
            {current?.name ?? (inbox ? "Unknown agent" : "All agents")}
          </span>
          <ChevronDown size={14} />
          <select
            aria-label="Filter by agent"
            value={inbox ?? ""}
            onChange={(e) => onInbox(e.target.value || undefined)}
          >
            <option value="">All agents</option>
            {inbox && !current && <option value={inbox}>Unknown agent</option>}
            {agents.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} · {a.email}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="mail-icon secondary"
          aria-label="Refresh messages"
          title="Refresh messages"
          disabled={mail.isFetching || inboxes.isFetching}
          onClick={refresh}
        >
          <RefreshCw size={16} />
        </button>
      </div>
      <div className="mail-summary">
        <span role="status">
          {pending
            ? "Loading mail…"
            : messages.length.toLocaleString() +
              (mail.hasNextPage ? "+" : "") +
              (messages.length === 1 ? " message" : " messages")}
        </span>
        {filtered && (
          <button className="ws-link" onClick={clear}>
            <X size={13} /> Clear filters
          </button>
        )}
      </div>
      {error && (
        <div className="ws-feedback" role="alert">
          {error.message}{" "}
          <button className="ws-link" onClick={refresh}>
            Try again
          </button>
        </div>
      )}
      <section className="mail-list" aria-label="Received mail">
        <div className="mail-columns" aria-hidden>
          <span>From</span>
          <span>Subject</span>
          <span>Agent</span>
          <span>Received</span>
        </div>
        {!pending && !error && !messages.length && (
          <div className="mail-empty">
            <Inbox size={32} />
            <h2>{filtered ? "No matching messages" : "No mail yet"}</h2>
            <p>
              {filtered
                ? "Try a different agent or search."
                : agents.length
                  ? "Incoming mail for all your agents will appear here."
                  : "Create your first agent inbox to start receiving mail."}
            </p>
            {filtered && (
              <button className="ws-link" onClick={clear}>
                Show all mail
              </button>
            )}
          </div>
        )}
        {messages.map((message) => {
          const agent = byEmail.get(message.recipient);
          return (
            <button
              key={message.id}
              className="mail-row"
              onClick={() => setOpenId(message.id)}
            >
              <Sender message={message} />
              <span className="mail-subject">
                {message.subject || "(No subject)"}
              </span>
              {agent ? (
                <AgentTag agent={agent} />
              ) : (
                <span className="mail-address">{message.recipient}</span>
              )}
              <time
                dateTime={message.receivedAt}
                title={new Date(message.receivedAt).toLocaleString()}
              >
                {received(message.receivedAt)}
              </time>
            </button>
          );
        })}
      </section>
      {mail.hasNextPage && (
        <button
          className="secondary mail-older"
          disabled={mail.isFetching}
          onClick={() => void mail.fetchNextPage()}
        >
          Load older messages
        </button>
      )}
      {selected && (
        <Reader
          key={selected.id}
          api={api}
          getToken={getToken}
          message={selected}
          agent={byEmail.get(selected.recipient)}
          onPrevious={
            index > 0 ? () => setOpenId(messages[index - 1].id) : undefined
          }
          onNext={
            index < messages.length - 1
              ? () => setOpenId(messages[index + 1].id)
              : undefined
          }
          onClose={() => setOpenId(undefined)}
        />
      )}
    </main>
  );
}
