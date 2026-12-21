import { createFileRoute } from "@tanstack/react-router";
import { ArrowLeft, ArrowUpRight } from "lucide-react";
import { SiteFooter, SiteHeader } from "../components/site-chrome";
import { VerifiedWebsites } from "../components/verified-websites";
import directoryCss from "../components/verified-websites.css?url";
import pageCss from "../verified-websites.css?url";

export const Route = createFileRoute("/docs_/verified-websites")({
  head: () => ({
    meta: [
      { title: "Verified websites · EachID" },
      { name: "description", content: "Find websites where the admin or community completed a signup with EachID Cloud." },
    ],
    links: [
      { rel: "canonical", href: "https://eachid.dev/docs/verified-websites" },
      { rel: "stylesheet", href: directoryCss },
      { rel: "stylesheet", href: pageCss },
    ],
  }),
  component: VerifiedWebsitesPage,
});

function VerifiedWebsitesPage() {
  return (
    <div className="public-site">
      <SiteHeader current="Developers" />
      <main className="verified-page">
        <a href="/docs"><ArrowLeft size={15} /> Documentation</a>
        <h1>Verified websites</h1>
        <p>Search websites where the EachID admin or a community member completed a signup with EachID Cloud.</p>
        <VerifiedWebsites dashboard={false} />
        <a href="/workspace?view=Websites">Request a website in your dashboard <ArrowUpRight size={15} /></a>
      </main>
      <SiteFooter />
    </div>
  );
}
