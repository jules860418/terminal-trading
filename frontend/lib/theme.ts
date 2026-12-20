/** Thèmes d'interface : les couleurs vivent dans globals.css (variables CSS), les graphiques les relisent ici. */
export const THEMES = [
  { id: "graphite", label: "Graphite (sombre épuré)" },
  { id: "clair", label: "Clair" },
  { id: "minuit", label: "Minuit (bleu nuit)" },
  { id: "terminal", label: "Terminal ambre (ancien)" },
] as const;
export const THEME_KEY = "tt.theme";
export const DEFAULT_THEME = "graphite";

// Valeurs de secours (rendu serveur, avant que le CSS soit disponible) : thème Graphite.
const FALLBACK: Record<string, string> = {
  "--bg": "#0b0d10", "--panel": "#111418", "--panel-2": "#181c22", "--line": "#1e232a", "--line-2": "#2a3038",
  "--text": "#e7e9ec", "--text-2": "#9aa3ae", "--text-3": "#666f7a", "--accent": "#7c8cff", "--accent-2": "#4fb3ff",
  "--up": "#2fbf71", "--down": "#ef5a5a", "--c-violet": "#b48cff", "--c-teal": "#3cc8c8", "--c-pink": "#ec74b5",
  "--c-yellow": "#f2c94c", "--c-contrast": "#e7e9ec", "--c-bb": "#6b7a90", "--c-fib": "#a88a4a", "--chart-grid": "#161a20",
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
