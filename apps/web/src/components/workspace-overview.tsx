import { Link } from "@tanstack/react-router";
import { ArrowRight, ArrowUpRight, Globe2, Inbox, Mail } from "lucide-react";
import type { Domain } from "./domain-connection";
import type { InboxColor } from "@eachid/contracts";
import { AgentTag } from "./agent-tag";

export type Identity = {
  id: string;
  name: string;
  email: string;
  agent: string;
  color?: InboxColor;
  forwardingAddress?: string | null;
  routingStatus?:
    | "ready"
    | "customer_managed"
    | "setup_required"
    | "retry_needed";
};

export type Message = {
  id: string;
  sender: string;
  recipient: string;
  subject: string;
  receivedAt: string;
};

export function WorkspaceOverview({
  domains,
  agents,
  messages,
}: {
  domains: Array<Domain>;
  agents: Array<Identity>;
  messages: Array<Message>;
}) {
  const metrics = [
    {
      view: "Agents",
      label: "Agent inboxes",
      count: agents.length,
      Icon: Inbox,
    },
    { view: "Domains", label: "Domains", count: domains.length, Icon: Globe2 },
    {
      view: "Messages",
      label: "Recent messages",
      count: messages.length,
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
            <p>Messages appear here when your agents receive mail.</p>
          </div>
        ) : (
          <ul className="ws-mail-list">
            {messages.slice(0, 5).map((message) => {
              const agent = agents.find((a) => a.email === message.recipient);
              return (
                <li key={message.id}>
                  <Mail size={17} />
                  <div>
                    <strong>{message.subject || "(No subject)"}</strong>
                    <small>
                      {message.sender} → {message.recipient}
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
