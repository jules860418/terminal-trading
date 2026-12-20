"use client";
import { useState } from "react";
import type { Quote } from "@/lib/types";
import { fmtChange } from "@/lib/format";

const PERIODS = [
  { k: "1D", l: "1J" }, { k: "1W", l: "1S" }, { k: "1M", l: "1M" }, { k: "YTD", l: "YTD" }, { k: "1Y", l: "1A" },
];
// Échelle de saturation par période (en %), pour que la couleur reste lisible
const SCALE: Record<string, number> = { "1D": 2, "1W": 4, "1M": 8, YTD: 20, "1Y": 25 };

function color(v: number | null | undefined, period: string): string {
  if (v == null || !isFinite(v)) return "var(--panel-2)";
  const x = Math.max(-1, Math.min(1, v / SCALE[period]));
  const a = 0.18 + 0.72 * Math.abs(x);
  return `color-mix(in srgb, var(${x >= 0 ? "--up" : "--down"}) ${Math.round(a * 100)}%, transparent)`;
}

export default function SectorHeatmap({ items }: { items: Quote[] }) {
  const [period, setPeriod] = useState("1D");
  const sorted = [...items].sort((a, b) => (b.perf[period] ?? -1e9) - (a.perf[period] ?? -1e9));
  return (
    <div>
      <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 8 }}>
        <div className="seg">
          {PERIODS.map((p) => (
            <button key={p.k} className={period === p.k ? "on" : ""} onClick={() => setPeriod(p.k)}>{p.l}</button>
          ))}
        </div>
      </div>
      <div className="heatmap">
        {sorted.map((q) => (
          <div key={q.symbol} className="tile" style={{ background: color(q.perf[period], period) }}
               title={q.error || `${q.name} (${q.symbol}) : ${fmtChange(q.perf[period])}`}>
            <div>
              <div className="t-name">{q.name}</div>
              <div className="t-sym">{q.symbol}</div>
            </div>
            <div className="t-val">{q.error ? "n.d." : fmtChange(q.perf[period])}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
