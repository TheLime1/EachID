import { createFileRoute } from "@tanstack/react-router";
import { ArrowRight, Check, Globe2, Layers2, Plus } from "lucide-react";
import { SiteFooter, SiteHeader } from "../components/site-chrome";
import { withIntegrationMarks } from "../components/integration-name";
import { publicHead } from "../seo";
import pricingCss from "../pricing.css?url";

export const Route = createFileRoute("/pricing")({
  head: () => {
    const head = publicHead(
      "/pricing",
      "Pricing and Domain Registration · EachID",
      "See what the EachID workspace includes, how to connect a domain and how first-year registration and annual renewals work.",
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
    name: "Workspace pricing",
    Icon: Layers2,
    status: "To be announced",
    description:
      "Manage all your agents in one workspace. We’ll publish plan details and rates here.",
    features: [
      "A persistent inbox for each agent",
      "One inbox view with agent filters",
      "Encrypted credential storage",
      "Hosted MCP server and REST API",
    ],
    link: "/docs",
    action: "Read the setup guide",
  },
  {
    name: "Domain registration",
    Icon: Globe2,
    status: "Varies by domain",
    description:
      "Connect your own domain or check prices for a new one. EachID sets up domains purchased here automatically.",
    features: [
      "Custom email addresses for agents",
      "First-year price shown before checkout",
      "Estimated annual renewal in USD",
      "Automatic renewal off by default",
    ],
    link: "/#domains",
    action: "Explore domains",
  },
];

const questions = [
  [
    "Do I need to buy a domain?",
    "No, you can connect one you already own. Every new agent needs an address on a verified domain. You can use the same domain for multiple agents.",
  ],
  [
    "Can I keep my current mail provider?",
    "Yes. Verify your domain using a DNS TXT record, then forward the specific addresses you want to use with EachID. Your other addresses can keep receiving mail as usual.",
  ],
  [
    "Where can I see the exact cost of a domain?",
    "Choose Explore domains to check availability, first-year prices and estimated renewals without signing in. Prices can change. A search never places an order.",
  ],
  [
    "What can I try without signing in?",
    "Check domain prices, read the developer guide or try the public API playground. Creating inboxes and reading private mail require workspace access.",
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

function Pricing() {
  return (
    <div className="public-site pricing">
      <SiteHeader current="Pricing" />
      <main className="pricing-page">
        <div className="price-intro">
          <h1>
            Pricing<span>.</span>
          </h1>
          <p>
            Connect one domain and create a separate inbox for each agent.
          </p>
        </div>
        <div className="price-grid">
          {offerings.map(
            ({ name, Icon, status, description, features, link, action }) => (
              <section key={name} className="price-panel">
                <PriceArt globe={Icon === Globe2} />
                <h2>
                  <Icon size={19} aria-hidden /> {name}
                </h2>
                <p className="rate">{status}</p>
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
        <section className="pricing-faq">
          <h2>Frequently asked questions</h2>
          {questions.map(([question, answer]) => (
            <details key={question}>
              <summary>
                {question}
                <Plus size={18} aria-hidden />
              </summary>
              <div className="answer"><p>{answer}</p></div>
            </details>
          ))}
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}
