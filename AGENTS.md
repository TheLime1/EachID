# EachID repository instructions

## Skills, copyable prompts, Privacy and Terms

The user owns all project skills, their supporting files and release metadata, all prompts intended for users to copy or agents to follow (including setup prompts and MCP instructions), and both the Privacy and Terms pages (including shared sources such as `apps/web/src/components/policy.tsx`). Change them only with the user's explicit authorization. Limit each edit to the specific behavior or text the user requested. Preserve unrelated rules, defaults, examples and wording. Do not change them incidentally during cleanup, optimization, formatting, a release or other feature work.

If an additional change to any of these materials seems necessary, first show the user what would change, where and why, ask for authorization, and wait for an explicit answer. Permission for one change does not grant permission for another. For an authorized skill release, keep required version and digest updates mechanical and preserve previous digests.

## Protected CAPTCHA materials

**Do not inspect or edit anything related to CAPTCHA unless the user explicitly requests that specific action.** This covers all project code, settings, provider options, tests, logs, prompts, skills, documentation, and deployment configuration. Scope searches and reviews to avoid this material. If it appears incidentally, skip it. If a task requires inspecting or changing it, explain what access is needed and why, then wait for explicit authorization. Permission to read does not authorize edits. A general request to debug, refactor, test, or deploy does not grant this permission.

The user owns the live Railway `SOLVE_CAPTCHAS` key. Never inspect, print, export, change, or delete its live value unless the user explicitly authorizes that specific action. Avoid bulk variable reads and replacements that include it. Use synthetic values for tests and verify releases through deployment status and health checks. Ask before changing the code that interprets this setting.

## Pricing

The user owns `apps/web/src/routes/pricing.tsx` and the generated `pricing.md`. Unless the user explicitly asks, do not open, inspect, review, manually edit, or format either file. Do not add tests that prescribe their content or layout.

Normal builds and deployments may compile the pricing route and automatically generate `pricing.md` from it. Include the user's source changes in requested releases without reviewing their contents. Keep generated Markdown in the ignored build output only. Never commit generated copies or write them into `apps/web/public/`.
