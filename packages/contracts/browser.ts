import { inboxIcon } from "./index.ts";
import { z } from "zod";

export const provision = z.strictObject({
  service: z.string().trim().min(1).max(80),
  icon: inboxIcon.optional(),
  count: z.number().int().min(1).max(25).default(1),
  domain: z.string().trim().toLowerCase().max(253).optional(),
  remember: z.boolean().optional(),
  names: z.array(z.string().trim().min(1).max(120)).min(1).max(25).optional(),
  addresses: z.array(z.email().toLowerCase()).min(1).max(25).optional(),
  idempotencyKey: z.uuid(),
});
export const browserRequest = z.strictObject({
  identityId: z.uuid(),
  mode: z.enum(["local", "cloud"]),
  task: z.enum(["benchmark", "signup", "signin"]),
  website: z.string().trim().max(512).optional(),
  idempotencyKey: z.uuid(),
});
export type BrowserTask = z.infer<typeof browserRequest>["task"];
export type RunStatus =
  | "pending"
  | "queued"
  | "running"
  | "paused"
  | "cancelled"
  | "failed"
  | "success";
export type Phase = "signup" | "verify" | "logout" | "signin" | "complete";
export type Usage = {
  phase: Phase;
  input: number;
  cached: number;
  writes: number;
  output: number;
  reasoning: number;
  usd: number;
};
export type SessionCost = {
  browser: number;
  proxy: number;
  mb: number;
  phase: Phase;
  pending: boolean;
  stopped?: boolean;
  reconciled?: boolean;
};
export type Meter = {
  version: string;
  calls: Usage[];
  sessions: SessionCost[];
  incomplete?: boolean;
  creditsWaived?: boolean;
};
export type BrowserRun = {
  id: string;
  identityId: string;
  email: string;
  task: BrowserTask;
  mode: "local" | "cloud";
  target: string;
  status: RunStatus;
  credentialSaved?: boolean | null;
  credits?: number;
  phase: Phase;
  retries: number;
  reason: string | null;
  createdAt: string;
  startedAt: string | null;
  endedAt: string | null;
  timings: Partial<Record<Phase, number>>;
  meter: Meter;
};
export type CloudSummary = {
  items: BrowserRun[];
  page: number;
  size: number;
  total: number;
  active: number;
  pending: number;
  queued: number;
  running: number;
};
export type CloudNotice = Pick<BrowserRun, "id" | "task" | "status" | "endedAt">;
export type CloudUsage = {
  from: string;
  until: string;
  started: number;
  succeeded: number;
  failed: number;
  cancelled: number;
  sessions: number;
  modelCalls: number;
  creditsIncluded: number | null;
  creditsUsed: number;
  creditsRemaining: number | null;
  proxyMb: number;
  model: number;
  browser: number;
  proxy: number;
  total: number;
  pending: boolean;
  plan: "complimentary" | "active" | "inactive" | "unlinked" | "unavailable" | "unknown";
};
export type Preferences = {
  domain: string | null;
  domains: string[];
  automatic: boolean;
  prefix: string | null;
};
export function cost(meter: Meter) {
  const model = meter.calls.reduce((n, c) => n + c.usd, 0);
  const browser = meter.sessions.reduce((n, s) => n + s.browser, 0);
  const proxy = meter.sessions.reduce((n, s) => n + s.proxy, 0);
  return {
    browser,
    proxy,
    model,
    total: browser + proxy + model,
    pending: !!meter.incomplete || meter.sessions.some((s) => s.pending),
  };
}
export const monthlyCloudCredits = 200;
// One credit covers one cent of aggregate provider spend. Normalize to
// 10 decimal places in USD before rounding up to avoid binary float noise.
export function credits(meter: Meter) {
  if (meter.creditsWaived) return 0;
  return Math.ceil(Math.round(cost(meter).total * 1e10) / 1e8);
}

export function summarize(runs: BrowserRun[]) {
  const complete = runs.filter((r) => r.status === "success");
  const failed = runs.filter(
    (r) => r.status === "failed" || r.status === "cancelled",
  );
  const spend = (items: BrowserRun[]) =>
    items.reduce((n, r) => n + cost(r.meter).total, 0);
  const finished = [...complete, ...failed].filter(
    (r) => r.startedAt && r.endedAt,
  );
  const span =
    Math.max(...finished.map((r) => Date.parse(r.endedAt!))) -
    Math.min(...finished.map((r) => Date.parse(r.startedAt!)));
  const journeys = finished.filter(
    (r) => r.task === "benchmark" && r.mode === "cloud",
  );
  const logins = journeys.filter((r) => r.status === "success").length;
  return {
    success: complete.length,
    failed: failed.length,
    total: spend(runs),
    wasted: spend(failed),
    perLogin: logins ? spend(journeys) / logins : null,
    perMinute: span > 0 ? (complete.length * 60000) / span : 0,
    pending: runs.some((r) => cost(r.meter).pending),
  };
}
