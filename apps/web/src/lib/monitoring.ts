import { globalHandlersIntegration, init, type ErrorEvent } from "@sentry/react";

// Mail, Vault values and OAuth URLs can occur in exception messages, DOM
// breadcrumbs, request context and stack URLs. Construct an allowlist event.
export function safeBrowserError(event: ErrorEvent): ErrorEvent | null {
  const exception = event.exception?.values?.at(-1);
  if (!exception) return null;
  const frames = exception.stacktrace?.frames?.flatMap(frame => {
    if (!frame.filename) return [];
    try {
      const url = new URL(frame.filename);
      if (url.origin !== location.origin || !/^\/assets\/[\w.-]+\.js$/.test(url.pathname)) return [];
      return [{ filename: url.origin + url.pathname, lineno: frame.lineno, colno: frame.colno, in_app: true }];
    } catch {
      return [];
    }
  });
  if (!frames?.length) return null;
  const type = /^(?:Type|Range|Reference|Syntax|URI|Eval|Aggregate)?Error$/.test(exception.type ?? "")
    ? exception.type : "Error";
  return {
    type: undefined,
    event_id: event.event_id,
    timestamp: event.timestamp,
    platform: "javascript",
    level: "error",
    environment: event.environment,
    release: event.release,
    exception: { values: [{ type, value: "Unhandled browser error", stacktrace: { frames } }] },
  };
}

export function startMonitoring(dsn: string, release?: string) {
  init({
    dsn,
    release,
    environment: "production",
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      stackFrameVariables: false,
      frameContextLines: 0,
    },
    defaultIntegrations: false,
    integrations: [globalHandlersIntegration()],
    beforeSend: safeBrowserError,
  });
}
