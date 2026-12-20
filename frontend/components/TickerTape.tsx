"use client";
import { usePolling } from "@/lib/usePolling";
import { fmtChange, fmtPrice, tone } from "@/lib/format";
import type { OverviewResponse } from "@/lib/types";

/** Bandeau défilant des principaux cours (thème Bloomberg). Données Yahoo/FRED différées, actualisées toutes les 60 s. */
export default function TickerTape() {
  const { data } = usePolling<OverviewResponse>("/api/market/overview", 60_000);
  const items = (data?.groups || []).flatMap((g) => g.items).filter((q) => q.price != null);
  const row = items.map((q) => (
    <span className="tape-item" key={q.symbol}>
      <b>{q.name}</b>
      <span className="p">{fmtPrice(q.price)}{q.perf_unit === "bp" ? " %" : ""}</span>
      <span className={tone(q.perf_unit === "bp" ? q.change : q.change_pct)}>
        {q.perf_unit === "bp" ? fmtChange(q.change, "bp") : fmtChange(q.change_pct)}
      </span>
    </span>
  ));
  return (
    <div className="tape" title="Cours différés (Yahoo Finance, FRED). Survole pour arrêter le défilement.">
      {items.length > 0 ? <div className="tape-track">{row}</div> : <span className="dim" style={{ paddingLeft: 10 }}>Chargement des cours…</span>}
    </div>
  );
}
