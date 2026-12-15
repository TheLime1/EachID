import { SiteFooter, SiteHeader } from "./site-chrome";
import { publicHead } from "../seo";

const policies = {
  privacy: {
    title: "Privacy policy",
    intro:
      "How EachID handles your account, incoming mail, saved logins and browser tasks.",
    sections: [
      [
        "Your workspace",
        "EachID uses your sign-in identifier to keep workspaces separate. We use a verified GitHub username to reserve your shared email prefix and a verified primary email to match a paid subscription when you request a check. We store the domains you connect, their verification records, mailbox addresses and display names. Vault stores the service, mailbox, sign-in method, status and timestamps. Account labels, passwordless usernames and forwarded login email addresses are readable for account management and routing. Removing a password leaves the account record until you remove it separately.",
      ],
      [
        "Messages and saved logins",
        "Mail delivery requires the recipient address, sender, subject, timestamps and message content. We encrypt stored message bodies and Vault values. Routing details, subjects, service labels and timestamps remain readable for search and delivery. EachID can decrypt content to fulfill authorized requests. We exclude attachments. A Vault export creates an unencrypted file on your device.",
      ],
      [
        "Forwarded mail",
        "When you connect another inbox, we store its address, provider and any sites you assign to it. Messages you forward can include the original recipient address and spam classification. If you connect Outlook, Microsoft handles consent and the forwarding rule. Disconnecting a source does not erase mail that has already arrived.",
      ],
      [
        "Agents and webhooks",
        "A connected client can act within the permissions you approve. Mail access allows full message reads, even if the client usually requests a code alone. History records actions, client identifiers, mailbox references, results and times. A webhook you enable receives event, inbox and message identifiers and the receipt time. The receiving service and any AI client you use have their own data policies.",
      ],
      [
        "Service providers",
        "Clerk handles sign-in and connected client authorization. Cloudflare, Railway and Forward Email support hosting, storage, routing and DNS. If you use assisted DNS setup, the selected provider processes the requested records. Whop handles Cloud subscriptions. Browser Use hosts temporary Cloud sessions and can process the pages and credentials entered there. The model provider receives the current step and available action labels. Local tasks use the browser and AI services you choose.",
      ],
      [
        "Why we use data",
        "We process account, mailbox and task information to provide the service you request. We use limited diagnostics and activity records for reliability, fraud prevention and service protection. Browser errors sent to Sentry omit exception text and URL queries. We keep records where needed for accounting or legal obligations. Providers may process information in other countries.",
      ],
      [
        "Retention and removal",
        "Mail and saved logins remain available until removed or otherwise erased. Mailbox addresses are permanent in the dashboard. Disconnecting a domain stops new delivery and preserves existing mail. Task history, billing records and activity logs may remain after a task ends. Removing a saved login does not close the account on its original website. Copies shared with agents, websites and webhook receivers are outside your workspace.",
      ],
      [
        "Your choices",
        "You can remove individual messages and Vault entries, export logins and disable webhooks. For access, correction, deletion, restriction, portability or objections, contact EachID through the contact options below. Privacy rights depend on where you live. You can also contact your local data protection authority.",
      ],
    ],
  },
  terms: {
    title: "Terms of service",
    intro:
      "These terms apply when you use EachID’s dashboard, inboxes, developer tools and Cloud browsers.",
    sections: [
      [
        "Your account",
        "Use EachID only for accounts, domains and browser actions you have authority to manage. Protect your sign-in, session credentials and downloaded files. Review the permissions you grant to clients and remove access you no longer need.",
      ],
      [
        "Acceptable use",
        "Respect applicable laws and the rules of every service you use. Do not use EachID for impersonation, fraud, unsolicited bulk activity, unauthorized account access or efforts to evade a website’s restrictions. We may restrict activity that threatens users, providers or service reliability.",
      ],
      [
        "Addresses and domains",
        "Inboxes receive mail only. Display names can change, but mailbox addresses are permanent. Keep control of your domains and maintain their DNS records. Disconnecting a domain can stop delivery, including password resets. Update recovery addresses on third-party accounts before changing routing. Keep an independent recovery method for important accounts.",
      ],
      [
        "Browser tasks and passwords",
        "Check the site, inbox and Vault permissions before approving a task. Websites can reject actions or change their forms. A failed task may have submitted a form before stopping. Check the website and Vault before retrying. Updating a Vault entry does not change a website password. Use the website’s own recovery process when necessary.",
      ],
      [
        "Plans and cancellation",
        "Local is free. You supply your own browser, device and agent services. Cloud costs $9 USD per month and renews through Whop until cancelled. Check the price and taxes shown at checkout. Manage renewal and billing requests through your Whop account. Cloud includes 200 credits per UTC calendar month and runs one task per user at a time. Credits vary with the work each task requires. When your balance is exhausted, you can start new paid tasks after the monthly reset. There are no automatic overage charges. Usage records may include pending credits and failed attempts. Applicable consumer rights remain in effect.",
      ],
      [
        "Availability and changes",
        "Mail delivery, DNS checks and browser sessions depend on other providers. We cannot guarantee delivery or successful signup. We may update the service or these terms and will identify the current version on this page. Stop using the service if you disagree with an update. Cancel any paid renewal separately.",
      ],
    ],
  },
};
type Policy = keyof typeof policies;
export function policyHead(key: Policy) {
  const page = policies[key];
  return publicHead(
    "/" + key,
    page.title + " · EachID",
    page.intro,
    "/" + key + ".md",
  );
}
export function PolicyPage({ page }: { page: Policy }) {
  const { title, intro, sections } = policies[page];
  return (
    <div className="public-site">
      <SiteHeader />
      <main className="policy">
        <p className="policy-date">Updated December 15, 2026</p>
        <h1>{title}</h1>
        <p>{intro}</p>
        {sections.map(([heading, text]) => (
          <section key={heading}>
            <h2>{heading}</h2>
            <p>{text}</p>
          </section>
        ))}
        <h2>Contact EachID</h2>
        <p>
          Email <a href="mailto:contact@eachid.dev">contact@eachid.dev</a> or
          use your connected client to send EachID feedback with{" "}
          <code>submit_feedback</code>. Include only the subject of your
          request. Keep passwords, verification codes and private messages out
          of reports.
        </p>
        <p>
          <a href={page === "terms" ? "/privacy" : "/terms"}>
            {page === "terms" ? "Privacy policy" : "Terms of service"}
          </a>
        </p>
      </main>
      <SiteFooter />
    </div>
  );
}
