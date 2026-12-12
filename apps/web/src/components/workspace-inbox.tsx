import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import {
  useInfiniteQuery,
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

function Sender({ sender }: { sender: string }) {
  const parts = sender
    .split("@")[0]
    .split(/[._+-]+/)
    .filter(Boolean);
  const initials = parts
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();
  return (
    <span className="mail-sender" title={sender}>
      <span className="mail-avatar" aria-hidden>
        {initials || "?"}
      </span>
      <span>{sender || "Unknown sender"}</span>
    </span>
  );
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
  const detail = useQuery({
    queryKey: ["message", message.id],
    queryFn: () =>
      workspaceRequest<Message & { text: string; truncated: boolean }>(
        api,
        getToken,
        "/v1/messages/" + message.id,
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
      <Dialog.Content className="mail-reader">
        <div className="mail-reader-tools">
          <Dialog.Close className="mail-icon" aria-label="Close message">
            <X size={19} />
          </Dialog.Close>
          <button
            className="mail-icon"
            disabled={!onPrevious}
            onClick={onPrevious}
            aria-label="Newer message"
          >
            <ChevronLeft size={18} />
          </button>
          <button
            className="mail-icon"
            disabled={!onNext}
            onClick={onNext}
            aria-label="Older message"
          >
            <ChevronRight size={18} />
          </button>
        </div>
        <div className="mail-letter" key={message.id}>
          {agent && <AgentTag agent={agent} />}
          <Dialog.Title>{message.subject || "(No subject)"}</Dialog.Title>
          <Sender sender={message.sender} />
          <Dialog.Description>To {message.recipient}</Dialog.Description>
          <time dateTime={message.receivedAt}>
            {new Date(message.receivedAt).toLocaleString()}
          </time>
          {detail.isLoading && <p role="status">Loading message…</p>}
          {detail.error && (
            <p role="alert">
              {detail.error.message}{" "}
              <button className="ws-link" onClick={() => void detail.refetch()}>
                Try again
              </button>
            </p>
          )}
          {detail.data && (
            <>
              <pre>{detail.data.text || "No plain text in this message."}</pre>
              {detail.data.truncated && <p>Message text was truncated.</p>}
            </>
          )}
        </div>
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
              <Sender sender={message.sender} />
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
