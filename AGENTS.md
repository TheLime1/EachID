# EachID repository instructions

The user owns `apps/web/src/routes/pricing.tsx` and the generated `pricing.md`. Unless the user explicitly asks, do not open, inspect, review, manually edit, or format either file. Do not add tests that prescribe their content or layout.

Normal builds and deployments may compile the pricing route and automatically generate `pricing.md` from it. Include the user's source changes in requested releases without reviewing their contents. Keep generated Markdown in the ignored build output only. Never commit generated copies or write them into `apps/web/public/`.
