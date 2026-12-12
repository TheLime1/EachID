import { createFileRoute } from "@tanstack/react-router";
import { ArrowRight, ArrowUpRight, Globe2, Layers2 } from "lucide-react";
import { SiteFooter, SiteHeader } from "../components/site-chrome";

import { publicHead } from "../seo";

export const Route = createFileRoute("/pricing")({
  head: () => publicHead("/pricing", "Pricing and Domain Registration · EachID",
    "Check EachID workspace pricing status and compare first-year domain registration prices with estimated renewal costs for your AI agents.", "/pricing.md"),
  component: Pricing,
});

function Pricing() {
  return (
    <>
      <SiteHeader current="Pricing" />
      <main className="pricing-page site-width">
        <h1>Pricing</h1>
        <p className="pricing-lead">
          We’re still working out workspace pricing. Plans and rates will appear
          here when they’re ready.
        </p>
        <div className="pricing-options">
          <section className="workspace-pricing">
            <Layers2 size={32} strokeWidth={1.5} />
            <h2>Agent workspace</h2>
            <p>Manage your agents, inboxes, domains, and encrypted secrets.</p>
            <div className="price-status">Pricing to be announced</div>
            <a className="primary" href="/workspace?view=Overview">
              Open workspace <ArrowRight size={16} />
            </a>
          </section>
          <section className="domain-pricing">
            <Globe2 size={32} strokeWidth={1.5} />
            <h2>Domain registration</h2>
            <p>
              Looking for a domain? Search available names in the workspace to
              see their first-year registration prices.
            </p>
            <a className="text-link" href="/workspace?view=Domains">
              Explore domains <ArrowUpRight size={16} />
            </a>
          </section>
        </div>
      </main>
      <SiteFooter />
    </>
  );
}
