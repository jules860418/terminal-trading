const nf = (min: number, max: number) =>
  new Intl.NumberFormat("fr-FR", { minimumFractionDigits: min, maximumFractionDigits: max });

export function fmtPrice(v: number | null | undefined): string {
  if (v == null || !isFinite(v)) return "—";
  const a = Math.abs(v);
  if (a >= 1000) return nf(2, 2).format(v);
  if (a >= 10) return nf(2, 2).format(v);
  if (a >= 1) return nf(3, 4).format(v);
  return nf(4, 6).format(v);
}

export function fmtChange(v: number | null | undefined, unit: "pct" | "bp" = "pct"): string {
  if (v == null || !isFinite(v)) return "—";
  const sign = v > 0 ? "+" : v < 0 ? "−" : "";
  const a = Math.abs(v);
  return unit === "bp" ? `${sign}${nf(1, 1).format(a)} pb` : `${sign}${nf(2, 2).format(a)} %`;
}

export function fmtSigned(v: number | null | undefined): string {
  if (v == null || !isFinite(v)) return "—";
  const sign = v > 0 ? "+" : v < 0 ? "−" : "";
  return sign + fmtPrice(Math.abs(v));
}

export function tone(v: number | null | undefined): "up" | "down" | "flat" {
  if (v == null || !isFinite(v) || v === 0) return "flat";
  return v > 0 ? "up" : "down";
}

export function fmtTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  return sameDay
    ? d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit" }) +
        " " + d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
}

export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" });
}

export function ageMinutes(iso: string | null | undefined): number | null {
  if (!iso) return null;
  return Math.round((Date.now() - new Date(iso).getTime()) / 60000);
}

const PARIS = "Europe/Paris";
const hm = (d: Date, tz: string) => d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: tz });
const dm = (d: Date, tz: string) => d.toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", timeZone: tz });
const TZ_LABEL: Record<string, string> = {
  "America/New_York": "New York", "America/Chicago": "Chicago", "Europe/Paris": "Paris", "Europe/Berlin": "Francfort",
  "Europe/London": "Londres", "Asia/Tokyo": "Tokyo", "UTC": "UTC",
};

/** Horodatage d'une cotation : « Clôt. 27/11 » si la place est fermée, sinon l'heure de Paris. Le titre donne le détail. */
export function quoteStamp(q: { as_of: string | null; session_date?: string | null; market_closed?: boolean | null; exchange_tz?: string | null }): { text: string; title: string } {
  if (!q.as_of) return { text: "—", title: "Horodatage indisponible" };
  const d = new Date(q.as_of);
  const sameDay = dm(d, PARIS) === dm(new Date(), PARIS);
  const local = q.exchange_tz && q.exchange_tz !== PARIS
    ? ` (${hm(d, q.exchange_tz)} heure de ${TZ_LABEL[q.exchange_tz] || q.exchange_tz})` : "";
  const title = `Dernière cotation reçue : ${dm(d, PARIS)} à ${hm(d, PARIS)} heure de Paris${local}.`;
  if (q.market_closed) {
    const sd = q.session_date ? q.session_date.split("-").reverse().slice(0, 2).join("/") : dm(d, PARIS);
    return { text: `Clôt. ${sd}`, title: `Marché fermé : prix de clôture de la séance du ${sd}. ${title}` };
  }
  return { text: (sameDay ? "" : dm(d, PARIS) + " ") + hm(d, PARIS) + " Paris", title };
}
