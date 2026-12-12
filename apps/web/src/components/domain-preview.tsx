import { ArrowUpRight, Globe2, Mail, ShieldCheck } from "lucide-react";

const steps = [
  { Icon: Globe2, title: "Connect your domain", text: "In Domains, enter a domain or subdomain you control." },
  { Icon: ShieldCheck, title: "Set up DNS once", text: "Add the ownership and routing TXT records, then both MX records." },
  { Icon: Mail, title: "Create inboxes", text: "Verify DNS and add addresses whenever you need them. Mail routes automatically." },
];

export function DomainPreview() {
  return (
    <section className="domain-preview" id="domains" aria-labelledby="domain-title">
      <div>
        <h2 id="domain-title">Your domain, one inbox per agent.</h2>
        <p>
          Connect a dedicated domain or subdomain once. Every new address
          you create on it gets its own inbox automatically.
        </p>
        <a href="/docs#verify-a-domain">
          How to connect your domain <ArrowUpRight size={16} />
        </a>
      </div>
      <ol className="domain-steps">
        {steps.map(({ Icon, title, text }) => (
          <li key={title}>
            <Icon size={20} aria-hidden />
            <div>
              <strong>{title}</strong>
              <p>{text}</p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
