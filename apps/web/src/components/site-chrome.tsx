import { ArrowUpRight, Menu, X } from "lucide-react";
import { useRef, useState } from "react";
import { Brand } from "./brand";

export function SiteHeader({
  current,
}: {
  current?: "Developers" | "Blog" | "Pricing";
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
          <a href="/#domains">Domains</a>
          <a
            className="mobile-resource"
            href="/docs"
            aria-current={docs ? "page" : undefined}
          >
            Developers
          </a>
          <a
            className="mobile-resource"
            href="/blog"
            aria-current={current === "Blog" ? "page" : undefined}
          >
            Blog
          </a>
        </div>
        <a
          href="/pricing"
          onClick={() => setOpen(false)}
          aria-current={current === "Pricing" ? "page" : undefined}
        >
          Pricing
        </a>
      </nav>
      <div className="site-resources">
        <a href="/blog" aria-current={current === "Blog" ? "page" : undefined}>
          Blog
        </a>
        <a className="landing-button" href={docs ? "#api-reference" : "/docs"}>
          {docs ? "API reference" : "Read docs"} <ArrowUpRight size={16} />
        </a>
      </div>
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className="site-footer site-width">
      <Brand />
      <nav aria-label="Footer navigation">
        <a href="/#domains">Domains</a>
        <a href="/docs">Documentation</a>
        <a href="/blog">Blog</a>
        <a href="/pricing">Pricing</a>
      </nav>
    </footer>
  );
}
