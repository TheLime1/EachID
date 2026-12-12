import type { ReactNode } from "react";

export function WorkspaceGate({ children }: { children?: ReactNode }) {
  return (
    <main className="workspace-gate">
      <div className="gate-body">
        <a className="gate-logo" href="/" aria-label="EachID home">
          <img src="/images/eachid-logo.svg" width="52" height="52" alt="" />
        </a>
        {children ?? <p role="status">Connecting to EachID…</p>}
      </div>
    </main>
  );
}
