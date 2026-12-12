import { ArrowUpRight, Globe2, Mail, ShieldCheck } from "lucide-react";

const steps = [
  { Icon: Globe2, title: "Connect your domain", text: "In Domains, enter a domain or subdomain you control." },
  { Icon: ShieldCheck, title: "Verify ownership", text: "Add the TXT record to your DNS, then select Verify DNS." },
  { Icon: Mail, title: "Forward one address", text: "Create a mailbox and copy its forwarding address into your mail provider’s settings." },
];

export function DomainPreview() {
  return (
    <section className="domain-preview" id="domains" aria-labelledby="domain-title">
      <div>
        <h2 id="domain-title">Your domain, one inbox per agent.</h2>
        <p>
          Give agents addresses like research@example.com while keeping your
          current mail provider. Only the addresses you forward go to EachID.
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
