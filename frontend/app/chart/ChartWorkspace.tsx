"use client";
import Explain from "@/components/Explain";
import { useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import dynamic from "next/dynamic";
import { api } from "@/lib/api";
import type { ChartResponse } from "@/lib/types";
import { fmtChange, fmtPrice, tone } from "@/lib/format";
import StatusBadge from "@/components/StatusBadge";
import type { Toggles } from "@/components/PriceChart";

const PriceChart = dynamic(() => import("@/components/PriceChart"), { ssr: false });

const RANGES = [
  { k: "1D", l: "1J (intraday)" }, { k: "1W", l: "1S" }, { k: "1M", l: "1M" }, { k: "6M", l: "6M" },
  { k: "YTD", l: "YTD" }, { k: "1Y", l: "1A" }, { k: "5Y", l: "5A" }, { k: "MAX", l: "MAX" },
];
const IV_LABEL: Record<string, string> = { "1m": "1 min", "2m": "2 min", "5m": "5 min", "15m": "15 min", "30m": "30 min", "60m": "1 h", "1d": "Jour", "1wk": "Semaine", "1mo": "Mois" };

const IND: { k: string; l: string; group: string }[] = [
  { k: "volume", l: "Volume", group: "Prix" },
  { k: "sma20", l: "SMA 20", group: "Moyennes" }, { k: "sma50", l: "SMA 50", group: "Moyennes" },
  { k: "sma100", l: "SMA 100", group: "Moyennes" }, { k: "sma200", l: "SMA 200", group: "Moyennes" },
  { k: "ema20", l: "EMA 20", group: "Moyennes" }, { k: "ema50", l: "EMA 50", group: "Moyennes" },
  { k: "bollinger", l: "Bollinger 20/2", group: "Volatilité" }, { k: "atr", l: "ATR 14", group: "Volatilité" },
  { k: "vwap", l: "VWAP", group: "Prix" },
  { k: "rsi", l: "RSI 14", group: "Oscillateurs" }, { k: "macd", l: "MACD", group: "Oscillateurs" },
  { k: "fibonacci", l: "Fibonacci", group: "Détection" }, { k: "levels", l: "Supports / résistances", group: "Détection" },
  { k: "trend", l: "Tendance", group: "Détection" }, { k: "unusual", l: "Volumes inhabituels", group: "Détection" },
  { k: "crosses", l: "Croisements 50/200", group: "Détection" },
];
const DEFAULT_TOGGLES: Toggles = { volume: true, sma50: true, sma200: true, rsi: true, levels: true, unusual: true };

function loadToggles(): Toggles {
  try { return { ...DEFAULT_TOGGLES, ...JSON.parse(localStorage.getItem("tt.toggles") || "{}") }; } catch { return DEFAULT_TOGGLES; }
}

export default function ChartWorkspace() {
  const params = useSearchParams();
  const router = useRouter();
  const symbol = (params.get("symbol") || "^GSPC").toUpperCase();
  const [range, setRange] = useState("1Y");
  const [interval, setInterval_] = useState<string | null>(null);
  const [data, setData] = useState<ChartResponse | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [toggles, setToggles] = useState<Toggles>(DEFAULT_TOGGLES);
  const [chartType, setChartType] = useState<"candles" | "line">("candles");
  const [cmpInput, setCmpInput] = useState("");
  const [cmpSyms, setCmpSyms] = useState<string[]>([]);
  const [cmpData, setCmpData] = useState<ChartResponse[]>([]);
  const [cmpErr, setCmpErr] = useState<string | null>(null);
  const [added, setAdded] = useState<string | null>(null);

  useEffect(() => { setToggles(loadToggles()); }, []);
  useEffect(() => { try { localStorage.setItem("tt.toggles", JSON.stringify(toggles)); } catch {} }, [toggles]);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      try {
        const q = `/api/chart/${encodeURIComponent(symbol)}?range=${range}${interval ? `&interval=${interval}` : ""}`;
        const d = await api<ChartResponse>(q);
        if (!cancelled) { setData(d); setErr(null); }
      } catch (e) {
        if (!cancelled) setErr(e instanceof Error ? e.message : String(e));
      } finally { if (!cancelled) setLoading(false); }
    };
    load();
    const intraday = data?.intraday ?? (range === "1D" || range === "1W");
    const timer = setInterval(load, intraday ? 60_000 : 300_000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [symbol, range, interval]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!data || cmpSyms.length === 0) { setCmpData([]); return; }
    let cancelled = false;
    Promise.allSettled(cmpSyms.map((s) => api<ChartResponse>(`/api/chart/${encodeURIComponent(s)}?range=${data.range}&interval=${data.interval}&lite=true`)))
      .then((rs) => {
        if (cancelled) return;
        setCmpData(rs.filter((r): r is PromiseFulfilledResult<ChartResponse> => r.status === "fulfilled").map((r) => r.value));
        const failed = rs.map((r, i) => (r.status === "rejected" ? cmpSyms[i] : null)).filter(Boolean);
        setCmpErr(failed.length ? `Comparaison impossible pour : ${failed.join(", ")}` : null);
      });
    return () => { cancelled = true; };
  }, [data, cmpSyms]);

  const stats = useMemo(() => {
    if (!data || data.bars.length < 2) return null;
    const first = data.bars[0], last = data.bars[data.bars.length - 1];
    const hi = Math.max(...data.bars.map((b) => b.high)), lo = Math.min(...data.bars.map((b) => b.low));
    return { last: last.close, chg: (last.close / first.open - 1) * 100, hi, lo };
  }, [data]);

  const groups = Array.from(new Set(IND.map((i) => i.group)));
  const lastRsi = data?.rsi?.at(-1)?.value;
  const lastAtr = data?.atr?.at(-1)?.value;

  return (
    <div style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) 300px", gap: 12, height: "calc(100vh - 72px)" }}>
      <div style={{ display: "flex", flexDirection: "column", minHeight: 0 }}>
        <div className="page-head" style={{ marginBottom: 8 }}>
          <h1 className="ticker" style={{ fontFamily: "var(--mono)", color: "var(--accent)" }}>{symbol}</h1>
          <span className="sub">{data?.name} {data?.exchange ? `· ${data.exchange}` : ""} {data?.currency ? `· ${data.currency}` : ""}</span>
          {stats && <span style={{ fontFamily: "var(--mono)", fontSize: 14 }}>{fmtPrice(stats.last)} <span className={tone(stats.chg)}>{fmtChange(stats.chg)}</span> <span className="dim" style={{ fontSize: 11 }}>sur la période</span></span>}
          <span className="right">
            {loading && <span className="spinner" />}
            {data && <StatusBadge status={data.status} note={`${data.source}. ${data.status_note}`} />}
            {data?.last_time && <span>dernière cotation {new Date(data.last_time * 1000).toLocaleString("fr-FR")}</span>}
          </span>
        </div>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 8, alignItems: "center" }}>
          <div className="seg">
            {RANGES.map((r) => <button key={r.k} className={range === r.k ? "on" : ""} onClick={() => { setRange(r.k); setInterval_(null); }}>{r.l}</button>)}
          </div>
          {data && (
            <div className="seg">
              {data.intervals.map((iv) => <button key={iv} className={data.interval === iv ? "on" : ""} onClick={() => setInterval_(iv)}>{IV_LABEL[iv] || iv}</button>)}
            </div>
          )}
          <div className="seg">
            <button className={chartType === "candles" ? "on" : ""} onClick={() => setChartType("candles")}>Bougies</button>
            <button className={chartType === "line" ? "on" : ""} onClick={() => setChartType("line")}>Ligne</button>
          </div>
          <input className="field" style={{ width: 170, fontFamily: "var(--mono)", fontSize: 12 }} placeholder="Comparer avec… (Entrée)" value={cmpInput}
                 onChange={(e) => setCmpInput(e.target.value)}
                 onKeyDown={(e) => { if (e.key === "Enter" && cmpInput.trim()) { const s = cmpInput.trim().toUpperCase(); if (s !== symbol && !cmpSyms.includes(s)) setCmpSyms([...cmpSyms, s].slice(0, 5)); setCmpInput(""); } }} />
          {cmpSyms.map((s) => <button key={s} className="btn" onClick={() => setCmpSyms(cmpSyms.filter((x) => x !== s))} title="Retirer">{s} ×</button>)}
        </div>
        {cmpSyms.length > 0 && <div className="dim" style={{ fontSize: 11, marginBottom: 6 }}>Mode comparaison : échelle en % depuis le début de la zone visible ; indicateurs masqués. {cmpErr && <span className="down">{cmpErr}</span>}</div>}

        {err && <div className="notice err" style={{ marginBottom: 8 }}>{err}</div>}
        <div className="panel" style={{ flex: 1, minHeight: 0 }}>
          {data ? <PriceChart data={data} compare={cmpData} toggles={toggles} chartType={chartType} /> : !err && <div className="empty"><span className="spinner" /> Chargement…</div>}
        </div>
      </div>

      <aside style={{ overflowY: "auto", display: "flex", flexDirection: "column", gap: 12 }}>
        <section className="panel">
          <div className="panel-head">Indicateurs</div>
          <div className="panel-body" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {groups.map((g) => (
              <div key={g}>
                <div className="dim" style={{ fontSize: 10.5, textTransform: "uppercase", letterSpacing: ".08em", marginBottom: 4 }}>{g}</div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
                  {IND.filter((i) => i.group === g).map((i) => (
                    <button key={i.k} className={"btn" + (toggles[i.k] ? " on" : "")} style={{ padding: "2px 7px", fontSize: 11 }}
                            onClick={() => setToggles({ ...toggles, [i.k]: !toggles[i.k] })}>{i.l}</button>
                  ))}
                </div>
              </div>
            ))}
          </div>
          <Explain id="chart-ind" title="Comment lire le graphique">
            <p><b>Bougies</b> : corps vert = clôture au-dessus de l&apos;ouverture, rouge = en dessous ; les mèches montrent le plus haut et le plus bas.</p>
            <ul>
              <li><b>Moyennes mobiles (SMA/EMA)</b> : prix moyen sur N séances. Cours au-dessus de la moyenne 200 = tendance de fond haussière.</li>
              <li><b>RSI</b> : au-dessus de 70 le titre a beaucoup monté (« surachat »), sous 30 il a beaucoup baissé (« survente »).</li>
              <li><b>MACD</b> : quand la ligne MACD croise sa ligne de signal vers le haut, l&apos;élan devient haussier.</li>
              <li><b>Bollinger</b> : enveloppe à ±2 écarts-types ; des bandes qui se resserrent annoncent souvent un mouvement fort.</li>
              <li><b>Supports / résistances</b> : niveaux où le cours a rebondi plusieurs fois.</li>
            </ul>
            <p className="dim">Ces signaux décrivent le passé ; aucun ne prédit le futur à coup sûr.</p>
          </Explain>
        </section>

        {data && stats && (
          <section className="panel">
            <div className="panel-head">Lecture technique</div>
            <table className="data compact">
              <tbody>
                <tr><td className="muted">Plus haut période</td><td>{fmtPrice(stats.hi)}</td></tr>
                <tr><td className="muted">Plus bas période</td><td>{fmtPrice(stats.lo)}</td></tr>
                <tr><td className="muted">RSI 14</td><td className={lastRsi != null ? (lastRsi > 70 ? "down" : lastRsi < 30 ? "up" : "") : ""}>{lastRsi != null ? lastRsi.toFixed(1) : "—"}{lastRsi != null && (lastRsi > 70 ? " surachat" : lastRsi < 30 ? " survente" : "")}</td></tr>
                <tr><td className="muted">ATR 14</td><td>{fmtPrice(lastAtr ?? null)}{lastAtr && stats.last ? <span className="dim"> ({(lastAtr / stats.last * 100).toFixed(2)} %)</span> : null}</td></tr>
                {data.trend && <>
                  <tr><td className="muted">Tendance ({data.trend.lookback} barres)</td><td className={data.trend.label === "haussière" ? "up" : data.trend.label === "baissière" ? "down" : ""}>{data.trend.label}</td></tr>
                  <tr><td className="muted">Pente {data.trend.slope_annualized_pct != null ? "annualisée" : "sur la fenêtre"}</td><td>{fmtChange(data.trend.slope_annualized_pct ?? data.trend.change_over_lookback_pct)}</td></tr>
                  <tr><td className="muted">R² régression</td><td>{data.trend.r2.toFixed(2)}</td></tr>
                </>}
              </tbody>
            </table>
          </section>
        )}

        {data?.levels && data.levels.length > 0 && (
          <section className="panel">
            <div className="panel-head">Supports et résistances</div>
            <table className="data compact">
              <thead><tr><th>Type</th><th>Niveau</th><th>Contacts</th><th>Écart</th></tr></thead>
              <tbody>
                {[...data.levels].reverse().map((l) => (
                  <tr key={l.price}>
                    <td className={l.kind === "support" ? "up" : "down"} style={{ fontFamily: "var(--sans)" }}>{l.kind}</td>
                    <td>{fmtPrice(l.price)}</td><td>{l.touches}</td>
                    <td className="dim">{stats ? fmtChange((l.price / stats.last - 1) * 100) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}

        {data?.unusual_volume && data.unusual_volume.length > 0 && (
          <section className="panel">
            <div className="panel-head">Volumes inhabituels</div>
            <table className="data compact"><tbody>
              {data.unusual_volume.slice(-6).reverse().map((u) => (
                <tr key={u.time}><td className="muted">{new Date(u.time * 1000).toLocaleString("fr-FR", data.intraday ? { timeZone: "UTC", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" } : { timeZone: "UTC", day: "2-digit", month: "2-digit", year: "numeric" })}</td><td>× {u.ratio.toFixed(1)}</td></tr>
              ))}
            </tbody></table>
          </section>
        )}

        {data?.notes && (
          <section className="panel">
            <div className="panel-head">Méthodes</div>
            <div className="panel-body dim" style={{ fontSize: 11, display: "flex", flexDirection: "column", gap: 6 }}>
              {Object.values(data.notes).map((n) => <div key={n}>{n}</div>)}
              <div>Analyse technique descriptive : ce ne sont pas des signaux d&apos;achat ou de vente.</div>
            </div>
          </section>
        )}
        <button className="btn" onClick={async () => {
          try {
            const lists = await api<{ id: number; name: string }[]>("/api/watchlists");
            if (!lists.length) { router.push("/watchlists"); return; }
            await api(`/api/watchlists/${lists[0].id}/items`, { method: "POST", body: JSON.stringify({ symbol }) });
            setAdded(`${symbol} ajouté à « ${lists[0].name} »`);
          } catch (e) { setAdded(e instanceof Error ? e.message : String(e)); }
        }}>Ajouter à ma watchlist</button>
        {added && <div className="dim" style={{ fontSize: 11 }}>{added}</div>}
      </aside>
    </div>
  );
}
