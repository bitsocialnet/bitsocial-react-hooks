import { Search as SearchIcon, X } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";

type SearchEntry = { title: string; group: string; url: string; text: string };
type SearchStatus = "idle" | "loading" | "ready" | "error";

function searchMessage(status: SearchStatus, query: string, count: number) {
  if (status === "loading") return "Loading documentation…";
  if (status === "error")
    return "Search could not load. Close and reopen to retry, or browse the docs.";
  if (status === "idle") return "Type to find a hook or a guide.";
  if (!query) return "Start here, or search for a hook.";
  if (!count) return "No results. Try “feed”, “account”, or “publishing”.";
  if (count === 1) return `1 result for “${query}”`;
  return `${count === 12 ? "Top 12" : count} results for “${query}”`;
}

export default function Search({ beforeOpen }: { beforeOpen?: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const request = useRef<AbortController | null>(null);
  const [index, setIndex] = useState<SearchEntry[] | null>(null);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<SearchStatus>("idle");

  const openSearch = useEffectEvent(async () => {
    if (!dialog.current || dialog.current.open) return;
    beforeOpen?.();
    dialog.current.showModal();
    input.current?.focus();
    if (index || request.current) return;

    const controller = new AbortController();
    request.current = controller;
    setStatus("loading");
    try {
      const response = await fetch("/search.json", { signal: controller.signal });
      if (!response.ok) throw new Error("Search unavailable");
      const entries: SearchEntry[] = await response.json();
      if (!controller.signal.aborted) {
        setIndex(entries);
        setStatus("ready");
      }
    } catch {
      if (!controller.signal.aborted) setStatus("error");
    } finally {
      if (request.current === controller) request.current = null;
    }
  });

  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        void openSearch();
      }
    };
    // One dialog serves every trigger: the topbar, its mobile menu, and static pages such as the 404.
    const handleTrigger = (event: MouseEvent) => {
      if (event.target instanceof Element && event.target.closest("[data-search-open]")) {
        void openSearch();
        return;
      }
      // Older browsers send backdrop clicks to the dialog itself. Keep clicks
      // on the dialog's own background inside the dialog.
      const modal = dialog.current;
      if (!modal || event.target !== modal || "closedBy" in HTMLDialogElement.prototype) return;
      const { left, right, top, bottom } = modal.getBoundingClientRect();
      if (
        event.clientX < left ||
        event.clientX > right ||
        event.clientY < top ||
        event.clientY > bottom
      )
        modal.close();
    };
    document.addEventListener("keydown", handleShortcut);
    document.addEventListener("click", handleTrigger);
    return () => {
      document.removeEventListener("keydown", handleShortcut);
      document.removeEventListener("click", handleTrigger);
    };
  }, []);

  useEffect(() => () => request.current?.abort(), []);

  const normalizedQuery = query.trim().toLowerCase();
  const terms = normalizedQuery.split(/\s+/).filter(Boolean);
  const matches = (index ?? [])
    .filter((entry) =>
      terms.every((term) => `${entry.title} ${entry.text}`.toLowerCase().includes(term)),
    )
    .sort(
      (a, b) =>
        Number(b.title.toLowerCase().includes(normalizedQuery)) -
        Number(a.title.toLowerCase().includes(normalizedQuery)),
    )
    .slice(0, 12);

  return (
    <dialog ref={dialog} id="search-dialog" aria-labelledby="search-title" closedby="any">
      <div className="search-top">
        <SearchIcon size={20} />
        <label id="search-title" className="sr-only" htmlFor="docs-search">
          Search documentation
        </label>
        <input
          ref={input}
          id="docs-search"
          type="search"
          placeholder="Search hooks, guides, and recipes…"
          autoComplete="off"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            // Search inputs consume Escape to clear text before the dialog can close.
            if (event.key === "Escape" && !event.nativeEvent.isComposing) {
              event.preventDefault();
              dialog.current?.close();
            }
          }}
        />
        <button
          type="button"
          className="icon-button"
          onClick={() => dialog.current?.close()}
          aria-label="Close search"
        >
          <X size={20} />
        </button>
      </div>
      <p id="search-status" className="search-status" role="status">
        {searchMessage(status, query.trim(), matches.length)}
      </p>
      <div id="search-results">
        {matches.map((entry) => {
          const position = normalizedQuery ? entry.text.toLowerCase().indexOf(terms[0]) : 0;
          const start = Math.max(0, position - 45);
          return (
            <a key={entry.url} href={entry.url} className="search-result">
              <small>{entry.group}</small>
              <strong>{entry.title}</strong>
              <span>
                {start ? "…" : ""}
                {entry.text.slice(start, start + 150)}…
              </span>
            </a>
          );
        })}
      </div>
      <div className="search-hint">
        <span>
          <kbd>Tab</kbd> to browse results
        </span>
        <span>
          <kbd>Esc</kbd> to close
        </span>
      </div>
    </dialog>
  );
}
