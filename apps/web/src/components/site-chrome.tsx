import { ArrowUpRight } from "lucide-react";
import { Brand } from "./brand";

const navigation = [
  { label: "Platform", href: "/#platform" },
  { label: "Developers", href: "/docs" },
  { label: "Blog", href: "/blog" },
  { label: "Pricing", href: "/pricing" },
];

export function SiteHeader({
  current,
}: {
  current?: "Developers" | "Blog" | "Pricing";
}) {
  return (
    <header className="site-header">
      <div className="site-width header-inner">
        <Brand />
        <nav aria-label="Main navigation">
          {navigation.map(({ label, href }) => (
            <a
              key={label}
              href={href}
              aria-current={label === current ? "page" : undefined}
            >
              {label}
            </a>
          ))}
        </nav>
        <a className="primary header-workspace" href="/workspace?view=Overview">
          Open workspace <ArrowUpRight size={16} />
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
        <a href="/docs">Documentation</a>
        <a href="/blog">Blog</a>
        <a href="/pricing">Pricing</a>
        <a href="/workspace?view=Overview">Workspace</a>
      </nav>
    </footer>
  );
}
