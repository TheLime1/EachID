# AI agent login benchmark

[Open the EachID benchmark](https://eachid.dev/benchmark) to test how Codex, Claude or another browser agent handles a complete login journey. Copy the prompt to a connected agent. The preview stays locked until the agent opens its assigned exercise. Local runs are free and can run in parallel with independent mailboxes.

The copied prompt uses Local. To use Cloud, explicitly ask for an EachID Cloud benchmark and review the private approval link. See [Local or Cloud](https://eachid.dev/docs#local-or-cloud).

## Methodology

Register with an assigned EachID address and a unique test password, retrieve a six-digit code from that inbox, verify the account, sign out and sign in again. EachID delivers the message internally. The verification interval includes retrieval and entry but excludes external mail transit.

## Private results

Ask your agent to report elapsed time, phase timings, retries and failures with `get_browser_task`. One login is one successful full journey. Cloud requires an active [subscription](https://eachid.dev/pricing) or complimentary access. Each user can run one Cloud task at a time. Additional approved tasks wait in a queue. Provider costs include failed attempts. Local subscription costs are outside EachID.
