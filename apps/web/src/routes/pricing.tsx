import { monthlyCloudCredits } from "@eachid/contracts/browser";
import { createFileRoute } from "@tanstack/react-router";
import {
  ArrowRight,
  Check,
  Globe2,
  Layers2,
  Plus,
  X,
} from "lucide-react";
import { SiteFooter, SiteHeader } from "../components/site-chrome";
import { withIntegrationMarks } from "../components/integration-name";
import { publicHead } from "../seo";
import pricingCss from "../pricing.css?url";

export const Route = createFileRoute("/pricing")({
  head: () => {
    const head = publicHead(
      "/pricing",
      "Workspace Pricing · EachID",
      "Local is free forever. Cloud is $9 per month. Compare agent inboxes, custom domains and managed browser access.",
      "/pricing.md",
    );
    return {
      links: [...head.links, { rel: "stylesheet", href: pricingCss }],
      meta: [...head.meta, { name: "theme-color", content: "#070809" }],
    };
  },
  component: Pricing,
});

const offerings = [
  {
    name: "Local",
    Icon: Layers2,
    status: "Free forever",
    description:
      "Run your agent in your own browser. Your computer stays on while it works.",
    features: [
      "Your Codex, Claude or other agent",
      "Parallel runs with your own sub-agents",
      "Unlimited agents, inboxes and domains",
      "Email verification",
      "Encrypted Vault",
      "Bring your own browser and proxies",
      "Handle private challenges yourself",
    ],
    link: "/docs#website-accounts",
    action: "Set up your agent",
  },
  {
    name: "Cloud",
    Icon: Globe2,
    status: "$9",
    description:
      "Run signups and sign-ins in the cloud, even when your computer is off.",
    features: [
      `${monthlyCloudCredits} Cloud credits per month`,
      "One managed browser per user",
      "Unlimited agents, inboxes and domains",
      "Encrypted Vault",
      "Stealth browsers and residential proxies",
      "Auto reCAPTCHA solving",
    ],
    link: "/workspace?view=Billing",
    action: "Get Cloud",
  },
];

const questions = [
  [
    "Can I run several agents for free?",
    "Yes. Local runs can work in parallel with separate inboxes. Capacity depends on your computer, browser and agent subscription.",
  ],
  [
    "What does Local include?",
    "EachID provides hosted inboxes, verification and Vault. You provide the agent and browser. Your own tools may have separate fees.",
  ],
  [
    "What happens if I request another Cloud task?",
    "Cloud runs one task at a time for each user. Approved tasks wait in order and start automatically when a browser is available. You can cancel while waiting.",
  ],
  [
    "How does Cloud billing work?",
    `Cloud costs $9 USD per month and includes ${monthlyCloudCredits} credits. Use your verified EachID email at checkout. Manage your subscription or cancel renewal from Billing. Local stays free.`,
  ],
  [
    "How do Cloud credits work?",
    "Your 200 credits refresh each month. Longer tasks and tasks with more steps can use more credits. See credits per task in Cloud and daily totals in Usage.",
  ],
  [
    "Do I need my own domain?",
    "No. Use your assigned prefix and choose a mailbox name to get an address like lime1.gaming@eachid.email. You can also connect your own domain.",
  ],
  [
    "Can I keep my current mail provider?",
    "Use a dedicated subdomain like agents.example.com to keep your main domain’s mail provider. Changing MX records moves all incoming mail for the selected hostname.",
  ],
  [
    "Can I use a subdomain?",
    "Yes. Connect the exact hostname that comes after the @ sign. For research@mail.example.com, verify mail.example.com.",
  ],
  [
    "What can I try without signing in?",
    "Read the developer guide or try the public API playground. Creating inboxes and reading private mail require workspace access.",
  ],
];

function PriceArt({ globe }: { globe: boolean }) {
  return (
    <svg
      aria-hidden="true"
      className="price-art"
      viewBox="0 0 200 160"
      fill="none"
      stroke="currentColor"
      strokeWidth="1"
    >
      {globe ? (
        <g transform="translate(100,80) rotate(-25)">
          <circle r="64" />
          {[12, 24, 35, 44, 52, 58, 62].map((rx) => (
            <ellipse key={rx} rx={rx} ry="64" />
          ))}
          {[-60, -53, -44, -33, -20, -6, 8, 22, 35, 46, 55, 61].map((y) => {
            const width = Math.sqrt(4096 - y * y);
            return (
              <path
                key={y}
                d={`M ${-width} ${y} q ${width} ${width * 0.43} ${width * 2} 0`}
              />
            );
          })}
        </g>
      ) : (
        <g transform="translate(100 48) scale(1 .54)">
          {Array.from({ length: 15 }, (_, i) => (
            <rect
              key={i}
              x="-55"
              y="-55"
              width="110"
              height="110"
              rx="14"
              transform={`translate(0 ${(14 - i) * 8}) rotate(45)`}
              fill="#11160c"
            />
          ))}
          <rect
            x="-43"
            y="-43"
            width="86"
            height="86"
            rx="9"
            transform="rotate(45)"
            strokeOpacity=".45"
          />
        </g>
      )}
    </svg>
  );
}

