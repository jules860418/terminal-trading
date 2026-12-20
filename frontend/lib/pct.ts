const nf = new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const pct = (v: number | null | undefined, digits = 2) =>
  v == null || !isFinite(v) ? "—" : `${v > 0 ? "+" : v < 0 ? "−" : ""}${new Intl.NumberFormat("fr-FR", { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(Math.abs(v * 100))} %`;
export const pctPlain = (v: number | null | undefined) => (v == null || !isFinite(v) ? "—" : `${nf.format(v * 100)} %`);
export const num = (v: number | null | undefined, d = 2) => (v == null || !isFinite(v) ? "—" : new Intl.NumberFormat("fr-FR", { minimumFractionDigits: d, maximumFractionDigits: d }).format(v));
