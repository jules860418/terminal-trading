"use client";
import { usePolling } from "@/lib/usePolling";

type Status = { providers: Record<string, { configured: boolean; note?: string }> };
const LABEL: Record<string, string> = {
  yahoo: "Yahoo Finance", fred: "FRED", twelvedata: "Twelve Data", fmp: "Financial Modeling Prep", sec: "SEC EDGAR (User-Agent)", anthropic: "API Claude",
};

export default function StatusPage() {
  const s = usePolling<Status>("/api/status", 0);
  return (
    <div>
      <div className="page-head"><h1>Sources de données</h1><span className="sub">Les clés restent dans backend/.env, jamais dans le navigateur</span></div>
      {s.error && <div className="notice err">{s.error}</div>}
      {s.data && (
        <section className="panel">
          <table className="data">
            <thead><tr><th>Fournisseur</th><th>Configuré</th><th>Remarque</th></tr></thead>
            <tbody>
              {Object.entries(s.data.providers).map(([k, v]) => (
                <tr key={k}>
                  <td><span className="name">{LABEL[k] || k}</span></td>
                  <td className={v.configured ? "up" : "dim"}>{v.configured ? "oui" : "non"}</td>
                  <td className="muted" style={{ fontFamily: "var(--sans)" }}>{v.note || ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}
