import {
  AnchorProvider,
  ScrollProvider,
  TOCItem,
  useActiveAnchor,
} from "fumadocs-core/toc";
import { ChevronDown, FileText, ListTree, Search, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import sections from "virtual:eachid-guide";
import { withIntegrationMarks } from "./integration-name";

const toc = sections.map(({ title, id, depth }) => ({
  title,
  url: "#" + id,
  depth,
}));
const row = 30;
const offsets = sections.map(({ depth }) => (depth === 3 ? 18 : 6));
const track =
  offsets.reduce((path, x, i) => {
    if (!i) return "M6 15";
    return x === offsets[i - 1]
      ? path
      : path + " V" + (row * i - 6) + " L" + x + " " + (row * i + 6);
  }, "") +
  " V" +
  (sections.length * row - row / 2);

function GuideSearch({ onClose }: { onClose: () => void }) {
  const [shortcutLabel, setShortcutLabel] = useState("Ctrl K");
  const dialog = useRef<HTMLDialogElement>(null);
  const [term, setTerm] = useState("");
  const query = term.trim().toLowerCase();
  const matches = sections
    .filter((s) => s.markdown.toLowerCase().includes(query))
    .sort(
      (a, b) =>
        Number(b.title.toLowerCase().includes(query)) -
        Number(a.title.toLowerCase().includes(query)),
    );
  useEffect(() => {
    if (/Mac|iPhone|iPad/.test(navigator.platform)) setShortcutLabel("⌘ K");
    function shortcut(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        dialog.current?.showModal();
        dialog.current?.querySelector("input")?.select();
      }
    }
    document.addEventListener("keydown", shortcut);
    return () => document.removeEventListener("keydown", shortcut);
  }, []);
  return (
    <>
      <button
        className="guide-search"
        aria-label="Search docs"
        onClick={() => dialog.current?.showModal()}
      >
        <Search size={16} />
        <span>Search docs</span>
        <kbd>{shortcutLabel}</kbd>
      </button>
      <dialog
        className="guide-results"
        ref={dialog}
        aria-label="Search docs"
        onClose={onClose}
        onKeyDown={(event) => {
          if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
          event.preventDefault();
          const items = Array.from(
            event.currentTarget.querySelectorAll<HTMLElement>("input, a"),
          );
          const i = items.indexOf(event.target as HTMLElement);
          items[
            (i + (event.key === "ArrowDown" ? 1 : -1) + items.length) %
              items.length
          ].focus();
        }}
      >
        <form
          method="dialog"
          onSubmit={(event) => {
            event.preventDefault();
            dialog.current?.querySelector("a")?.click();
          }}
        >
          <Search size={19} />
          <input
            placeholder="Search sections, tools or endpoints"
            aria-label="Search the guide"
            value={term}
            onChange={(e) => setTerm(e.target.value)}
          />
          <button
            type="button"
            onClick={() => dialog.current?.close()}
            aria-label="Close search"
          >
            <X size={18} />
          </button>
        </form>
        <div>
          {matches.map((section) => (
            <a
              key={section.id}
              href={"#" + section.id}
              onClick={() => dialog.current?.close()}
            >
              <FileText size={16} />
              <span>{withIntegrationMarks(section.title)}</span>
            </a>
          ))}
          {!matches.length && (
            <p>No matching sections. Try “domain” or “inbox”.</p>
          )}
        </div>
      </dialog>
    </>
  );
}

function Outline() {
  const [open, setOpen] = useState(false);
  const nav = useRef<HTMLElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const active = useActiveAnchor();
  const index = Math.max(
    0,
    sections.findIndex((s) => s.id === active),
  );
  const y = (index + 0.5) * row;
  return (
    <aside
      className="guide-outline"
      data-open={open}
      onKeyDown={(e) => {
        if (open && e.key === "Escape") {
          setOpen(false);
          toggle.current?.focus();
        }
      }}
    >
      <GuideSearch onClose={() => setOpen(false)} />
      <button
        ref={toggle}
        className="guide-toggle"
        aria-label={"On this page, " + sections[index].title}
        aria-expanded={open}
        aria-controls="guide-links"
        onClick={() => setOpen(!open)}
      >
        <ListTree size={17} />
        <span>{withIntegrationMarks(sections[index].title)}</span>
        <ChevronDown size={15} />
      </button>
      <div className="guide-aside-title">
        <ListTree size={16} />
        On this page
      </div>
      <nav aria-label="On this page" id="guide-links" ref={nav}>
        <ScrollProvider containerRef={nav}>
          <div className="track-list">
            <svg aria-hidden="true" width="24" height={row * sections.length}>
              <path
                d={track}
                stroke="#414442"
                fill="none"
                strokeWidth="1.5"
                strokeLinejoin="round"
              />
              <clipPath id="guide-progress">
                <rect width="24" height={y} />
              </clipPath>
              <path
                d={track}
                stroke="currentColor"
                fill="none"
                strokeWidth="1.5"
                strokeLinejoin="round"
                clipPath="url(#guide-progress)"
              />
              <circle
                r="3.5"
                fill="currentColor"
                style={{
                  transform: "translate(" + offsets[index] + "px," + y + "px)",
                }}
              />
            </svg>
            {toc.map((item, i) => (
              <TOCItem
                key={item.url}
                href={item.url}
                aria-current={index === i ? "location" : undefined}
                style={{ height: row, paddingLeft: offsets[i] + 15 }}
                onClick={() => setOpen(false)}
              >
                <span>{withIntegrationMarks(item.title)}</span>
              </TOCItem>
            ))}
          </div>
        </ScrollProvider>
      </nav>
      <a href="/developer.md" className="guide-raw">
        <FileText size={15} />
        View as Markdown
      </a>
    </aside>
  );
}

export function GuideOutline() {
  return (
    <AnchorProvider toc={toc} single>
      <Outline />
    </AnchorProvider>
  );
}
