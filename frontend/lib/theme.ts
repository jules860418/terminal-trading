/** Thèmes d'interface : les couleurs vivent dans globals.css (variables CSS), les graphiques les relisent ici. */
export const THEMES = [
  { id: "bloomberg", label: "Bloomberg (noir & orange)" },
  { id: "graphite", label: "Graphite (sombre épuré)" },
  { id: "clair", label: "Clair" },
  { id: "minuit", label: "Minuit (bleu nuit)" },
  { id: "terminal", label: "Terminal ambre (ancien)" },
] as const;
export const THEME_KEY = "tt.theme";
export const DEFAULT_THEME = "bloomberg";

// Valeurs de secours (rendu serveur, avant que le CSS soit disponible) : thème Bloomberg.
const FALLBACK: Record<string, string> = {
  "--bg": "#000000", "--panel": "#070707", "--panel-2": "#121212", "--line": "#232323", "--line-2": "#3a3a3a",
  "--text": "#f2f2f2", "--text-2": "#f5a43a", "--text-3": "#8f7a5c", "--accent": "#ff9e1b", "--accent-2": "#39a9ff",
  "--up": "#2ee66b", "--down": "#ff3b30", "--c-violet": "#c07bff", "--c-teal": "#22d3c5", "--c-pink": "#ff5fa2",
  "--c-yellow": "#ffe14d", "--c-contrast": "#ffffff", "--c-bb": "#6b6b6b", "--c-fib": "#b38b3c", "--chart-grid": "#161616",
  "--mono": "Consolas, monospace", "--sans": "Segoe UI, sans-serif",
};

export function cssVar(name: string): string {
  if (typeof document === "undefined") return FALLBACK[name] ?? "";
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || FALLBACK[name] || "";
}

/** Couleur hexadécimale + opacité, au format rgba() accepté par les graphiques (canvas). */
export function alpha(hex: string, a: number): string {
  let h = hex.replace("#", "").trim();
  if (h.length === 3) h = h.split("").map((c) => c + c).join("");
  if (!/^[0-9a-fA-F]{6}$/.test(h)) return hex;
  const n = parseInt(h, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
