import { useState } from "react";
import "./theme.css";

type Theme = "light" | "dark";
function initialTheme(): Theme {
  try { const saved = localStorage.getItem("magetask-theme"); if (saved === "light" || saved === "dark") return saved; } catch { /* Storage may be disabled. */ }
  return window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
}
const startingTheme = initialTheme();
document.documentElement.dataset.theme = startingTheme;

export function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>(startingTheme);
  function change(next: Theme) {
    setTheme(next);
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem("magetask-theme", next); } catch { /* Keep the choice for this session. */ }
  }
  return <fieldset className="theme-switch"><legend className="sr-only">Tema tampilan</legend>{(["light", "dark"] as const).map(value => <button key={value} type="button" aria-pressed={theme === value} onClick={()=>change(value)}>{value === "light" ? "☀ Light" : "☾ Dark"}</button>)}</fieldset>;
}
