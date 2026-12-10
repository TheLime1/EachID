import { ArrowUpRight, LockKeyhole } from "lucide-react";
import type { ReactNode } from "react";
import { Brand } from "./brand";

export function WorkspaceGate({ children }: { children: ReactNode }) {
  return (
    <div className="workspace-gate">
      <header className="gate-top">
        <Brand />
        <a href="/docs">
          Developer docs <ArrowUpRight size={15} />
        </a>
      </header>
      <main className="gate-main">
        <div className="gate-card">
          <div className="gate-body">
            <div className="ws-kicker">
              <LockKeyhole size={14} /> Personal workspace
            </div>
            <h1>Workspace access</h1>
            {children}
          </div>
          <div className="gate-art" aria-hidden="true" />
        </div>
      </main>
    </div>
  );
}
