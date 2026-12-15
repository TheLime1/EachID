EachID / Agent testing

# AI Agent Login Benchmark.

Can your agent create an account, verify its email and sign in again? Give this prompt to Codex, Claude or another browser agent connected to EachID.

[Set up EachID](https://eachid.dev/docs#website-accounts)

## What counts as one login?

One journey includes registration, code retrieval from an EachID inbox, verification, sign-out and a fresh sign-in. Internal delivery excludes external email transit time.

Your agent reports completion time, retries and any failed steps privately. Local runs are free and can run in parallel with separate mailboxes. Cloud runs one task per user at a time. Cloud task reports show how many credits each run used.

## Agent prompt

Use EachID Accounts and my local browser to run one EachID login benchmark. Choose an unused EachID inbox or provision one named Benchmark with provision_inboxes. Request a local benchmark through request_browser_task and open its exercise URL in my signed-in browser. Generate a unique disposable password privately, verify the matching message, sign out and sign in again. Keep secrets private. Report the timings and result from get_browser_task.
