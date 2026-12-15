import { Link } from "@tanstack/react-router";
import { ArrowRight, ArrowUpRight, Globe2, Mailbox, Mail } from "lucide-react";
import type { InboxColor, InboxIcon } from "@eachid/contracts";
import { AgentTag } from "./agent-tag";

export type Identity = {
  id: string;
  name: string;
  email: string;
  agent: string;
  color?: InboxColor;
  icon?: InboxIcon;
  isForwarding?: boolean;
};

export type Message = {
  id: string;
  sender: string;
  senderName?: string | null;
  recipient: string;
  originalRecipient?: string | null;
  isSpam?: boolean;
  subject: string;
  receivedAt: string;
  readAt?: string|null;
  mailbox?: Identity;
};

export function WorkspaceOverview({
  domainCount,
  agentCount,
  messageCount,
  messages,
}: {
  domainCount: number;
  agentCount:number;
  messageCount:number;
  messages: Array<Message>;
}) {
  const metrics = [
    {
      view: "Agents",
      label: "Mailboxes",
      count: agentCount,
      Icon: Mailbox,
    },
    { view: "Domains", label: "Domains", count: domainCount, Icon: Globe2 },
    {
      view: "Messages",
      label: "Messages",
      count: messageCount,
      Icon: Mail,
    },
  ] as const;
  return (
    <>
      <div className="ws-metrics">
        {metrics.map(({ view, label, count, Icon }) => (
          <Link
            key={view}
            to="/workspace"
            search={{ view }}
            className="ws-metric"
          >
            <span>
              <Icon size={17} /> {label}
            </span>
            <strong>{count.toLocaleString()}</strong>
            <ArrowUpRight className="ws-metric-arrow" size={17} />
          </Link>
        ))}
      </div>
      <section className="ws-card ws-activity">
        <div className="ws-card-heading">
          <h2>Latest mail</h2>
          <Link
            to="/workspace"
            search={{ view: "Messages" }}
            className="ws-link"
          >
            View messages <ArrowRight size={15} />
          </Link>
        </div>
        {messages.length === 0 ? (
          <div className="ws-empty">
            <Mail size={24} />
            <p>Incoming messages from your mailboxes will appear here.</p>
          </div>
        ) : (
          <ul className="ws-mail-list">
            {messages.slice(0, 5).map((message) => {
              const agent = message.mailbox;
              return (
                <li key={message.id}>
                  <Mail size={17} />
                  <div>
                    <strong>{message.subject || "(No subject)"}</strong>
                    <small>
                      <bdi title={message.sender}>{message.senderName || message.sender || "Unknown sender"}</bdi> → {message.recipient}
                    </small>
                  </div>
                  {agent && <AgentTag agent={agent} />}
                  <time dateTime={message.receivedAt}>
                    {new Date(message.receivedAt).toLocaleDateString()}
                  </time>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </>
  );
}
