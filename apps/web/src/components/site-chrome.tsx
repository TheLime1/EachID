import { ArrowUpRight, Menu, X } from "lucide-react";
import { useRef, useState } from "react";
import { Brand } from "./brand";

export function DashboardLink() {
  return (
    <a
      className="landing-button dashboard-link"
      href="/workspace?view=Overview"
    >
      Dashboard <ArrowUpRight size={16} aria-hidden="true" />
    </a>
  );
}

export function SiteHeader({
  current,
}: {
  current?: "Developers" | "Pricing";
}) {
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const docs = current === "Developers";
  return (
    <header
      className="site-header"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (open && event.key === "Escape") {
          setOpen(false);
          toggle.current?.focus();
        }
      }}
    >
      <Brand />
      <nav aria-label="Main navigation">
        <button
          ref={toggle}
          type="button"
          aria-label={open ? "Close menu" : "Open menu"}
          aria-controls="site-links"
          aria-expanded={open}
          onClick={(event) => {
            event.currentTarget.focus();
            setOpen(!open);
          }}
        >
          {open ? <X /> : <Menu />}
        </button>
        <div id="site-links" data-open={open} onClick={() => setOpen(false)}>
          <a href="/#platform">Platform</a>
          <a
            href="/pricing"
            aria-current={current === "Pricing" ? "page" : undefined}
          >
            Pricing
          </a>
          <a href="/docs" aria-current={docs ? "page" : undefined}>
            Docs
          </a>
        </div>
      </nav>
      <DashboardLink />
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="footer-links">
        <Brand />
        <nav aria-label="Footer navigation">
          <a href="/#platform">Platform</a>
          <a href="/#domains">Domains</a>
          <a href="/pricing">Pricing</a>
          <a href="/docs">Documentation</a>
          <a href="/blog">Blog</a>
          <a href="/benchmark">Benchmark</a>
          <a href="/privacy">Privacy</a>
          <a href="/terms">Terms</a>
        </nav>
        <DashboardLink />
      </div>
      <svg className="footer-wordmark" viewBox="0 0 1200 320" aria-hidden="true">
        {/* Offset the font's side bearings and trailing negative tracking. */}
        <text x="581" y="302" textAnchor="middle" textLength="1152" lengthAdjust="spacingAndGlyphs">
          Each<tspan>ID</tspan>
        </text>
      </svg>
    </footer>
  );
}
