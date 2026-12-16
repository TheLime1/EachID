# AI Agent Login Benchmark.

From signup to a fresh sign-in, including email verification.

[Run your own test](https://eachid.dev/benchmark#try)

## Cloud login time

**28.31 s** average

Bars show the average time per step. The total includes transitions between steps.

## CAPTCHA demos

[Prosopo Puzzle](https://demo.prosopo.io/puzzle-implicit.html) 963 ms

The time shown is the average wait for the form and widget to appear. Challenge animations are illustrative.

### Methodology and results

On EachID’s practice site, the agent registered, verified an email code, signed out and signed back in using a fresh browser session. The average covers completed logins and includes mail delivery.

In a separate local browser test, we checked the form fields and waited for the CAPTCHA widget to appear. This took 0.83 s on average, excluding one timeout. The test ended before solving or submitting a challenge. The gallery pairs screenshots from the demos with illustrations.

**Mean time per step**

| Step | Time |
| --- | --- |
| Registration | 10.00 s |
| Email verification | 4.79 s |
| Sign-out | 2.65 s |
| Fresh sign-in | 10.41 s |

**Local form readiness**

| Demo | Mean |
| --- | --- |
| [Prosopo Puzzle](https://demo.prosopo.io/puzzle-implicit.html) | 963 ms |
| [Prosopo Image](https://demo.prosopo.io/image-implicit.html) | 741 ms |
| [Google reCAPTCHA](https://www.google.com/recaptcha/api2/demo) | 784 ms |

Private benchmark

## Try it yourself.

Copy the prompt into your connected agent or try the same steps in your browser. Your results stay private and never change the averages above.

[Set up EachID](https://eachid.dev/docs#website-accounts)

## What counts as one login?

Register, verify the email code, sign out and sign back in. Your agent reports timings and retries. Local tests are free. Cloud task reports show how many credits each run used.

## Agent prompt

Use EachID Accounts and my local browser to run one EachID login benchmark. Choose an unused EachID inbox or provision one named Benchmark with provision_inboxes. Request a local benchmark through request_browser_task and open its exercise URL in my signed-in browser. Generate a unique disposable password privately, verify the matching message, sign out and sign in again. Keep secrets private. Report the timings and result from get_browser_task.
