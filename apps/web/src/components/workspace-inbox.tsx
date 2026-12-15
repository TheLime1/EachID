import { toast } from "sonner";
import scrollbars from "../scrollbars.css?raw";
import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useAuth } from "@clerk/react";
import { useQueryClient, useMutation, useQuery } from "@tanstack/react-query";
import { Dialog } from "radix-ui";
import {
  ChevronLeft,
  ChevronRight,
  Inbox,
  MailCheck,
  Plus,
  RefreshCw,
  Trash2,
  Maximize2,
  Minimize2,
  X,
} from "lucide-react";
import { productionApi, workspaceRequest, type TokenProvider } from "@eachid/sdk";
import { usePage, AgentPicker, Pager, SearchBox } from "./collections";
import { AgentTag, AgentIcon } from "./agent-tag";
import { ForwardingLink } from "./forwarding-dialog";
import type { Identity, Message } from "./workspace-overview";

type Connection = { api: string; getToken: TokenProvider };

export function InboxShortcuts({
  api,
  getToken,
  hideSpam,
  onOpen,
}: Connection & { hideSpam: boolean; onOpen: (message: Message) => void }) {
  const [expanded, setExpanded] = useState(() => {
    try {
      return localStorage.getItem("eachid.inbox.shortcuts") !== "collapsed";
    } catch {
      return true;
    }
  });
  const unread = usePage<Message>({ api, getToken }, "messages", {
    params: { unread: "true", ...(hideSpam ? { hideSpam: "true" } : {}) },
    size: 8,
    poll: 15000,
  });
  return (
    <section className="inbox-shortcuts" aria-label="Unread inbox">
      <button
        type="button"
        className="ws-kicker"
        aria-expanded={expanded}
        aria-controls="unread-shortcuts"
        aria-label={expanded ? "Collapse inbox shortcuts" : "Expand inbox shortcuts"}
        onClick={() => {
          setExpanded(!expanded);
          try {
            localStorage.setItem("eachid.inbox.shortcuts", expanded ? "collapsed" : "expanded");
          } catch {
            // Browsers can disable persistent preferences.
          }
        }}
      >
        Inbox{" "}
        <span aria-label={unread.total + " unread"}>
          {unread.total || ""}
        </span>
        <ChevronRight size={14} aria-hidden />
      </button>
      <div id="unread-shortcuts" hidden={!expanded}>
        {unread.error ? (
          <button className="ws-link" onClick={() => void unread.refetch()}>
            Retry inbox
          </button>
        ) : (
          !unread.isLoading && !unread.items.length && <p>All caught up</p>
        )}
        {unread.items.map((m) => (
          <button
            type="button"
            className="unread-link"
            key={m.id}
            onClick={() => onOpen(m)}
          >
            {m.mailbox && <AgentIcon agent={m.mailbox} />}
            <span>
              <strong>{m.senderName || m.sender}</strong>
              <small>{m.subject || "(No subject)"}</small>
            </span>
            <time dateTime={m.receivedAt}>{received(m.receivedAt)}</time>
          </button>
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

function Sender({
  message,
  full = false,
}: {
  message: Message;
  full?: boolean;
}) {
  const { sender, senderName } = message;
  const name = senderName && senderName !== sender ? senderName : null;
  const label = name || sender || "Unknown sender";
  const initials = (name || sender.split("@")[0])
    .split(/[\s._+-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => Array.from(part)[0])
    .join("")
    .toUpperCase();
  return (
    <span className="mail-sender" title={sender}>
      <span className="mail-avatar" aria-hidden>
        {initials || "?"}
      </span>
      <span className="mail-byline">
        <bdi>{label}</bdi>
        {name && <bdi className="mail-from-address">{sender}</bdi>}
        {full && (
          <span className="mail-recipient">
            To <bdi>{message.recipient}</bdi>
          </span>
        )}
        {full && message.originalRecipient && (
          <span className="mail-recipient">
            Original recipient <bdi>{message.originalRecipient}</bdi> · unverified header
          </span>
        )}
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
      ${scrollbars}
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
  return (
    <iframe
      title="Formatted message"
      className="mail-html"
      referrerPolicy="no-referrer"
      sandbox="allow-popups allow-popups-to-escape-sandbox"
      srcDoc={source}
    />
  );
}

export function MessageReader({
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
      toast.success("Message deleted");
      onClose();
      client.removeQueries({ queryKey: ["message", message.id] });
      await Promise.all(
        ["mail", "messages"].map((key) =>
          client.invalidateQueries({ queryKey: [key] }),
        ),
      );
    },
  });
  const detail = useQuery({
    queryKey: ["message", message.id],
    queryFn: () =>
      workspaceRequest<
        Message & { text: string; html?: string; truncated: boolean }
      >(
        api,
        getToken,
        path,
        "GET",
        undefined,
        new URLSearchParams({ format: "html" }),
      ),
  });
  useEffect(() => {
    if (detail.isSuccess)
      void client.invalidateQueries({ queryKey: ["messages"] });
  }, [detail.isSuccess, client]);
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
          <button
            className="mail-icon mail-expand"
            aria-label={expanded ? "Restore reader" : "Expand reader"}
            title={expanded ? "Restore reader" : "Expand reader"}
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
          </button>
          <button
            className="mail-icon mail-delete"
            aria-label="Delete message"
            title="Delete message"
            disabled={remove.isPending}
            onClick={() => {
              remove.reset();
              setConfirm(!confirm);
            }}
          >
            <Trash2 size={17} />
          </button>
          <button
            className="mail-icon"
            disabled={!onPrevious || remove.isPending}
            onClick={onPrevious}
            aria-label="Newer message"
          >
            <ChevronLeft size={18} />
          </button>
          <button
            className="mail-icon"
            disabled={!onNext || remove.isPending}
            onClick={onNext}
            aria-label="Older message"
          >
            <ChevronRight size={18} />
          </button>
        </div>
        {confirm && (
          <div
            className="mail-confirm"
            role="group"
            aria-label="Confirm deletion"
          >
            <strong>Permanently delete this message?</strong>
            <button
              className="secondary"
              disabled={remove.isPending}
              onClick={() => setConfirm(false)}
            >
              Cancel
            </button>
            <button
              className="secondary dns-danger"
              disabled={remove.isPending}
              onClick={() => remove.mutate()}
            >
              {remove.isPending ? "Deleting…" : "Delete permanently"}
            </button>
            {remove.error && <p role="alert">{remove.error.message}</p>}
          </div>
        )}
        <div className="mail-letter">
          <div className="mail-meta">
            {agent && <AgentTag agent={agent} />}
            <time
              dateTime={message.receivedAt}
              title={new Date(message.receivedAt).toLocaleString()}
            >
              {new Date(message.receivedAt).toLocaleString(undefined, {
                dateStyle: "medium",
                timeStyle: "short",
              })}
            </time>
          </div>
          <Dialog.Title dir="auto">
            {message.subject || "(No subject)"}
          </Dialog.Title>
          <div className="mail-author">
            <Dialog.Description>
              <Sender message={{ ...message, ...detail.data }} full />
            </Dialog.Description>
            {detail.data?.html && (
              <div
                className="mail-mode"
                role="group"
                aria-label="Message format"
              >
                <button aria-pressed={!plain} onClick={() => setPlain(false)}>
                  Formatted
                </button>
                <button aria-pressed={plain} onClick={() => setPlain(true)}>
                  Text
                </button>
              </div>
            )}
          </div>
        </div>
        {detail.isLoading && (
          <p className="mail-feedback" role="status">
            Loading message…
          </p>
        )}
        {detail.error && (
          <p className="mail-feedback" role="alert">
            {detail.error.message}{" "}
            <button className="ws-link" onClick={() => void detail.refetch()}>
              Try again
            </button>
          </p>
        )}
        {detail.data &&
          (detail.data.html && !plain ? (
            <FormattedMail html={detail.data.html} />
          ) : (
            <div className="mail-plain" tabIndex={0}>
              <pre dir="auto">
                {detail.data.text || "No text in this message."}
              </pre>
              {detail.data.truncated && (
                <p>Only the beginning of this message was saved.</p>
              )}
            </div>
          ))}
      </Dialog.Content>
    </Dialog.Root>
  );
}

export function MarkRead({
  inbox,
  label,
  compact = false,
  disabled = false,
}: {
  inbox?: string;
  label?: string;
  compact?: boolean;
  disabled?: boolean;
}) {
  const { getToken } = useAuth();
  const api = import.meta.env.VITE_EACHID_API_URL || productionApi;
  const client = useQueryClient();
  const markRead = useMutation({
    mutationFn: (id?: string) => workspaceRequest<{ updated: number }>(
      api, getToken, "/v1/messages/read-all", "POST", id ? { inbox: id } : {},
    ),
    onSuccess: async ({ updated }) => {
      toast.success(updated
        ? updated.toLocaleString() + (updated === 1 ? " message marked as read" : " messages marked as read")
        : "No unread messages");
      await Promise.all(["messages", "mail", "history", "message", "identities"].map((key) =>
        client.invalidateQueries({ queryKey: [key] }),
      ));
    },
    onError: (error) => toast.error(error.message),
  });
  const description = label
    ? "Mark all as read for " + label
    : inbox ? "Mark all as read in this mailbox" : "Mark all mailboxes as read";
  return (
    <button
      type="button"
      className={compact || inbox ? "ws-link" : "secondary"}
      aria-label={compact ? "Mark all as read" : description}
      title={description + ", including hidden messages"}
      disabled={markRead.isPending || disabled}
      onClick={() => markRead.mutate(inbox)}
    >
      <MailCheck size={15} />
      {markRead.isPending ? "Marking as read…" : "Mark all as read"}
    </button>
  );
}

export function WorkspaceInbox({
  api,
  getToken,
  inbox,
  onInbox,
  hideSpam,
  onHideSpam,
}: Connection & {
  inbox?: string;
  onInbox: (id?: string) => void;
  hideSpam: boolean;
  onHideSpam: (value: boolean) => void;
}) {
  // Reading an unread message removes it from the live page. Keep the page
  // order for this reader until it closes (including after a deletion).
  const [reader, setReader] = useState<{ items: Message[]; index: number }>();
  const [onlyUnread, setOnlyUnread] = useState(false);
  const current = usePage<Identity>({ api, getToken }, "identities", {
    params: { id: inbox ?? "" },
    size: 1,
    enabled: !!inbox,
  });
  const mail = usePage<Message>({ api, getToken }, "messages", {
    params: {
      ...(inbox ? { inbox } : {}),
      ...(onlyUnread ? { unread: "true" } : {}),
      ...(hideSpam ? { hideSpam: "true" } : {}),
    },
    poll: 15000,
  });
  const messages = mail.items;
  const selected = reader?.items[reader.index];
  const filtered = !!(inbox || mail.search || onlyUnread);
  function clear() {
    mail.setSearch("");
    mail.setPage(1);
    setOnlyUnread(false);
    if (inbox) onInbox();
  }
  function refresh() {
    void mail.refetch();
    if (inbox) void current.refetch();
  }
  const error = mail.error || current.error;
  const pending = mail.isLoading || current.isLoading;
  return (
    <main className="ws-panel mail-panel">
      <header className="ws-page-heading">
        <h1>Inbox</h1>
        <div className="ws-heading-actions">
          <ForwardingLink />
          <Link
            className="primary"
            to="/workspace"
            search={{ view: "Agents", create: "new" }}
          >
            <Plus size={17} /> New mailbox
          </Link>
        </div>
        <p>Read incoming mail and filter messages by mailbox.</p>
      </header>
      <div className="mail-toolbar">
        <SearchBox
          list={mail}
          label="Search mail"
          placeholder="Search mail and mailboxes"
        />
        <AgentPicker
          api={api}
          getToken={getToken}
          label="Filter by mailbox"
          empty={inbox ? "Unknown mailbox" : "All mailboxes"}
          current={inbox ? current.items[0] : undefined}
          onChange={(item) => {
            mail.setPage(1);
            onInbox(item?.id);
          }}
        />
        <button
          type="button"
          className="mail-icon secondary"
          aria-label="Refresh messages"
          title="Refresh messages"
          disabled={mail.isFetching || current.isFetching}
          onClick={refresh}
        >
          <RefreshCw size={16} />
        </button>
      </div>
      <div className="mail-summary">
        <span role="status">
          {pending
            ? "Loading mail…"
            : mail.total.toLocaleString() +
              (mail.total === 1 ? " message" : " messages")}
        </span>
        <button
          type="button"
          className="spam-toggle"
          role="switch"
          aria-checked={hideSpam}
          title="Hide messages containing “unsubscribe” or “newsletter” in all mailboxes"
          onClick={() => {
            onHideSpam(!hideSpam);
            mail.setPage(1);
          }}
        >
          <span aria-hidden="true" />
          Hide spam
        </button>
        <button
          className="unread-toggle"
          aria-pressed={onlyUnread}
          onClick={() => {
            setOnlyUnread(!onlyUnread);
            mail.setPage(1);
          }}
        >
          Unread only
        </button>
        <MarkRead compact inbox={inbox} label={current.items[0]?.email}
          disabled={pending || !!error || mail.isPlaceholderData} />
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
          <span>Mailbox</span>
          <span>Received</span>
        </div>
        {!pending && !error && !messages.length && (
          <div className="mail-empty">
            <Inbox size={32} />
            <h2>{filtered ? "No matching messages" : "No mail yet"}</h2>
            <p>
              {filtered
                ? "Try a different mailbox or search."
                : "Incoming messages from your mailboxes will appear here."}
            </p>
            {filtered && (
              <button className="ws-link" onClick={clear}>
                Show all mail
              </button>
            )}
          </div>
        )}
        {messages.map((message, index) => {
          const agent = message.mailbox;
          return (
            <button
              key={message.id}
              className="mail-row"
              data-unread={!message.readAt}
              disabled={mail.isPlaceholderData}
              onClick={() => setReader({ items: messages, index })}
            >
              <Sender message={message} />
              <span className="mail-subject">
                {message.subject || "(No subject)"}
                {message.originalRecipient && (
                  <small title="Original recipient from unverified mail headers">
                    Originally to <bdi>{message.originalRecipient}</bdi>
                  </small>
                )}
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
      <Pager list={mail} />
      {reader && selected && (
        <MessageReader
          key={selected.id}
          api={api}
          getToken={getToken}
          message={selected}
          agent={selected.mailbox}
          onPrevious={
            reader.index > 0
              ? () => setReader({ ...reader, index: reader.index - 1 })
              : undefined
          }
          onNext={
            reader.index < reader.items.length - 1
              ? () => setReader({ ...reader, index: reader.index + 1 })
              : undefined
          }
          onClose={() => setReader(undefined)}
        />
      )}
    </main>
  );
}
