"use client";
import { useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { api } from "@/lib/api";
import { num, pct } from "@/lib/pct";
import EChart, { ECH, baseAxis } from "@/components/EChart";
import { alpha } from "@/lib/theme";
import StatusBadge from "@/components/StatusBadge";
import type { DataStatus } from "@/lib/types";

type Row = Record<string, number | null> & { year: number };
interface Snap { ticker: string; name: string; price: number; currency: string | null; market_cap: number | null; enterprise_value: number | null;
  pe: number | null; ev_ebitda: number | null; ps: number | null; pb: number | null; dividend_yield: number | null; peg: number | null; fcf_yield: number | null; }
interface Fund extends Snap {
  price_time: string | null; price_status: DataStatus; shares: number | null; shares_note: string; fiscal_year: number; fiscal_end: string | null;
  net_debt: number; eps_cagr_3y: number | null; source: string; statements: Row[]; tags: Record<string, string>;
  yahoo: { forwardPE?: number; trailingPE?: number; pegRatio?: number; trailingPegRatio?: number; forwardEps?: number; sector?: string; industry?: string };
  historical_multiples: { year: number; price: number; pe: number | null; ps: number | null; pb: number | null; ev_ebitda: number | null }[];
  historical_median: Record<string, number | null>; implied_from_history: Record<string, number>;
  peers: Snap[]; peer_errors: { ticker: string; error: string }[]; peer_median: Record<string, number | null>; implied_from_peers: Record<string, number>;
  dcf_defaults: { fcf0: number | null; fcf_year: number | null; growth: number; growth_note: string; years: number; wacc: number; terminal_growth: number };
  revenue_cagr_5y: number | null;
}
interface Dcf { flows: { year: number; fcf: number; pv: number }[]; pv_flows: number; terminal_value: number; pv_terminal: number; enterprise_value: number;
  equity_value: number; per_share: number | null; terminal_share: number | null; sensitivity: { terminal_growths: number[]; rows: { wacc: number; values: (number | null)[] }[] } }

const big = (v: number | null | undefined) => {
  if (v == null || !isFinite(v)) return "—";
  const a = Math.abs(v);
  const f = (x: number, u: string) => `${v < 0 ? "−" : ""}${new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 1, minimumFractionDigits: 1 }).format(x)} ${u}`;
  if (a >= 1e12) return f(a / 1e12, "T");
  if (a >= 1e9) return f(a / 1e9, "Md");
  if (a >= 1e6) return f(a / 1e6, "M");
  return num(v);
};
const ratio = (v: number | null | undefined) => (v == null ? "—" : `${num(v, 1)}x`);
const pp = (v: number | null | undefined) => pct(v).replace("+", "");

const TABLE: { k: string; l: string; f: (v: number | null) => string }[] = [
  { k: "revenue", l: "Chiffre d'affaires", f: big }, { k: "revenue_growth", l: "  Croissance", f: (v) => pct(v) },
  { k: "gross_profit", l: "Marge brute", f: big }, { k: "gross_margin", l: "  Taux de marge brute", f: pp },
  { k: "ebitda", l: "EBITDA (calculé)", f: big }, { k: "ebit", l: "EBIT (résultat opérationnel)", f: big },
  { k: "operating_margin", l: "  Marge opérationnelle", f: pp }, { k: "net_income", l: "Résultat net", f: big },
  { k: "net_margin", l: "  Marge nette", f: pp }, { k: "eps", l: "BPA dilué", f: (v) => num(v) }, { k: "eps_growth", l: "  Croissance du BPA", f: (v) => pct(v) },
  { k: "cfo", l: "Flux de trésorerie opérationnel", f: big }, { k: "capex", l: "Investissements (capex)", f: big }, { k: "fcf", l: "Free cash flow", f: big },
  { k: "roe", l: "ROE", f: pp }, { k: "roic", l: "ROIC", f: pp },
  { k: "debt", l: "Dettes financières", f: big }, { k: "cash", l: "Trésorerie", f: big }, { k: "equity", l: "Capitaux propres", f: big },
  { k: "debt_to_equity", l: "Dette / capitaux propres", f: (v) => num(v) }, { k: "current_ratio", l: "Ratio de liquidité générale", f: (v) => num(v) },
  { k: "dps", l: "Dividende par action", f: (v) => num(v) },
];

function Kpi({ l, v, sub }: { l: string; v: string; sub?: string }) {
  return (
    <div style={{ background: "var(--panel)", border: "1px solid var(--line)", borderRadius: 6, padding: "8px 10px" }}>
      <div className="dim" style={{ fontSize: 10.5, textTransform: "uppercase", letterSpacing: ".06em" }}>{l}</div>
      <div style={{ fontFamily: "var(--mono)", fontSize: 15, marginTop: 2 }}>{v}</div>
      {sub && <div className="dim" style={{ fontSize: 10.5, marginTop: 2 }}>{sub}</div>}
    </div>
  );
}

export default function Fundamentals() {
  const params = useSearchParams();
  const router = useRouter();
  const ticker = (params.get("symbol") || "AAPL").toUpperCase();
  const [input, setInput] = useState(ticker);
  const [peersInput, setPeersInput] = useState(params.get("peers") || "");
  const [data, setData] = useState<Fund | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [dcfIn, setDcfIn] = useState({ fcf0: "", growth: "", years: "5", wacc: "9", tg: "2.5" });
  const [dcf, setDcf] = useState<Dcf | null>(null);
  const [dcfErr, setDcfErr] = useState<string | null>(null);

  useEffect(() => {
    setInput(ticker);
    setLoading(true); setErr(null); setData(null); setDcf(null);
    api<Fund>(`/api/fundamentals/${encodeURIComponent(ticker)}?peers=${encodeURIComponent(params.get("peers") || "")}`)
      .then((d) => {
        setData(d);
        setDcfIn({ fcf0: d.dcf_defaults.fcf0 != null ? String(Math.round(d.dcf_defaults.fcf0 / 1e6)) : "", growth: (d.dcf_defaults.growth * 100).toFixed(1), years: String(d.dcf_defaults.years), wacc: (d.dcf_defaults.wacc * 100).toFixed(1), tg: (d.dcf_defaults.terminal_growth * 100).toFixed(1) });
      })
      .catch((e) => setErr(e instanceof Error ? e.message : String(e)))
      .finally(() => setLoading(false));
  }, [ticker, params]);

  const runDcf = async () => {
    if (!data || !data.shares) return;
    try {
      setDcfErr(null);
      setDcf(await api<Dcf>("/api/fundamentals/dcf", { method: "POST", body: JSON.stringify({
        fcf0: parseFloat(dcfIn.fcf0) * 1e6, growth: parseFloat(dcfIn.growth) / 100, years: parseInt(dcfIn.years), wacc: parseFloat(dcfIn.wacc) / 100,
        terminal_growth: parseFloat(dcfIn.tg) / 100, net_debt: data.net_debt, shares: data.shares }) }));
    } catch (e) { setDcfErr(e instanceof Error ? e.message : String(e)); }
  };
  useEffect(() => { if (data && dcfIn.fcf0) runDcf(); }, [data]); // eslint-disable-line react-hooks/exhaustive-deps

  const rows = data?.statements || [];
  const last = rows[rows.length - 1];

  const finOption = useMemo(() => rows.length ? {
    tooltip: { trigger: "axis" }, legend: { textStyle: { color: ECH.text }, top: 0 },
    grid: { left: 60, right: 50, top: 30, bottom: 24 },
    xAxis: { type: "category", data: rows.map((r) => r.year), ...baseAxis },
    yAxis: [{ type: "value", ...baseAxis, axisLabel: { ...baseAxis.axisLabel, formatter: (v: number) => big(v) } },
            { type: "value", ...baseAxis, splitLine: { show: false }, axisLabel: { ...baseAxis.axisLabel, formatter: (v: number) => `${v} %` } }],
    series: [
      { name: "Chiffre d'affaires", type: "bar", color: alpha(ECH.blue, 0.45), data: rows.map((r) => r.revenue) },
      { name: "Résultat net", type: "bar", color: ECH.blue, data: rows.map((r) => r.net_income) },
      { name: "Free cash flow", type: "bar", color: ECH.teal, data: rows.map((r) => r.fcf) },
      { name: "Marge opérationnelle", type: "line", yAxisIndex: 1, color: ECH.accent, data: rows.map((r) => (r.operating_margin != null ? +(r.operating_margin * 100).toFixed(1) : null)) },
      { name: "Marge nette", type: "line", yAxisIndex: 1, color: ECH.violet, data: rows.map((r) => (r.net_margin != null ? +(r.net_margin * 100).toFixed(1) : null)) },
    ],
  } : null, [rows]);

  const peOption = useMemo(() => data && data.historical_multiples.length ? {
    tooltip: { trigger: "axis" }, legend: { textStyle: { color: ECH.text }, top: 0 },
    grid: { left: 40, right: 16, top: 30, bottom: 24 },
    xAxis: { type: "category", data: data.historical_multiples.map((h) => h.year), ...baseAxis },
    yAxis: { type: "value", ...baseAxis },
    series: [
      { name: "P/E fin d'exercice", type: "line", color: ECH.accent, data: data.historical_multiples.map((h) => h.pe && +h.pe.toFixed(1)),
        markLine: data.historical_median.pe ? { symbol: "none", lineStyle: { color: ECH.text, type: "dashed" }, label: { color: ECH.text, formatter: "médiane {c}", position: "insideEndTop" }, data: [{ yAxis: +data.historical_median.pe.toFixed(1) }] } : undefined },
      { name: "EV/EBITDA", type: "line", color: ECH.blue, data: data.historical_multiples.map((h) => h.ev_ebitda && +h.ev_ebitda.toFixed(1)) },
    ],
  } : null, [data]);

  const estimates = useMemo(() => {
    if (!data) return [];
    const e: { m: string; v: number | null | undefined; note: string }[] = [
      { m: "P/E médian historique × BPA", v: data.implied_from_history.pe, note: `médiane ${ratio(data.historical_median.pe)} sur ${data.historical_multiples.length} exercices` },
      { m: "EV/EBITDA médian historique", v: data.implied_from_history.ev_ebitda, note: `médiane ${ratio(data.historical_median.ev_ebitda)}` },
      { m: "P/E médian des comparables × BPA", v: data.implied_from_peers.pe, note: data.peers.length ? `${data.peers.length} comparables` : "ajoute des comparables" },
      { m: "EV/EBITDA médian des comparables", v: data.implied_from_peers.ev_ebitda, note: "" },
      { m: "P/S médian des comparables", v: data.implied_from_peers.ps, note: "" },
      { m: "DCF (tes hypothèses)", v: dcf?.per_share, note: dcf ? `WACC ${dcfIn.wacc} %, croissance ${dcfIn.growth} %, terminale ${dcfIn.tg} %` : "" },
    ];
    return e;
  }, [data, dcf, dcfIn]);

  return (
    <div>
      <div className="page-head">
        <h1>Fundamental analysis</h1>
        <input className="field" style={{ width: 110, fontFamily: "var(--mono)" }} value={input} onChange={(e) => setInput(e.target.value.toUpperCase())}
               onKeyDown={(e) => e.key === "Enter" && router.push(`/fundamentals?symbol=${encodeURIComponent(input)}&peers=${encodeURIComponent(peersInput)}`)} />
        <input className="field" style={{ width: 280, fontFamily: "var(--mono)" }} placeholder="Comparables, ex. MSFT,GOOGL,META" value={peersInput} onChange={(e) => setPeersInput(e.target.value.toUpperCase())}
               onKeyDown={(e) => e.key === "Enter" && router.push(`/fundamentals?symbol=${encodeURIComponent(input)}&peers=${encodeURIComponent(peersInput)}`)} />
        <button className="btn on" onClick={() => router.push(`/fundamentals?symbol=${encodeURIComponent(input)}&peers=${encodeURIComponent(peersInput)}`)}>Analyser</button>
        {loading && <span className="spinner" />}
        <span className="right">Actions US · comptes annuels SEC (10-K)</span>
      </div>
      {err && <div className="notice err">{err}</div>}
      {data && last && (
        <div className="grid" style={{ gridTemplateColumns: "minmax(0,1fr)" }}>
          <div style={{ display: "flex", alignItems: "baseline", gap: 12, flexWrap: "wrap" }}>
            <span style={{ fontSize: 16, fontWeight: 600 }}>{data.name}</span>
            <span style={{ fontFamily: "var(--mono)", color: "var(--accent)" }}>{data.ticker}</span>
            {data.yahoo.sector && <span className="muted">{data.yahoo.sector} · {data.yahoo.industry}</span>}
            <span style={{ fontFamily: "var(--mono)", fontSize: 15 }}>{num(data.price)} {data.currency}</span>
            <StatusBadge status={data.price_status} note="Cours Yahoo Finance" />
            {data.price_time && <span className="dim">cours du {new Date(data.price_time).toLocaleString("fr-FR")}</span>}
            <span className="dim">· dernier exercice clos le {data.fiscal_end ? new Date(data.fiscal_end).toLocaleDateString("fr-FR") : data.fiscal_year}</span>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(175px, 1fr))", gap: 6 }}>
            <Kpi l="Capitalisation" v={big(data.market_cap)} sub={data.shares ? `${big(data.shares)} actions` : undefined} />
            <Kpi l="Valeur d'entreprise" v={big(data.enterprise_value)} sub={`dette nette ${big(data.net_debt)}`} />
            <Kpi l={`CA ${last.year}`} v={big(last.revenue)} sub={`croissance ${pct(last.revenue_growth)}`} />
            <Kpi l="EBITDA / EBIT" v={`${big(last.ebitda)} / ${big(last.ebit)}`} />
            <Kpi l="Résultat net" v={big(last.net_income)} sub={`marge ${pp(last.net_margin)}`} />
            <Kpi l="BPA dilué" v={num(last.eps)} sub={`croissance ${pct(last.eps_growth)}`} />
            <Kpi l="Marges brute / op." v={`${pp(last.gross_margin)} / ${pp(last.operating_margin)}`} />
            <Kpi l="ROE / ROIC" v={`${pp(last.roe)} / ${pp(last.roic)}`} />
            <Kpi l="Free cash flow" v={big(last.fcf)} sub={`rendement FCF ${pp(data.fcf_yield)}`} />
            <Kpi l="Dette / CP · Liquidité" v={`${num(last.debt_to_equity)} · ${num(last.current_ratio)}`} />
            <Kpi l="P/E (dernier exercice)" v={ratio(data.pe)} />
            <Kpi l="Forward P/E" v={ratio(data.yahoo.forwardPE ?? null)} sub="consensus analystes via Yahoo, non officiel" />
            <Kpi l="PEG" v={num(data.peg)} sub={`P/E ÷ TCAC BPA 3 ans (${pct(data.eps_cagr_3y)})`} />
            <Kpi l="Price / Book" v={ratio(data.pb)} />
            <Kpi l="EV / EBITDA" v={ratio(data.ev_ebitda)} />
            <Kpi l="Rendement du dividende" v={pp(data.dividend_yield)} sub="dividende du dernier exercice / cours" />
          </div>

          <div className="grid" style={{ gridTemplateColumns: "minmax(0,1fr) minmax(0,1fr)" }}>
            <section className="panel"><div className="panel-head">Croissance et marges</div>{finOption && <EChart height={300} option={finOption} />}</section>
            <section className="panel"><div className="panel-head">Multiples historiques (cours à la date de clôture)</div>{peOption ? <EChart height={300} option={peOption} /> : <div className="empty">Historique de cours insuffisant.</div>}</section>
          </div>

          <section className="panel scroll-x">
            <div className="panel-head">États financiers annuels <span className="right dim">montants en {data.currency || "USD"} · source {data.source}</span></div>
            <table className="data compact">
              <thead><tr><th>Exercice</th>{rows.map((r) => <th key={r.year}>{r.year}</th>)}</tr></thead>
              <tbody>{TABLE.map((t) => (
                <tr key={t.k}><td className={t.l.startsWith("  ") ? "dim" : "muted"} style={{ whiteSpace: "pre" }}>{t.l}</td>
                  {rows.map((r) => <td key={r.year} className={t.k.endsWith("growth") ? ((r[t.k] ?? 0) >= 0 ? "up" : "down") : ""}>{t.f(r[t.k] as number | null)}</td>)}</tr>
              ))}</tbody>
            </table>
            <div className="foot-note">Exercices = formulaires 10-K. EBITDA calculé (EBIT + amortissements). ROIC = EBIT × (1 − taux d&apos;impôt effectif) / (dettes + capitaux propres − trésorerie). Une case « — » signifie que la société ne publie pas ce poste sous une balise XBRL standard.</div>
          </section>

          <h2 style={{ fontSize: 14, margin: "8px 0 0", letterSpacing: ".04em" }}>VALUATION</h2>
          <div className="notice">Ces valeurs sont des <b>estimations</b> dont le résultat dépend entièrement des hypothèses (multiples de référence, croissance, taux d&apos;actualisation). Elles servent à situer le cours, pas à le prédire.</div>
          <div className="grid" style={{ gridTemplateColumns: "minmax(0,1fr) minmax(0,1fr)" }}>
            <section className="panel">
              <div className="panel-head">Synthèse des méthodes</div>
              <table className="data compact">
                <thead><tr><th>Méthode</th><th>Valeur / action</th><th>Écart vs cours</th><th>Base</th></tr></thead>
                <tbody>{estimates.map((e) => (
                  <tr key={e.m}><td>{e.m}</td><td>{e.v != null ? num(e.v) : "—"}</td>
                    <td className={e.v != null ? (e.v >= data.price ? "up" : "down") : ""}>{e.v != null ? pct(e.v / data.price - 1) : "—"}</td>
                    <td className="dim" style={{ fontFamily: "var(--sans)" }}>{e.note}</td></tr>
                ))}</tbody>
              </table>
              <div className="foot-note">Écart positif : l&apos;estimation est au-dessus du cours actuel (la méthode suggère une sous-évaluation), et inversement.</div>
            </section>
            <section className="panel">
              <div className="panel-head">DCF à deux phases sur le free cash flow</div>
              <div className="panel-body" style={{ display: "grid", gridTemplateColumns: "repeat(5, 1fr)", gap: 6, fontSize: 11.5 }}>
                {([["fcf0", `FCF ${data.dcf_defaults.fcf_year ?? ""} (M)`], ["growth", "Croiss. %/an"], ["years", "Années"], ["wacc", "WACC %"], ["tg", "Croiss. term. %"]] as const).map(([k, l]) => (
                  <label key={k} className="muted">{l}<input className="field" style={{ width: "100%" }} value={dcfIn[k]} onChange={(e) => setDcfIn({ ...dcfIn, [k]: e.target.value })} onKeyDown={(e) => e.key === "Enter" && runDcf()} /></label>
                ))}
              </div>
              <div className="panel-body" style={{ paddingTop: 0 }}><button className="btn on" onClick={runDcf}>Recalculer</button> <span className="dim" style={{ fontSize: 11 }}>Croissance par défaut : {data.dcf_defaults.growth_note}. WACC 9 % et croissance terminale 2,5 % sont des valeurs de départ à ajuster.</span></div>
              {dcfErr && <div className="notice err">{dcfErr}</div>}
              {dcf && (<>
                <table className="data compact"><tbody>
                  <tr><td className="muted">Valeur actuelle des flux</td><td>{big(dcf.pv_flows)}</td><td className="muted">Valeur terminale actualisée</td><td>{big(dcf.pv_terminal)} <span className="dim">({pp(dcf.terminal_share)} de l&apos;EV)</span></td></tr>
                  <tr><td className="muted">Valeur d&apos;entreprise</td><td>{big(dcf.enterprise_value)}</td><td className="muted">Valeur des fonds propres</td><td>{big(dcf.equity_value)}</td></tr>
                  <tr><td className="muted">Valeur par action</td><td style={{ color: "var(--accent)" }}>{num(dcf.per_share)}</td><td className="muted">Cours actuel</td><td>{num(data.price)}</td></tr>
                </tbody></table>
                <div className="panel-head" style={{ borderTop: "1px solid var(--line)" }}>Sensibilité : valeur par action (WACC × croissance terminale)</div>
                <table className="data compact">
                  <thead><tr><th>WACC \ g</th>{dcf.sensitivity.terminal_growths.map((g) => <th key={g}>{num(g * 100, 1)} %</th>)}</tr></thead>
                  <tbody>{dcf.sensitivity.rows.map((r) => (
                    <tr key={r.wacc}><td className="muted">{num(r.wacc * 100, 1)} %</td>
                      {r.values.map((v, i) => <td key={i} className={v != null ? (v >= data.price ? "up" : "down") : ""}>{v != null ? num(v) : "—"}</td>)}</tr>
                  ))}</tbody>
                </table>
              </>)}
            </section>
          </div>

          {(data.peers.length > 0 || data.peer_errors.length > 0) && (
            <section className="panel scroll-x">
              <div className="panel-head">Comparables sectoriels</div>
              <table className="data compact">
                <thead><tr><th>Société</th><th>Capitalisation</th><th>P/E</th><th>EV/EBITDA</th><th>P/S</th><th>P/B</th><th>PEG</th><th>Rdt div.</th></tr></thead>
                <tbody>
                  <tr style={{ background: "var(--panel-2)" }}><td><b>{data.ticker}</b></td><td>{big(data.market_cap)}</td><td>{ratio(data.pe)}</td><td>{ratio(data.ev_ebitda)}</td><td>{ratio(data.ps)}</td><td>{ratio(data.pb)}</td><td>{num(data.peg)}</td><td>{pp(data.dividend_yield)}</td></tr>
                  {data.peers.map((p) => <tr key={p.ticker}><td>{p.ticker} <span className="dim">{p.name}</span></td><td>{big(p.market_cap)}</td><td>{ratio(p.pe)}</td><td>{ratio(p.ev_ebitda)}</td><td>{ratio(p.ps)}</td><td>{ratio(p.pb)}</td><td>{num(p.peg)}</td><td>{pp(p.dividend_yield)}</td></tr>)}
                  <tr><td className="muted">Médiane des comparables</td><td /><td>{ratio(data.peer_median.pe)}</td><td>{ratio(data.peer_median.ev_ebitda)}</td><td>{ratio(data.peer_median.ps)}</td><td>{ratio(data.peer_median.pb)}</td><td /><td /></tr>
                </tbody>
              </table>
              {data.peer_errors.map((e) => <div key={e.ticker} className="foot-note down">{e.ticker} : {e.error}</div>)}
            </section>
          )}
          <p className="dim" style={{ fontSize: 11 }}>
            Perspectives de croissance : TCAC du chiffre d&apos;affaires sur 5 ans {pct(data.revenue_cagr_5y)}, TCAC du BPA sur 3 ans {pct(data.eps_cagr_3y)}
            {data.yahoo.forwardEps ? `, BPA attendu par le consensus (Yahoo) ${num(data.yahoo.forwardEps)}` : ""}. Les chiffres historiques ne garantissent pas la croissance future.
          </p>
        </div>
      )}
    </div>
  );
}
