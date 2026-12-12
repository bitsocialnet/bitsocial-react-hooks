import { Search as SearchIcon } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState, type MouseEvent, type Ref } from "react";
import Search from "./Search";
import ThemeToggle from "./ThemeToggle";

// The frosted topbar shared with bitsocial.net, chain.bitsocial.net, and bitsocialforge.com.
// Those sites measure their translated labels to pick the compact layout. These English labels have
// a fixed width, so a breakpoint at the width the same rule (logo + links + 160px buffer) gives
// keeps the prerendered HTML in the right layout before hydration and without JavaScript.
// Keep it in sync with the `.topbar-*` breakpoint in global.css.
const COMPACT_NAVIGATION_QUERY = "(max-width: 968px)";

type TopbarLink = { label: string; href: string; current?: boolean };

const githubIconPath =
  "M9 19c-4.3 1.3-4.3-2-6-2m12 5v-3.9a3.4 3.4 0 0 0-.9-2.7c3-.3 6.2-1.5 6.2-6.9A5.4 5.4 0 0 0 18.8 5a5 5 0 0 0-.1-3.5S17.5 1.2 15 3a13.4 13.4 0 0 0-7 0C5.5 1.2 4.3 1.5 4.3 1.5A5 5 0 0 0 4.2 5 5.4 5.4 0 0 0 2.7 8.6c0 5.4 3.2 6.6 6.2 6.9a3.4 3.4 0 0 0-.9 2.7V22";

// Lucide has no brand marks, so GitHub keeps its outline in the same style.
function GithubIcon() {
  return (
    <svg
      className="lucide"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={githubIconPath} />
    </svg>
  );
}

function TopbarNavLink({
  link,
  onClick,
  className,
}: {
  link: TopbarLink;
  onClick?: () => void;
  className?: string;
}) {
  return (
    <a
      href={link.href}
      className={className ? `topbar-link ${className}` : "topbar-link"}
      aria-current={link.current ? "page" : undefined}
      onClick={onClick}
    >
      {link.label}
    </a>
  );
}

function HamburgerButton({
  ref,
  isOpen,
  onClick,
}: {
  ref: Ref<HTMLButtonElement>;
  isOpen: boolean;
  onClick: () => void;
}) {
  return (
    <button
      ref={ref}
      type="button"
      className={`topbar-hamburger${isOpen ? " is-open" : ""}`}
      onClick={onClick}
      aria-label={isOpen ? "Close menu" : "Open menu"}
      aria-expanded={isOpen}
      aria-controls="topbar-mobile-menu"
    >
      <span className="topbar-hamburger-lines" aria-hidden="true">
        <span />
        <span />
        <span />
      </span>
    </button>
  );
}

export default function Topbar({ repoUrl, docs = false }: { repoUrl: string; docs?: boolean }) {
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const menuContainerRef = useRef<HTMLElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const closeMobileMenu = () => setIsMobileMenuOpen(false);
  const dismissMobileMenu = () => {
    // Restore focus before making the menu inert, including before search.showModal().
    toggleRef.current?.focus({ preventScroll: true });
    closeMobileMenu();
  };
  const onMenuKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.key === "Escape") dismissMobileMenu();
  });

  const links: TopbarLink[] = [
    { label: "Docs", href: "/docs/quickstart/", current: docs },
    { label: "Playground", href: "/#playground" },
    { label: "For AI", href: "/docs/ai/" },
  ];
  const mobileLinks: TopbarLink[] = [...links, { label: "GitHub", href: repoUrl }];

  useEffect(() => {
    const compactNavigation = window.matchMedia(COMPACT_NAVIGATION_QUERY);
    const onChange = () => {
      if (!compactNavigation.matches) {
        setIsMobileMenuOpen(false);
      }
    };

    compactNavigation.addEventListener("change", onChange);
    return () => compactNavigation.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    if (!isMobileMenuOpen) {
      return;
    }

    const closeIfOutside = (event: PointerEvent | FocusEvent) => {
      if (menuContainerRef.current?.contains(event.target as Node)) {
        return;
      }

      setIsMobileMenuOpen(false);
    };

    window.addEventListener("keydown", onMenuKeyDown);
    window.addEventListener("pointerdown", closeIfOutside, true);
    window.addEventListener("focusin", closeIfOutside);
    return () => {
      window.removeEventListener("keydown", onMenuKeyDown);
      window.removeEventListener("pointerdown", closeIfOutside, true);
      window.removeEventListener("focusin", closeIfOutside);
    };
  }, [isMobileMenuOpen]);

  // On the homepage the logo scrolls back to the top instead of reloading it.
  const handleLogoClick = (event: MouseEvent<HTMLAnchorElement>) => {
    closeMobileMenu();
    if (
      window.location.pathname !== "/" ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }

    event.preventDefault();
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.scrollTo({ top: 0, behavior: reducedMotion ? "auto" : "smooth" });
  };

  return (
    <>
      <nav
        ref={menuContainerRef}
        className="topbar-shell"
        aria-label="Bitsocial React Hooks site navigation"
      >
        <div className={`topbar-frosted${isMobileMenuOpen ? " is-expanded" : ""}`}>
          <div className="topbar-inner">
            <div className="topbar-content">
              <a
                href="/"
                className="topbar-brand"
                aria-label="Bitsocial React Hooks home"
                onClick={handleLogoClick}
              >
                <img src="/logo.png" width={32} height={32} alt="" />
                <span>Bitsocial React Hooks</span>
              </a>

              <div className="topbar-desktop-nav">
                <div className="topbar-links">
                  {links.map((link) => (
                    <TopbarNavLink key={link.href} link={link} />
                  ))}
                </div>
                <div className="topbar-divider" />
                <div className="topbar-controls">
                  <button
                    type="button"
                    className="topbar-button"
                    aria-keyshortcuts="Meta+K Control+K"
                    title="Search documentation (⌘K)"
                    data-search-open
                  >
                    <SearchIcon />
                    <span>Search</span>
                  </button>
                  <a
                    className="topbar-button topbar-icon-button"
                    href={repoUrl}
                    aria-label="View source on GitHub"
                  >
                    <GithubIcon />
                  </a>
                  <ThemeToggle />
                </div>
              </div>

              <div className="topbar-compact-controls">
                <HamburgerButton
                  ref={toggleRef}
                  isOpen={isMobileMenuOpen}
                  onClick={() => setIsMobileMenuOpen((open) => !open)}
                />
              </div>
            </div>
          </div>

          <div
            id="topbar-mobile-menu"
            className={`mobile-menu${isMobileMenuOpen ? " is-open" : ""}`}
            inert={!isMobileMenuOpen}
          >
            <div className="mobile-menu-inner">
              <div className="mobile-menu-panel">
                <div className="mobile-menu-nav">
                  {mobileLinks.map((link) => (
                    <TopbarNavLink
                      key={link.href}
                      link={link}
                      onClick={closeMobileMenu}
                      className="mobile-menu-link"
                    />
                  ))}
                </div>
                <div className="mobile-menu-controls">
                  <button type="button" className="topbar-pill" data-search-open>
                    <SearchIcon />
                    <span>Search</span>
                  </button>
                  <ThemeToggle mobile />
                </div>
              </div>
            </div>
          </div>
        </div>
      </nav>
      <Search beforeOpen={isMobileMenuOpen ? dismissMobileMenu : undefined} />
    </>
  );
}