const providers = [
  {
    name: "EachID",
    plan: "Cloud",
    icon: "/images/eachid-logo.svg",
    price: "$9",
  },
  {
    name: "AgentMail",
    plan: "Developer",
    icon: "/images/agentmail.png",
    price: "$20",
    url: "https://www.agentmail.to/pricing",
  },
  {
    name: "Mails.ai",
    plan: "Pro",
    icon: "/images/mails-ai.png",
    price: "$20",
    url: "https://mails.ai/pricing",
  },
];
const features = [
  ["Unlimited agent inboxes", true, "10 inboxes", "5 agents"],
  [
    "Built-in browser for account creation",
    true,
    "Separate browser",
    "Not listed",
  ],
  [
    "Auto reCAPTCHA solving",
    { included: "for benchmarks and approved test sites" },
    "Not listed",
    "Not listed",
  ],
  ["Custom domain support", true, true, true],
  ["Unlimited inboxes on the free plan", true, "3 inboxes", "1 agent"],
  ["MCP integration", true, true, true],
] as const;

function Comparison() {
  return (
    <section className="plan-compare" aria-labelledby="compare-heading">
      <h2 id="compare-heading">How EachID compares</h2>
      <p>
        EachID Cloud combines unlimited inboxes with a browser for creating accounts.
      </p>
      <div className="compare-frame">
        <table aria-labelledby="compare-heading">
          <thead>
            <tr>
              <th scope="col">Plan</th>
              {providers.map(({ name, plan, icon }) => (
                <th key={name} scope="col">
                  <img src={icon} alt="" width="26" height="26" />
                  {name}
                  <small>{plan}</small>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row">Monthly price</th>
              {providers.map((p) => (
                <td key={p.name} className="compare-price">
                  {p.price}
                </td>
              ))}
            </tr>
            {features.map(([label, ...values]) => (
              <tr key={label}>
                <th scope="row">{label}</th>
                {values.map((value, i) => (
                  <td key={providers[i].name}>
                    {typeof value === "string" ? (
                      <>
                        <X className="compare-no" aria-hidden />
                        <small>{value}</small>
                      </>
                    ) : (
                      <>
                        <Check
                          className="compare-yes"
                          role="img"
                          aria-label="Included"
                        />
                        {value !== true && <small>{value.included}</small>}
                      </>
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="compare-fine">
        AgentMail’s{" "}
        <a href="https://docs.agentmail.to/agentid-in-assistants">AgentID</a>{" "}
        uses your browser or your agent’s for signup.{" "}
        <a href="https://sente.run/">Sente</a> pairs inboxes with a browser
        and hands CAPTCHAs to you.
      </p>
      <p className="compare-fine">
        Monthly USD prices before add-ons. EachID inboxes receive mail only.
        Plans checked December 2026 against{" "}
        <a href={providers[1].url}>AgentMail</a> and{" "}
        <a href={providers[2].url}>Mails.ai</a>.
      </p>
    </section>
  );
}

function Pricing() {
  return (
    <div className="public-site pricing">
      <SiteHeader current="Pricing" />
      <main className="pricing-page">
        <div className="price-intro">
          <h1>Pricing</h1>
          <p>Choose where your agent runs</p>
        </div>
        <div className="price-grid">
          {offerings.map(
            ({ name, Icon, status, description, features, link, action }) => (
              <section key={name} className="price-panel">
                <PriceArt globe={Icon === Globe2} />
                <h2>
                  <Icon size={19} aria-hidden /> {name}
                </h2>
                <p className="rate">
                  {status}
                  {name === "Cloud" && <span> / month</span>}
                </p>
                <p className="rate-detail">{description}</p>
                <ul>
                  {features.map((feature) => (
                    <li key={feature}>
                      <Check size={16} aria-hidden />
                      <span>{withIntegrationMarks(feature)}</span>
                    </li>
                  ))}
                </ul>
                <a className="landing-button" href={link}>
                  {action} <ArrowRight size={16} />
                </a>
              </section>
            ),
          )}
        </div>
        <Comparison />
        <section className="pricing-faq">
          <h2>Frequently asked questions</h2>
          {questions.map(([question, answer]) => (
            <details key={question}>
              <summary>
                {question}
                <Plus size={18} aria-hidden />
              </summary>
              <div className="answer">
                <p>{answer}</p>
              </div>
            </details>
          ))}
          <a className="price-benchmark" href="/benchmark">
            Explore the benchmark <ArrowRight size={16} />
          </a>
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}
