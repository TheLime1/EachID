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
        "EachID uses your sign-in identifier to keep workspaces separate. We use a verified username to reserve your shared email prefix. We store the domains you connect, their verification records, mailbox addresses and display names. Vault stores the service, mailbox, sign-in method, status and timestamps. Account labels, usernames entered as inventory metadata and forwarded login email addresses are readable for account management and routing. Removing a password leaves the account record until you remove it separately.",
      ],
      [
        "Messages and saved logins",
        "Mail delivery requires the recipient address, sender, subject, timestamps and message content. EachID encrypts stored message bodies and can decrypt them for authorized requests. We exclude attachments. Routing details, subjects, service labels and timestamps remain readable. EachID manages the encryption keys for saved logins and standalone secrets. We encrypt these records in storage and can decrypt them for you and clients you authorize. Anyone who can sign in to your account, including after account recovery, can access saved logins. Exporting creates an unencrypted file on your device.",
      ],
      [
        "Forwarded mail",
        "When you connect another inbox, we store its address, provider and any sites you assign to it. Messages you forward can include the original recipient address and spam classification. If you enable automatic forwarding, your email service handles consent and the forwarding rule. Disconnecting a source does not erase mail that has already arrived.",
      ],
      [
        "Agents and webhooks",
        "When you connect an agent, you review six permissions together. Approving password access lets the agent retrieve one saved username and password per request for a website. It can repeat requests without further prompts until you revoke access or authorization expires. The agent can read logins linked to a mailbox. Standalone secrets are excluded. Your AI provider may retain passwords in tool history. Mail access allows full message reads, even if the client usually requests a code alone. History records actions, client identifiers, mailbox references, results and times. A webhook you enable receives event, inbox and message identifiers and the receipt time. The receiving service and any AI client you use have their own data policies.",
      ],
      [
        "How we process your data",
        "We use outside services for authentication, hosting, storage, mail routing, DNS setup and hosted browser sessions. If you connect a Browser Use API key, EachID encrypts it in storage and uses it to manage your Cloud browser sessions. Browser Use processes and bills its own browser and proxy usage under its own terms and privacy policy. During a Cloud benchmark, the hosted browser processes practice pages and disposable test credentials. The AI service receives the current step and available action labels. For Local tasks, you choose the browser and AI tools.",
      ],
      [
        "Why we use data",
        "We process account, mailbox and task information to provide the service you request. We use limited diagnostics and activity records for reliability, fraud prevention and service protection. Browser error reports omit exception text and URL queries. We keep records where needed for accounting or legal obligations. Your information may be processed in other countries.",
      ],
      [
        "Retention and removal",
        "Mail and saved logins remain available until removed or otherwise erased. Mailbox addresses are permanent in the dashboard. Disconnecting a domain stops new delivery and preserves existing mail. Task history, any existing billing records and activity logs may remain after a task ends. Removing a saved login does not close the account on its original website. Copies shared with agents, websites and webhook receivers are outside your workspace.",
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
        "Use EachID only for accounts, domains and browser actions you have authority to manage. Protect your sign-in, session credentials and downloaded files. Review the permissions you grant to clients and revoke unused access.",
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
        "Free access and third-party costs",
        "EachID is free and open source. EachID does not charge a subscription fee or impose a monthly credit limit. For Local tasks, you supply your own browser, device and agent services. Cloud requires a Browser Use API key and a Cloud-enabled deployment. You can connect your own key in your workspace. Browser Use bills the key holder directly for browser and proxy usage, and charges may apply even when a task fails or is cancelled. Hosting, model calls and domains can incur separate costs. Cloud runs one task per user at a time. Applicable consumer rights remain in effect.",
      ],
      [
        "Availability and changes",
        "Mail delivery, DNS checks and browser sessions can be interrupted. We cannot guarantee delivery or successful signup. We may update the service or these terms and will identify the current version on this page. Stop using the service if you disagree with an update.",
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
        <p className="policy-date">Updated January 1, 2027</p>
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
