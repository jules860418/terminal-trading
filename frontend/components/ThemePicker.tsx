"use client";
import { useEffect, useState } from "react";
import { DEFAULT_THEME, THEMES, THEME_KEY } from "@/lib/theme";

/** Choix du thème, mémorisé dans le navigateur. Les graphiques sont redessinés en rechargeant la page. */
export default function ThemePicker() {
  const [theme, setTheme] = useState<string>(DEFAULT_THEME);
  useEffect(() => {
    try { const t = localStorage.getItem(THEME_KEY); if (t && THEMES.some((x) => x.id === t)) setTheme(t); } catch {}
  }, []);
  const change = (t: string) => {
    setTheme(t);
    document.documentElement.dataset.theme = t;
    try { localStorage.setItem(THEME_KEY, t); } catch {}
    // Les graphiques (canvas) ne lisent les couleurs qu'à leur création : on recharge pour les redessiner.
    if (document.querySelector("canvas")) window.location.reload();
  };
  return (
    <label className="theme-picker" title="Thème de l'interface">
      <span>Thème</span>
      <select value={theme} onChange={(e) => change(e.target.value)} aria-label="Thème de l'interface">
        {THEMES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
      </select>
    </label>
  );
}
