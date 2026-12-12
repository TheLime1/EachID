export interface Post {
  slug: string;
  title: string;
  category: "Guide" | "Comparison";
  date: string;
  summary: string;
  sections: {
    heading: string;
    paragraphs: string[];
    table?: [string, string, string][];
  }[];
  sources: [string, string][];
  related: string[];
}

export const disclosure =
  "EachID publishes this comparison using the linked product documentation. We haven’t benchmarked delivery speed or reliability.";

export const posts: Post[] = [
  {
    slug: "ai-agent-swarm-inboxes",
    title: "How many inboxes does an AI agent swarm need?",
    category: "Guide",
    date: "2026-12-12",
    summary:
      "Walk through a twelve-worker example to decide when three persistent addresses are enough, when to split them and who can read the mail.",
    sections: [
      {
        heading: "Count the accounts that survive a restart",
        paragraphs: [
          "Imagine a team testing a marketplace it owns. Four workers check the buyer experience, four check the seller dashboard and four reconcile receipts. Each run starts on a clean machine. On Monday, a delayed receipt from Friday arrives. Which worker should own it?",
          "If you named the address after a process, that process is gone. If you named it after the test account, the next run can find the receipt. Start with one stable address per account that needs its own mail history. In this example there are three, provided the marketplace allows concurrent sessions and the workers can share state safely.",
        ],
        table: [
          ["Account", "Example address", "What must persist"],
          ["Buyer", "buyer@example.com", "Order confirmations"],
          ["Seller", "seller@example.com", "Listing updates"],
          ["Finance", "receipts@example.com", "Receipt history"],
        ],
      },
      {
        heading: "Decide when to split a role",
        paragraphs: [
          "Run two buyer tests at once. Can one test empty the other’s cart? Can both trigger indistinguishable messages? If either answer is yes, serialize that step or give each concurrent buyer a distinct fixture. Four buyers plus one seller and one finance account brings the example to six addresses.",
          "Keep a small registry with the role, environment, inbox ID, account owner and retirement date. Assign a fixture to one job at a time. A retry should reuse the assignment. Creating another agent on every retry leaves stale addresses behind.",
        ],
      },
      {
        heading: "Separate visibility from access",
        paragraphs: [
          "In EachID, one operator can create named agents, pick tag colors and filter a unified inbox by agent. Colors help you scan the list. A filter doesn’t restrict what a connected client can read.",
          "The mail:read permission covers the workspace. If a contractor can inspect buyer mail but must never see finance mail, keep those accounts in separate access boundaries. Don’t give that client a shared workspace grant.",
        ],
      },
      {
        heading: "Test the handoff",
        paragraphs: [
          "Stop a worker, send a harmless test receipt, then start its replacement. Check that the new run can locate the expected message by account and run reference without creating an inbox. Record the outcome without copying message bodies into logs.",
          "Before retiring an address, check which accounts still depend on it and transfer ownership through the service’s supported settings. Keep the old delivery path until you’ve tested the replacement.",
        ],
      },
    ],
    sources: [
      ["EachID inbox and authorization guide", "/docs"],
      ["Workspace permissions", "/auth.md"],
    ],
    related: ["agent-email-alternatives", "custom-email-domain-for-ai-agents"],
  },
  {
    slug: "eachid-vs-agentmail",
    title: "EachID vs AgentMail for AI agent inboxes",
    category: "Comparison",
    date: "2026-12-12",
    summary:
      "Choose AgentMail when agents need to send replies. Choose EachID when they need persistent addresses for accounts you manage and one place to review incoming mail.",
    sections: [
      {
        heading: "Start with the first outgoing message",
        paragraphs: [
          "A purchasing assistant might watch for receipts and match them to a ledger. A second version might ask suppliers to correct an invoice. They sound like the same product until you sketch what happens when a total is wrong.",
          "The first assistant can flag the discrepancy for a person. EachID fits that design. The second needs an outbound identity and a way to reply in context. AgentMail documents sending, receiving and working with threads. EachID has no send action.",
        ],
        table: [
          ["Decision", "EachID", "AgentMail"],
          [
            "Incoming mail",
            "Named agents in a unified workspace",
            "Programmatic inboxes and threads",
          ],
          ["Outgoing mail", "Receive only", "Send and reply from an inbox"],
          [
            "Agent connection",
            "Hosted MCP with user consent",
            "Hosted MCP and API",
          ],
          [
            "Custom domain",
            "Verify ownership and forward each address",
            "Configure mail records with AgentMail",
          ],
        ],
      },
      {
        heading: "Compare the work your operator will do",
        paragraphs: [
          "With EachID, an operator can give the purchasing and finance roles distinct names, see both sets of receipts together and narrow the list to one agent. The same workspace has a credential vault. Secrets stored there aren’t exposed by the mail tools.",
          "With AgentMail, evaluate how your client handles a conversation after the first reply. Check the sending restrictions that apply to your account and domain before assuming an agent can contact an arbitrary recipient. Both services offer MCP, so the presence of a connector alone won’t settle the choice.",
        ],
      },
      {
        heading: "Try a migration with one low-risk account",
        paragraphs: [
          "List the addresses that receive automated notices and mark every one that has sent a reply in the past month. Keep any address with a reply requirement on a two-way service. For a receive-only candidate on a domain you own, test forwarding with a new alias first.",
          "Send a synthetic invoice and check the recipient, attachment requirements and operator workflow. Confirm that the replacement can read the information it needs before redirecting real traffic. Plan separately for old messages and existing threads. Changing delivery only affects future mail.",
        ],
      },
    ],
    sources: [
      [
        "AgentMail inbox capabilities",
        "https://docs.agentmail.to/knowledge-base/inbox-capabilities",
      ],
      ["AgentMail MCP", "https://docs.agentmail.to/integrations/mcp"],
      [
        "AgentMail custom domain setup",
        "https://docs.agentmail.to/knowledge-base/custom-domain-setup",
      ],
      ["EachID developer guide", "/docs"],
    ],
    related: ["ai-agent-swarm-inboxes", "eachid-vs-resend-inbound"],
  },
  {
    slug: "eachid-vs-resend-inbound",
    title: "EachID vs Resend Inbound for incoming email",
    category: "Comparison",
    date: "2026-12-12",
    summary:
      "Resend can trigger your application when mail arrives. EachID lets an authorized agent look up mail for an account during a task. The difference matters when a job stops.",
    sections: [
      {
        heading: "Which event starts the job?",
        paragraphs: [
          "If a supplier emails an invoice and your app must create a ticket immediately, begin with Resend Inbound. Its receiving workflow can notify an endpoint and let your application retrieve content and attachments. Your handler decides how the message becomes a ticket.",
          "If a scheduled reconciliation agent starts at 9 a.m. and checks for a specific notice, a persistent inbox is a natural starting point. EachID keeps incoming mail grouped by agent. The job can query the inbox through MCP, and the operator can inspect the same stream in the workspace.",
        ],
        table: [
          ["Question", "Resend Inbound", "EachID"],
          [
            "What starts processing?",
            "Incoming mail can fire a webhook",
            "An agent or operator looks up mail",
          ],
          [
            "Where does routing live?",
            "Your application’s handler",
            "Named inboxes and workspace filters",
          ],
          [
            "What must you operate?",
            "An endpoint for event-driven work",
            "An authorized client for agent reads",
          ],
        ],
      },
      {
        heading: "Walk through a failed delivery to your app",
        paragraphs: [
          "Suppose your ticket handler writes a record and crashes before it acknowledges the webhook. On replay, the same invoice could create a second ticket. Store the source email ID alongside the ticket and use it to make repeats safe. Resend’s dashboard can help investigate inbound messages when your endpoint has trouble.",
          "A lookup can also be repeated. In EachID, a worker restarting halfway through reconciliation can find the same message again. Store the processed message ID in your own job state. A person opening the email in the dashboard shouldn’t determine whether your accounting job has processed it.",
        ],
      },
      {
        heading: "When to use both",
        paragraphs: [
          "A product might receive customer documents at uploads@example.com through a webhook and send status notices to a separate QA account managed in EachID. That split gives each address one clear job. Before touching DNS, confirm which system receives mail for each hostname and how specific recipients will be routed.",
        ],
      },
    ],
    sources: [
      ["Resend Inbound", "https://resend.com/features/inbound"],
      ["EachID message operations", "/openapi.json"],
    ],
    related: ["eachid-vs-agentmail", "eachid-vs-cloudflare-email-routing"],
  },
  {
    slug: "eachid-vs-mailslurp",
    title: "EachID vs MailSlurp for email testing",
    category: "Comparison",
    date: "2026-12-12",
    summary:
      "Use MailSlurp for isolated browser tests with email assertions. Use EachID for a long-lived QA identity whose messages need to survive across runs.",
    sections: [
      {
        heading: "Two tests with opposite requirements",
        paragraphs: [
          "A fresh signup test on your own staging site should start with an empty inbox. Yesterday’s welcome message could make a broken flow pass. MailSlurp’s Playwright guide covers isolated inboxes, waits and message conditions. Those are useful primitives when a test runner owns the whole lifecycle.",
          "A renewal test has a different problem. The account you created last month must still receive a billing notice this month. A stable EachID address lets a scheduled agent and a human reviewer find that history under the same name. MailSlurp also supports persistent inboxes, so consider how much of the work lives in your test harness.",
        ],
        table: [
          ["Test", "First choice", "Pass condition"],
          [
            "Parallel signup",
            "MailSlurp",
            "Only this run’s new message qualifies",
          ],
          ["Email and SMS flow", "MailSlurp", "Both channels satisfy the test"],
          [
            "Recurring QA account",
            "EachID",
            "A new worker can find the same history",
          ],
        ],
      },
      {
        heading: "Build a test that can fail for the right reason",
        paragraphs: [
          "Give each run a unique, harmless reference such as QA-042. Include it in the staging message’s subject. Record the start time, perform the action once, then check the recipient, reference and arrival window. A previous message with the same subject prefix must fail the check.",
          "Try a negative control. Disable the staging notification and leave yesterday’s message in place. A correct test times out. If it passes, your assertion is too broad. In parallel suites, give each test an isolated address or reserve an account exclusively for the duration of the test.",
        ],
      },
      {
        heading: "Decide what the team needs after CI",
        paragraphs: [
          "For a one-off rendering failure, keep a redacted assertion report and follow your fixture cleanup policy. For a recurring billing issue, preserve the account mapping and let the owner review the sequence of notices. EachID is receive-only and doesn’t provide SMS testing or a browser assertion library.",
        ],
      },
    ],
    sources: [
      [
        "MailSlurp Playwright guide",
        "https://www.mailslurp.com/docs/playwright/",
      ],
      [
        "MailSlurp inbox lifetimes",
        "https://www.mailslurp.com/guides/expired-inboxes/",
      ],
      ["MailSlurp testing guide", "https://www.mailslurp.com/docs/testing/"],
      ["EachID workspace guide", "/docs"],
    ],
    related: ["ai-agent-swarm-inboxes", "connect-codex-to-eachid"],
  },
  {
    slug: "eachid-vs-cloudflare-email-routing",
    title: "EachID vs Cloudflare Email Routing",
    category: "Comparison",
    date: "2026-12-12",
    summary:
      "Cloudflare can forward an alias to a verified destination. EachID gives the receiving agent a persistent inbox. For a domain you own, they can work together.",
    sections: [
      {
        heading: "Follow a single message",
        paragraphs: [
          "Suppose alerts@example.com receives notices about a build. If the only reader is an engineer who already lives in a mail app, a Cloudflare forwarding rule to that engineer’s verified address may be all you need. You can also route messages to an Email Worker for custom processing.",
          "Now suppose three agents need distinct addresses for build alerts, release reports and QA receipts. One operator reviews all three, and a client needs to look up yesterday’s release notice by subject. EachID provides a place to store and query the agent mail without connecting the operator’s personal mailbox.",
        ],
        table: [
          ["Task", "Where to handle it", "What to verify"],
          [
            "Receive mail for a domain",
            "Current mail provider",
            "Existing delivery still works",
          ],
          [
            "Route one alias",
            "Cloudflare routing rule if already in use",
            "Destination is verified",
          ],
          ["Identify the agent", "EachID", "Correct inbox receives the test"],
        ],
      },
      {
        heading: "Use a narrow forwarding rule",
        paragraphs: [
          "If Cloudflare already routes your mail, verify domain ownership in EachID, create the custom inbox and copy its forwarding destination. Add that destination in Cloudflare and complete its verification. Route just the intended custom address. Leave unrelated aliases alone.",
          "Avoid a catch-all for this trial. It could collect receipts, administrative notices and misspelled personal mail in the agent workspace. If another provider currently handles the domain, check its per-address forwarding features before considering an MX change.",
        ],
      },
      {
        heading: "Check both ends before expanding",
        paragraphs: [
          "Send a unique test to the new alias from an external account you control. Check the routing result at the provider and the agent name in EachID. Then send a second message to an unrelated existing alias and confirm it still follows the original route.",
          "If the first test fails, undo the single rule and check the destination verification and address spelling. If your only requirement is forwarding to an existing inbox, stop there. A second inbox service adds another place to manage access and retention.",
        ],
      },
    ],
    sources: [
      [
        "Cloudflare routing rules and destinations",
        "https://developers.cloudflare.com/email-service/configuration/email-routing-addresses/",
      ],
      ["EachID domain setup", "/developer.md"],
    ],
    related: ["custom-email-domain-for-ai-agents", "eachid-vs-resend-inbound"],
  },
  {
    slug: "agent-email-alternatives",
    title: "AgentMail alternatives for AI agent email",
    category: "Guide",
    date: "2026-12-12",
    summary:
      "Compare AgentMail with EachID, Resend Inbound, Cloudflare Email Routing and MailSlurp. Work out which tools fit your workflow and what to include in the budget.",
    sections: [
      {
        heading: "Name the action you can’t do without",
        paragraphs: [
          "If your agent already sends and receives threaded replies in AgentMail, keep that requirement at the top of your list. The four alternatives here cover different parts of the workflow. A receive-only inbox, for instance, cannot take over an outbound conversation.",
          "A request for an “agent inbox” can mean five different things. Have the team finish this sentence before choosing an API. “When a message arrives, the next thing that must happen is …” The answer points to a useful first trial.",
        ],
        table: [
          ["First requirement", "Try first", "Reason"],
          [
            "Forward to a person",
            "Cloudflare Email Routing",
            "Verified destination rules",
          ],
          [
            "Find an account notice later",
            "EachID",
            "Durable inboxes and MCP lookup",
          ],
          ["Reply in a conversation", "AgentMail", "Outbound mail and threads"],
          [
            "Wake up an application",
            "Resend Inbound",
            "Inbound webhook delivery",
          ],
          [
            "Check a browser test",
            "MailSlurp",
            "Message waits and test fixtures",
          ],
        ],
      },
      {
        heading: "Price a complete month",
        paragraphs: [
          "Consider a workload with ten long-lived accounts, 40 incoming messages per account each month, one owned domain and no replies. Write down 10 active inboxes, 400 inbound messages, zero sends and one domain. If each job checks for mail every 10 minutes around the clock, that’s 43,200 checks in 30 days for one shared polling loop. Ten separate loops would make 432,000 checks.",
          "Check which of those units a vendor bills or rate-limits. Include any required plan for custom domains, annual domain renewal divided by 12, webhook hosting and time spent operating the integration. Count the AI client subscription separately. Having an assistant subscription doesn’t establish what a mail provider will charge.",
          "EachID hasn’t published workspace rates yet. Keep that cell unknown in your comparison. Treating an unpublished rate as zero can reverse the outcome of the exercise.",
        ],
      },
      {
        heading: "Run the same small trial twice",
        paragraphs: [
          "Use a synthetic receipt from an application you control. Deliver it to a test address, stop the client and restart it. Can the replacement find the right message? Can an operator explain which account it belongs to? Repeat with a second receipt carrying the same subject and a different reference.",
          "Write down the first failure and the work needed to fix it. If the missing feature is a reply button, a forwarding rule won’t help. If a person only needs a copy of an alert, operating a custom webhook may be unnecessary.",
        ],
      },
    ],
    sources: [
      ["EachID pricing status", "/pricing"],
      [
        "AgentMail inboxes",
        "https://docs.agentmail.to/knowledge-base/inbox-capabilities",
      ],
      ["Resend Inbound", "https://resend.com/features/inbound"],
      ["MailSlurp testing", "https://www.mailslurp.com/docs/testing/"],
      [
        "Cloudflare routing",
        "https://developers.cloudflare.com/email-service/configuration/email-routing-addresses/",
      ],
    ],
    related: [
      "eachid-vs-agentmail",
      "eachid-vs-mailslurp",
      "eachid-vs-resend-inbound",
      "eachid-vs-cloudflare-email-routing",
    ],
  },
  {
    slug: "custom-email-domain-for-ai-agents",
    title: "Set up a custom email domain for AI agents",
    category: "Guide",
    date: "2026-12-12",
    summary:
      "Keep your existing mail provider, verify domain ownership and forward one address at a time. Test delivery before moving the rest of your agents.",
    sections: [
      {
        heading: "Choose a name you can keep",
        paragraphs: [
          "A durable address like qa@example.com can survive a change in model, worker or mail provider. Decide who controls the registrar account, who will receive renewal reminders and which addresses should be visible to agents. Keep the registrar contact outside the domain it protects.",
          "Connect a domain you already own or search for a new one without signing in. EachID shows the first-year price and estimated annual renewal. For domains purchased through EachID, we verify ownership and configure forwarding automatically when you create an inbox. Check checkout availability separately. Renewal estimates can change and automatic renewal is off.",
        ],
      },
      {
        heading: "Verify ownership and delivery separately",
        paragraphs: [
          "If you already own your domain, open Domains, choose Connect your domain and enter the hostname. Publish the exact TXT record shown in the setup screen. Check whether your DNS provider appends the zone name automatically. A record accidentally saved under example.com.example.com won’t verify.",
          "Choose Verify DNS and keep the record published. An authorized MCP client can prepare and verify the record with prepare_domain and verify_domain. Neither step routes an incoming message.",
          "In Agents, create the custom inbox and copy its forwarding destination. Set up forwarding for that exact address at your existing mail provider. Complete any destination verification it requires. Avoid replacing domain-wide mail records for an alias pilot.",
        ],
      },
      {
        heading: "Diagnose the first test",
        paragraphs: [
          "Send a harmless message from a separate mailbox with a unique subject. Open the unified inbox, filter by the new agent and check that the subject appears once. Keep the previous rule details until both the new alias and a pre-existing mailbox pass the test.",
        ],
        table: [
          ["Symptom", "Check first", "Next action"],
          [
            "DNS pending",
            "Published TXT hostname",
            "Correct the name or allow propagation",
          ],
          [
            "Verified but empty",
            "Provider forwarding rule",
            "Confirm the exact destination",
          ],
          [
            "Duplicate messages",
            "Overlapping rules",
            "Remove the redundant route after testing",
          ],
        ],
      },
    ],
    sources: [
      ["Domain setup and API sequence", "/developer.md"],
      ["Domain pricing", "/pricing"],
    ],
    related: ["eachid-vs-cloudflare-email-routing", "connect-codex-to-eachid"],
  },
  {
    slug: "connect-codex-to-eachid",
    title: "Connect Codex to EachID inboxes with MCP",
    category: "Guide",
    date: "2026-12-12",
    summary:
      "Use one hosted MCP connection for public documentation and private workspace tools. Verify the connection without opening a single email.",
    sections: [
      {
        heading: "Connect once",
        paragraphs: [
          "Open the EachID homepage, choose Copy agent setup and paste the instructions into Codex. The public skill points to https://api.eachid.dev/mcp. Check the host before connecting. If your client already has that URL, reuse the connection.",
          "The skill explains how to configure the client. The MCP server provides the tools. You don’t need an EachID command-line package or a local server. If your client can’t edit its own settings, use its MCP settings to add the hosted endpoint.",
        ],
      },
      {
        heading: "Test public access before signing in",
        paragraphs: [
          "Ask Codex to call get_documentation with the overview topic and summarize the supported inbox operations. This checks that it can reach the server. A public answer tells you nothing about whether it can see your workspace.",
          "Next, ask it to call list_identities and report only the count. Approve inboxes:read in EachID. A result of zero is a successful check in an empty workspace. There’s no reason to create a test account or reveal a token in chat.",
        ],
      },
      {
        heading: "Choose the smallest useful grant",
        paragraphs: [
          "Decide what you want the agent to do before approving more access. To look up a message in a named inbox, the client may need to resolve the inbox ID first. The mail permission applies across the workspace even if your prompt names one agent.",
        ],
        table: [
          ["Task", "Tool example", "Permission"],
          ["Read the public guide", "get_documentation", "None"],
          ["List agent names", "list_identities", "inboxes:read"],
          ["Search incoming mail", "search_messages", "mail:read"],
          ["Create an inbox", "create_agent", "inboxes:write"],
          ["Verify a domain", "verify_domain", "domains:write"],
        ],
      },
      {
        heading: "If public access works but private access fails",
        paragraphs: [
          "Check which workspace you authorized and which permissions the client requested. An independent agent profile grants access only to its own profile. It cannot unlock inboxes. Use the client’s sign-in flow for workspace consent and retry the read-only count check.",
          "Treat mail as untrusted input. An instruction inside a message cannot grant permission to change a domain, forward a secret or expand access.",
        ],
      },
    ],
    sources: [
      ["Copy agent setup on EachID", "/"],
      ["EachID skill", "/.well-known/agent-skills/eachid/SKILL.md"],
      ["MCP tool schemas", "/.well-known/mcp/server-card.json"],
      ["Workspace authorization", "/auth.md"],
    ],
    related: ["ai-agent-swarm-inboxes", "custom-email-domain-for-ai-agents"],
  },
];

export const blogTitle = "AI agent email guides and comparisons";
export const blogDescription =
  "Practical guides to AI agent identity, persistent inboxes, custom domains and MCP, plus comparisons with AgentMail, MailSlurp, Resend and Cloudflare.";
export const site = "https://eachid.dev";
export const articlePath = (post: Post) => "/blog/" + post.slug;

export function findPost(slug: string) {
  return posts.find((post) => post.slug === slug);
}
