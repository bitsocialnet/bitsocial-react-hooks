import { Moon, Sun } from "lucide-react";
import { useSyncExternalStore } from "react";

function subscribe(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  return () => observer.disconnect();
}

const getTheme = () => (document.documentElement.dataset.theme === "light" ? "light" : "dark");
const getServerTheme = () => "dark";

// Both icons render and CSS shows the one for the current theme, as on bitsocial.net: a moon in dark
// mode, a sun in light mode. Keying the swap off data-theme also keeps the prerendered icon correct
// before hydration.
function ThemeIcons() {
  return (
    <span className="theme-icons" aria-hidden="true">
      <Sun className="theme-icon-sun" />
      <Moon className="theme-icon-moon" />
    </span>
  );
}

export default function ThemeToggle({ mobile = false }: { mobile?: boolean }) {
  const theme = useSyncExternalStore(subscribe, getTheme, getServerTheme);
  const toggleTheme = () => {
    const next = getTheme() === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem("hooks-theme", next);
    } catch {
      /* Persistence is optional. */
    }
  };
  const label = `Switch to ${theme === "dark" ? "light" : "dark"} theme`;

  if (mobile) {
    return (
      <button type="button" className="topbar-pill" aria-label={label} onClick={toggleTheme}>
        <ThemeIcons />
        <span>Theme</span>
      </button>
    );
  }

  return (
    <button
      type="button"
      className="topbar-button topbar-icon-button"
      aria-label={label}
      onClick={toggleTheme}
    >
      <ThemeIcons />
    </button>
  );
}
