# AI Agent Login Benchmark.

EachID Cloud completed **all 10 logins** in the final test series with **zero form retries**.

[Run your own test](https://eachid.dev/benchmark#try)

## Cloud login time

**28.31 s** average

The fastest run took 26.92 s. 9 of 10 finished in under 30 seconds.

## Form readiness

**29 / 30** ready

The form and widget appeared in 0.83 s on average. Checks ended before solving a challenge.

### Methodology and results

On December 14, 2026, at EachID’s practice site, the agent registered, verified a code from its inbox, signed out and signed back in using a fresh browser session. The timer includes internal mail delivery. Two setup attempts preceded the ten measured runs. One failed and one was cancelled.

Separately, we checked three public demo forms ten times each in a local browser. We timed how long it took to check the fields and see the challenge widget. One check timed out. The average covers the 29 ready forms.

**Cloud login times**

| Run | Elapsed | Form retries |
| --- | --- | --- |
| 1 | 31.60 s | 0 |
| 2 | 28.32 s | 0 |
| 3 | 28.64 s | 0 |
| 4 | 27.05 s | 0 |
| 5 | 28.93 s | 0 |
| 6 | 26.92 s | 0 |
| 7 | 27.79 s | 0 |
| 8 | 28.01 s | 0 |
| 9 | 28.25 s | 0 |
| 10 | 27.62 s | 0 |

**Mean time per step**

| Step | Time |
| --- | --- |
| Registration | 10.00 s |
| Email verification | 4.79 s |
| Sign-out | 2.65 s |
| Fresh sign-in | 10.41 s |

**Local form checks**

| Form | Ready | Mean |
| --- | --- | --- |
| Puzzle | 10/10 | 0.963 s |
| Image selection | 10/10 | 0.741 s |
| reCAPTCHA | 9/10 | 0.784 s |

Private benchmark

## Try it yourself.

Copy the prompt into your connected agent or try the same steps in your browser. Your results stay private and never change the charts above.

[Set up EachID](https://eachid.dev/docs#website-accounts)

## What counts as one login?

Register, verify the email code, sign out and sign back in. Your agent reports timings and retries. Local tests are free. Cloud task reports show how many credits each run used.

## Agent prompt

Use EachID Accounts and my local browser to run one EachID login benchmark. Choose an unused EachID inbox or provision one named Benchmark with provision_inboxes. Request a local benchmark through request_browser_task and open its exercise URL in my signed-in browser. Generate a unique disposable password privately, verify the matching message, sign out and sign in again. Keep secrets private. Report the timings and result from get_browser_task.
