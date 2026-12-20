"use client";
import { useRouter } from "next/navigation";
import type { Quote } from "@/lib/types";
import { fmtChange, fmtDate, fmtPrice, quoteStamp, tone } from "@/lib/format";
import StatusBadge from "./StatusBadge";
import Sparkline from "./Sparkline";

const PERIODS = ["1W", "1M", "YTD", "1Y"] as const;
const PLABEL: Record<string, string> = { "1W": "1S", "1M": "1M", YTD: "YTD", "1Y": "1A" };

export default function QuoteTable({ items, onRemove, linkable = true }: { items: Quote[]; onRemove?: (s: string) => void; linkable?: boolean }) {
  const router = useRouter();
  return (
    <table className="data">
      <thead>
        <tr>
          <th>Instrument</th>
          <th>Dernier</th>
          <th>Var. 1J</th>
          {PERIODS.map((p) => <th key={p}>{PLABEL[p]}</th>)}
          <th>3 mois</th>
          <th>Horodatage</th>
          {onRemove && <th />}
        </tr>
      </thead>
      <tbody>
        {items.map((q) => {
          const unit = q.perf_unit;
          const d1 = unit === "bp" ? q.perf["1D"] : q.change_pct;
          const clickable = linkable && unit !== "bp" && !q.error;
          return (
            <tr key={q.symbol} className={clickable ? "clickable" : ""}
                onClick={() => clickable && router.push(`/chart?symbol=${encodeURIComponent(q.symbol)}`)}>
              <td>
                <span className="name">{q.name}</span>
                <span className="sym">{q.symbol}</span>
              </td>
              {q.error ? (
                <td colSpan={PERIODS.length + 4} className="down" style={{ fontFamily: "var(--sans)", textAlign: "left" }} title={q.error}>
                  Donnée indisponible : {q.error.slice(0, 90)}
                </td>
              ) : (
                <>
                  <td>{fmtPrice(q.price)}{unit === "bp" ? " %" : ""}</td>
                  <td className={tone(d1)}>{fmtChange(d1, unit)}</td>
                  {PERIODS.map((p) => <td key={p} className={tone(q.perf[p])}>{fmtChange(q.perf[p], unit)}</td>)}
                  <td><Sparkline data={q.spark} width={72} /></td>
                  <td className="ts">
                    {q.status === "eod"
                      ? <span className="dim" style={{ marginRight: 6 }}>{fmtDate(q.as_of)}</span>
                      : (() => { const st = quoteStamp(q); return <span className="dim" style={{ marginRight: 6 }} title={st.title}>{st.text}</span>; })()}
                    <StatusBadge status={q.status} note={`${q.source}. ${q.status_note || ""}`} />
                  </td>
                </>
              )}
              {onRemove && (
                <td><button className="btn" onClick={(e) => { e.stopPropagation(); onRemove(q.symbol); }} title="Retirer">×</button></td>
              )}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
