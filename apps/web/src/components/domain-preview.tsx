import { ArrowUpRight, Globe2 } from "lucide-react";
import { useState } from "react";

const examples = ["research", "support", "receipts"];

export function DomainPreview() {
  const [input, setInput] = useState("");
  const domain = input.trim().toLowerCase();
  const invalid =
    domain !== "" &&
    !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain);
  return (
    <section
      className="domain-preview"
      id="domains"
      aria-labelledby="domain-title"
    >
      <div>
        <h2 id="domain-title">Your domain, one inbox per agent.</h2>
        <p>
          Use a managed address at inbox.eachid.dev or connect a domain you own.
          Keep your current mail provider and forward just the addresses your
          agents need.
        </p>
        <a href="/blog/custom-email-domain-for-ai-agents">
          Read the domain setup guide <ArrowUpRight size={16} />
        </a>
      </div>
      <div className="address-demo">
        <label htmlFor="preview-domain">Preview your agent addresses</label>
        <div className="preview-input">
          <Globe2 size={18} />
          <input
            id="preview-domain"
            type="text"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            value={input}
            maxLength={253}
            onChange={(event) => setInput(event.target.value)}
            aria-invalid={invalid}
            aria-describedby="preview-help"
            placeholder="example.com"
          />
        </div>
        <p id="preview-help">
          {invalid
            ? "Enter a domain like example.com without a URL or path."
            : "Local preview only. Availability isn’t checked."}
        </p>
        <ul>
          {examples.map((name) => (
            <li key={name}>
              {name}
              <span>@{invalid || !domain ? "example.com" : domain}</span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
