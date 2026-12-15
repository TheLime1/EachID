import "./lib/outlook-return";
import { createRouter as createTanStackRouter } from "@tanstack/react-router";
import { routeTree } from "./routeTree.gen";
import { startMonitoring } from "./lib/monitoring";

if (typeof window !== "undefined" && import.meta.env.PROD && import.meta.env.VITE_SENTRY_DSN) {
  startMonitoring(import.meta.env.VITE_SENTRY_DSN, import.meta.env.VITE_SENTRY_RELEASE);
}

export function getRouter() {
  const router = createTanStackRouter({
    routeTree,
    scrollRestoration: true,
    defaultPreload: "intent",
    defaultPreloadStaleTime: 0,
  });

  return router;
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}
