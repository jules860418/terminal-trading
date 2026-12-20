"use client";
import { useEffect, useMemo, useState } from "react";
import { api } from "@/lib/api";
import type { AnalyzeResponse, Holding, Metrics, OptimizeResponse, Portfolio, Pt } from "@/lib/types";
import { num, pct } from "@/lib/pct";
import EChart, { ECH, baseAxis } from "@/components/EChart";
import { alpha } from "@/lib/theme";

const PERIODS = ["1Y", "3Y", "5Y", "10Y", "MAX"];
const PLAB: Record<string, string> = { "1Y": "1A", "3Y": "3A", "5Y": "5A", "10Y": "10A", MAX: "MAX" };
const REB = [{ k: "none", l: "Aucun" }, { k: "monthly", l: "Mensuel" }, { k: "quarterly", l: "Trimestriel" }, { k: "yearly", l: "Annuel" }];
const seriesColors = () => [ECH.accent, ECH.blue, ECH.violet, ECH.teal, ECH.white, ECH.pink];

type Tab = "analyse" | "optim" | "compare";

const tsToDate = (p: Pt) => [p.time * 1000, p.value];

function MetricsTable({ cols }: { cols: { name: string; m: Metrics | null | undefined }[] }) {
  const rows: { k: keyof Metrics; l: string; f: (v: number | null | undefined) => string; good?: "high" | "low" }[] = [
    { k: "total_return", l: "Rendement total", f: (v) => pct(v), good: "high" },
    { k: "cagr", l: "CAGR", f: (v) => pct(v), good: "high" },
    { k: "annualized_return", l: "Rendement annualisé (moy. arith.)", f: (v) => pct(v), good: "high" },
    { k: "annualized_volatility", l: "Volatilité annualisée", f: (v) => pct(v).replace("+", ""), good: "low" },
    { k: "max_drawdown", l: "Drawdown maximal", f: (v) => pct(v), good: "high" },
    { k: "sharpe", l: "Ratio de Sharpe", f: (v) => num(v), good: "high" },
    { k: "sortino", l: "Ratio de Sortino", f: (v) => num(v), good: "high" },
    { k: "beta", l: "Bêta (vs indice)", f: (v) => num(v) },
    { k: "alpha", l: "Alpha de Jensen annualisé", f: (v) => pct(v), good: "high" },
    { k: "correlation_benchmark", l: "Corrélation à l'indice", f: (v) => num(v) },
    { k: "worst_day", l: "Pire séance", f: (v) => pct(v) },
    { k: "best_day", l: "Meilleure séance", f: (v) => pct(v) },
  ];
  return (
    <table className="data compact">
      <thead><tr><th>Mesure</th>{cols.map((c) => <th key={c.name}>{c.name}</th>)}</tr></thead>
      <tbody>
        {rows.map((r) => {
          const vals = cols.map((c) => (c.m ? (c.m[r.k] as number | null | undefined) : null));
          const valid = vals.filter((v): v is number => v != null && isFinite(v));
          const best = r.good && valid.length > 1 ? (r.good === "high" ? Math.max(...valid) : Math.min(...valid)) : null;
          return (
            <tr key={r.k}>
              <td className="muted">{r.l}</td>
              {vals.map((v, i) => <td key={i} style={best != null && v === best ? { color: "var(--accent)" } : undefined}>{r.f(v)}</td>)}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function curvesOption(series: { name: string; data: Pt[] }[], yName = "Base 100") {
  return {
    tooltip: { trigger: "axis", backgroundColor: ECH.panel, borderColor: ECH.line, textStyle: { color: ECH.textMain },
      valueFormatter: (v: number) => num(v) },
    legend: { textStyle: { color: ECH.text }, top: 0 },
    grid: { left: 50, right: 16, top: 30, bottom: 40 },
    xAxis: { type: "time", ...baseAxis, splitLine: { show: false } },
    yAxis: { type: "value", name: yName, nameTextStyle: { color: ECH.text }, scale: true, ...baseAxis },
    dataZoom: [{ type: "inside" }, { type: "slider", height: 16, bottom: 6, borderColor: ECH.line, textStyle: { color: ECH.text } }],
    series: series.map((s, i) => ({ name: s.name, type: "line", showSymbol: false, lineStyle: { width: i === 0 ? 2 : 1.3 }, color: seriesColors()[i % seriesColors().length], data: s.data.map(tsToDate) })),
  };
}

export default function PortfolioPage() {
  const [list, setList] = useState<Portfolio[]>([]);
  const [activeId, setActiveId] = useState<number | null>(null);
  const [name, setName] = useState("");
  const [holdings, setHoldings] = useState<Holding[]>([]);
  const [newSym, setNewSym] = useState("");
  const [period, setPeriod] = useState("5Y");
  const [rebalance, setRebalance] = useState("monthly");
  const [benchmark, setBenchmark] = useState("SPY");
  const [rfPct, setRfPct] = useState("0");
  const [rfInfo, setRfInfo] = useState<string | null>(null);
  const [base, setBase] = useState("USD");
  const [tab, setTab] = useState<Tab>("analyse");
  const [analysis, setAnalysis] = useState<AnalyzeResponse | null>(null);
  const [opt, setOpt] = useState<OptimizeResponse | null>(null);
  const [minW, setMinW] = useState("0");
  const [maxW, setMaxW] = useState("40");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [cmpIds, setCmpIds] = useState<number[]>([]);
  const [cmp, setCmp] = useState<{ name: string; a: AnalyzeResponse }[]>([]);

  const rf = (parseFloat(rfPct.replace(",", ".")) || 0) / 100;
  const total = holdings.reduce((a, h) => a + (h.weight || 0), 0);

  const loadList = async (select?: number) => {
    const l = await api<Portfolio[]>("/api/portfolios");
    setList(l);
    const id = select ?? activeId ?? l[0]?.id ?? null;
    const p = l.find((x) => x.id === id);
    if (p) { setActiveId(p.id); setName(p.name); setHoldings(p.holdings.map((h) => ({ ...h, weight: +(h.weight * 100).toFixed(2) }))); }
  };

  useEffect(() => {
    loadList().catch((e) => setErr(String(e.message || e)));
    api<{ value: number | null; as_of: string | null; source: string | null; error?: string }>("/api/portfolio/risk-free")
      .then((r) => {
        if (r.value != null) { setRfPct((r.value * 100).toFixed(2)); setRfInfo(`${r.source}, au ${new Date(r.as_of!).toLocaleDateString("fr-FR")}`); }
        else setRfInfo(`Taux FRED indisponible (${r.error || "erreur"}) : saisis-le manuellement.`);
      }).catch(() => setRfInfo("Taux FRED indisponible : saisis-le manuellement."));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const select = (p: Portfolio) => {
    setActiveId(p.id); setName(p.name);
    setHoldings(p.holdings.map((h) => ({ ...h, weight: +(h.weight * 100).toFixed(2) })));
    setAnalysis(null); setOpt(null);
  };

  const payloadHoldings = () => holdings.filter((h) => h.symbol && h.weight > 0).map((h) => ({ symbol: h.symbol, weight: h.weight / 100 }));

  const save = async (asNew = false) => {
    try {
      const body = JSON.stringify({ name: name || "Sans nom", holdings: payloadHoldings() });
      const l = asNew || activeId == null
        ? await api<Portfolio[]>("/api/portfolios", { method: "POST", body })
        : await api<Portfolio[]>(`/api/portfolios/${activeId}`, { method: "PUT", body });
      setList(l);
      const p = l.find((x) => x.name === (name || "Sans nom"));
      if (p) setActiveId(p.id);
      setMsg("Portefeuille enregistré."); setErr(null);
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
  };

  const run = async () => {
    setBusy(true); setErr(null); setMsg(null);
    try {
      if (tab === "analyse") {
        setAnalysis(await api<AnalyzeResponse>("/api/portfolio/analyze", { method: "POST", body: JSON.stringify({ holdings: payloadHoldings(), period, benchmark: benchmark || null, risk_free: rf, rebalance, base_currency: base }) }));
      } else if (tab === "optim") {
        const hs = payloadHoldings();
        setOpt(await api<OptimizeResponse>("/api/portfolio/optimize", { method: "POST", body: JSON.stringify({ symbols: hs.map((h) => h.symbol), period, risk_free: rf, min_weight: (parseFloat(minW) || 0) / 100, max_weight: (parseFloat(maxW) || 100) / 100, base_currency: base, current_weights: hs.map((h) => h.weight) }) }));
      } else {
        const chosen = list.filter((p) => cmpIds.includes(p.id));
        const res = await Promise.all(chosen.map(async (p) => ({ name: p.name, a: await api<AnalyzeResponse>("/api/portfolio/analyze", { method: "POST", body: JSON.stringify({ holdings: p.holdings, period, benchmark: benchmark || null, risk_free: rf, rebalance, base_currency: base }) }) })));
        setCmp(res);
      }
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };

  const apply = (weights: number[], label: string) => {
    if (!opt) return;
    setHoldings(opt.symbols.map((s, i) => ({ symbol: s, weight: +(weights[i] * 100).toFixed(2) })));
    setMsg(`Pondérations « ${label} » appliquées. Enregistre pour les conserver.`);
  };

  const frontierOption = useMemo(() => {
    if (!opt) return null;
    const pt = (s: { volatility: number; return: number }) => [s.volatility * 100, s.return * 100];
    const special = (name: string, s: { volatility: number; return: number } | null | undefined, color: string, symbol = "diamond") =>
      s ? { name, type: "scatter", symbol, symbolSize: 14, itemStyle: { color, borderColor: ECH.panel, borderWidth: 1 }, data: [pt(s)], z: 5 } : null;
    return {
      tooltip: { trigger: "item", backgroundColor: ECH.panel, borderColor: ECH.line, textStyle: { color: ECH.textMain },
        formatter: (p: { seriesName: string; value: number[]; name?: string }) => `${p.seriesName}${p.name ? " " + p.name : ""}<br/>Volatilité ${num(p.value[0])} %<br/>Rendement ${num(p.value[1])} %` },
      legend: { textStyle: { color: ECH.text }, bottom: 0, itemGap: 14 },
      grid: { left: 56, right: 24, top: 16, bottom: 104 },
      xAxis: { type: "value", name: "Volatilité annualisée (%)", nameLocation: "middle", nameGap: 26, nameTextStyle: { color: ECH.text }, scale: true, ...baseAxis },
      yAxis: { type: "value", name: "Rendement annualisé (%)", nameLocation: "middle", nameGap: 36, nameTextStyle: { color: ECH.text }, scale: true, ...baseAxis },
      series: [
        { name: "Simulations", type: "scatter", symbolSize: 3, itemStyle: { color: alpha(ECH.text, 0.25) }, data: opt.simulated.map(pt), silent: true },
        { name: "Frontière efficiente", type: "line", showSymbol: false, lineStyle: { color: ECH.accent, width: 2.5 }, data: opt.frontier.map(pt) },
        { name: "Actifs", type: "scatter", symbolSize: 9, itemStyle: { color: ECH.blue }, data: opt.assets.map((a) => ({ name: a.symbol, value: pt(a) })),
          label: { show: true, formatter: (p: { name: string }) => p.name, position: "right", color: ECH.text, fontSize: 10 } },
        special("Variance minimale", opt.min_variance, ECH.teal),
        special("Sharpe maximal", opt.max_sharpe, ECH.up),
        special("Équipondéré", opt.equal_weight, ECH.white, "circle"),
        special("Actuel", opt.current, ECH.violet, "triangle"),
      ].filter(Boolean),
    };
  }, [opt]);

  const corrOption = useMemo(() => {
    if (!analysis) return null;
    const s = analysis.correlation.symbols;
    const data: number[][] = [];
    analysis.correlation.matrix.forEach((row, i) => row.forEach((v, j) => data.push([j, i, +v.toFixed(2)])));
    return {
      tooltip: { formatter: (p: { value: number[] }) => `${s[p.value[1]]} / ${s[p.value[0]]} : ${num(p.value[2])}` },
      grid: { left: 70, right: 70, top: 10, bottom: 50 },
      xAxis: { type: "category", data: s, ...baseAxis, splitLine: { show: false } },
      yAxis: { type: "category", data: s, inverse: true, ...baseAxis, splitLine: { show: false } },
      visualMap: { min: -1, max: 1, calculable: false, orient: "vertical", right: 0, top: "center", textStyle: { color: ECH.text },
        inRange: { color: [ECH.down, alpha(ECH.down, 0.25), ECH.panel2, alpha(ECH.blue, 0.25), ECH.blue] } },
      series: [{ type: "heatmap", data, label: { show: s.length <= 12, color: ECH.textMain, fontSize: 10 }, itemStyle: { borderColor: ECH.panel, borderWidth: 1 } }],
    };
  }, [analysis]);

  const annualOption = useMemo(() => {
    if (!analysis) return null;
    const ys = analysis.annual_returns;
    const mk = (k: "portfolio" | "equal_weight" | "benchmark", name: string, color: string) => ({ name, type: "bar", color, data: ys.map((y) => (y[k] != null ? +((y[k] as number) * 100).toFixed(2) : null)) });
    return {
      tooltip: { trigger: "axis", valueFormatter: (v: number) => `${num(v)} %` },
      legend: { textStyle: { color: ECH.text }, top: 0 },
      grid: { left: 50, right: 16, top: 30, bottom: 28 },
      xAxis: { type: "category", data: ys.map((y) => `${y.year}${y.partial ? "*" : ""}`), ...baseAxis },
      yAxis: { type: "value", ...baseAxis, axisLabel: { ...baseAxis.axisLabel, formatter: "{value} %" } },
      series: [mk("portfolio", "Portefeuille", ECH.accent), mk("equal_weight", "Équipondéré", ECH.white), ...(analysis.benchmark ? [mk("benchmark", analysis.benchmark, ECH.blue)] : [])],
    };
  }, [analysis]);

  return (
    <div>
      <div className="page-head">
        <h1>Portfolio analytics</h1>
        <span className="sub">Rendements historiques sur cours ajustés (dividendes réinvestis) · Yahoo Finance</span>
      </div>

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 10 }}>
        <div className="seg">{list.map((p) => <button key={p.id} className={p.id === activeId ? "on" : ""} onClick={() => select(p)}>{p.name}</button>)}</div>
        <button className="btn" onClick={() => { setActiveId(null); setName("Nouveau portefeuille"); setHoldings([]); setAnalysis(null); setOpt(null); }}>+ Nouveau</button>
        {activeId != null && <button className="btn" onClick={async () => { if (confirm(`Supprimer « ${name} » ?`)) { const l = await api<Portfolio[]>(`/api/portfolios/${activeId}`, { method: "DELETE" }); setList(l); if (l[0]) select(l[0]); } }}>Supprimer</button>}
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "300px minmax(0,1fr)", gap: 12 }}>
        <aside style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <section className="panel">
            <div className="panel-head">Composition</div>
            <div className="panel-body" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <input className="field" value={name} onChange={(e) => setName(e.target.value)} placeholder="Nom du portefeuille" />
              <table className="data compact">
                <thead><tr><th>Actif</th><th>Poids %</th><th /></tr></thead>
                <tbody>
                  {holdings.map((h, i) => (
                    <tr key={h.symbol + i}>
                      <td style={{ fontFamily: "var(--mono)" }}>{h.symbol}</td>
                      <td><input className="field" style={{ width: 70, textAlign: "right", padding: "2px 6px" }} type="number" step="0.5" min="0" value={h.weight}
                                 onChange={(e) => setHoldings(holdings.map((x, j) => (j === i ? { ...x, weight: parseFloat(e.target.value) || 0 } : x)))} /></td>
                      <td><button className="btn" style={{ padding: "0 6px" }} onClick={() => setHoldings(holdings.filter((_, j) => j !== i))}>×</button></td>
                    </tr>
                  ))}
                  <tr><td className="muted">Total</td><td className={Math.abs(total - 100) < 0.01 ? "up" : "down"}>{num(total)} %</td><td /></tr>
                </tbody>
              </table>
              <input className="field" placeholder="Ajouter (ex. SPY, MC.PA) + Entrée" value={newSym} onChange={(e) => setNewSym(e.target.value)}
                     onKeyDown={(e) => { if (e.key === "Enter" && newSym.trim()) { const s = newSym.trim().toUpperCase(); if (!holdings.find((h) => h.symbol === s)) setHoldings([...holdings, { symbol: s, weight: 0 }]); setNewSym(""); } }} />
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                <button className="btn" onClick={() => total > 0 && setHoldings(holdings.map((h) => ({ ...h, weight: +((h.weight / total) * 100).toFixed(2) })))}>Normaliser à 100 %</button>
                <button className="btn" onClick={() => holdings.length && setHoldings(holdings.map((h) => ({ ...h, weight: +(100 / holdings.length).toFixed(2) })))}>Équipondérer</button>
                <button className="btn" onClick={() => save(false)}>Enregistrer</button>
                {activeId != null && <button className="btn" onClick={() => save(true)}>Enregistrer sous…</button>}
              </div>
              <div className="dim" style={{ fontSize: 11 }}>Les poids sont renormalisés à 100 % lors du calcul.</div>
            </div>
          </section>

          <section className="panel">
            <div className="panel-head">Hypothèses</div>
            <div className="panel-body" style={{ display: "flex", flexDirection: "column", gap: 8, fontSize: 12 }}>
              <label>Période<br /><div className="seg">{PERIODS.map((p) => <button key={p} className={p === period ? "on" : ""} onClick={() => setPeriod(p)}>{PLAB[p]}</button>)}</div></label>
              <label>Rééquilibrage<br /><div className="seg">{REB.map((r) => <button key={r.k} className={r.k === rebalance ? "on" : ""} onClick={() => setRebalance(r.k)}>{r.l}</button>)}</div></label>
              <label>Taux sans risque annuel (%)<br /><input className="field" style={{ width: 90 }} value={rfPct} onChange={(e) => setRfPct(e.target.value)} /></label>
              {rfInfo && <div className="dim" style={{ fontSize: 11 }}>Valeur par défaut : {rfInfo}</div>}
              <label>Indice de référence<br /><input className="field" style={{ width: 120, fontFamily: "var(--mono)" }} value={benchmark} onChange={(e) => setBenchmark(e.target.value.toUpperCase())} /></label>
              <div className="dim" style={{ fontSize: 11 }}>SPY = ETF S&amp;P 500, dividendes inclus (un indice comme ^GSPC les exclut).</div>
              <label>Devise de base<br /><div className="seg">{["USD", "EUR"].map((c) => <button key={c} className={c === base ? "on" : ""} onClick={() => setBase(c)}>{c}</button>)}</div></label>
            </div>
          </section>
        </aside>

        <div style={{ minWidth: 0 }}>
          <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 10 }}>
            <div className="seg">
              <button className={tab === "analyse" ? "on" : ""} onClick={() => setTab("analyse")}>Analyse &amp; backtest</button>
              <button className={tab === "optim" ? "on" : ""} onClick={() => setTab("optim")}>Optimisation Markowitz</button>
              <button className={tab === "compare" ? "on" : ""} onClick={() => setTab("compare")}>Comparer des portefeuilles</button>
            </div>
            {tab === "optim" && (<>
              <span className="muted">Poids min</span><input className="field" style={{ width: 56 }} value={minW} onChange={(e) => setMinW(e.target.value)} /><span className="muted">%  max</span>
              <input className="field" style={{ width: 56 }} value={maxW} onChange={(e) => setMaxW(e.target.value)} /><span className="muted">%</span>
            </>)}
            <button className="btn on" onClick={run} disabled={busy}>{busy ? "Calcul…" : "Lancer le calcul"}</button>
            {busy && <span className="spinner" />}
          </div>
          {err && <div className="notice err" style={{ marginBottom: 10 }}>{err}</div>}
          {msg && <div className="notice" style={{ marginBottom: 10 }}>{msg}</div>}

          {tab === "analyse" && analysis && (
            <div className="grid" style={{ gridTemplateColumns: "minmax(0,1fr)" }}>
              <div className="dim" style={{ fontSize: 11.5 }}>
                Fenêtre commune : {new Date(analysis.start).toLocaleDateString("fr-FR")} → {new Date(analysis.end).toLocaleDateString("fr-FR")} ({analysis.days} séances), devise {analysis.base_currency}, rééquilibrage {REB.find((r) => r.k === analysis.rebalance)?.l.toLowerCase()}, taux sans risque {num(analysis.risk_free * 100)} %.
              </div>
              <div className="grid" style={{ gridTemplateColumns: "minmax(0,1.4fr) minmax(0,1fr)" }}>
                <section className="panel"><div className="panel-head">Backtest · valeur de 100 investis</div>
                  <EChart height={300} option={curvesOption([{ name: "Portefeuille", data: analysis.curves.portfolio }, { name: "Équipondéré", data: analysis.curves.equal_weight }, ...(analysis.curves.benchmark ? [{ name: analysis.benchmark!, data: analysis.curves.benchmark }] : [])])} />
                </section>
                <section className="panel"><div className="panel-head">Indicateurs de performance et de risque</div>
                  <MetricsTable cols={[{ name: "Portefeuille", m: analysis.portfolio }, { name: "Équipondéré", m: analysis.equal_weight }, ...(analysis.benchmark ? [{ name: analysis.benchmark, m: analysis.benchmark_metrics }] : [])]} />
                </section>
              </div>
              <section className="panel"><div className="panel-head">Drawdown du portefeuille</div>
                <EChart height={170} option={{ ...curvesOption([{ name: "Drawdown", data: analysis.drawdown }], "%"), legend: { show: false },
                  series: [{ name: "Drawdown", type: "line", showSymbol: false, color: ECH.down, areaStyle: { color: alpha(ECH.down, 0.18) }, data: analysis.drawdown.map(tsToDate) }] }} />
              </section>
              <div className="grid" style={{ gridTemplateColumns: "minmax(0,1fr) minmax(0,1fr)" }}>
                <section className="panel"><div className="panel-head">Matrice de corrélation (rendements quotidiens)</div>{corrOption && <EChart height={Math.max(260, 34 * analysis.correlation.symbols.length + 60)} option={corrOption} />}</section>
                <section className="panel"><div className="panel-head">Rendements annuels (* année partielle)</div>{annualOption && <EChart height={Math.max(260, 34 * analysis.correlation.symbols.length + 60)} option={annualOption} />}</section>
              </div>
              <section className="panel scroll-x"><div className="panel-head">Actifs</div>
                <table className="data">
                  <thead><tr><th>Actif</th><th>Poids</th><th>CAGR</th><th>Rdt annualisé</th><th>Volatilité</th><th>Max DD</th><th>Sharpe</th><th>Bêta</th><th>Contribution au risque</th><th>Devise</th></tr></thead>
                  <tbody>{analysis.assets.map((a) => (
                    <tr key={a.symbol}>
                      <td><span className="name">{a.name}</span><span className="sym">{a.symbol}</span></td>
                      <td>{pct(a.weight).replace("+", "")}</td><td className={a.cagr >= 0 ? "up" : "down"}>{pct(a.cagr)}</td>
                      <td>{pct(a.annualized_return)}</td><td>{pct(a.annualized_volatility).replace("+", "")}</td>
                      <td className="down">{pct(a.max_drawdown)}</td><td>{num(a.sharpe)}</td><td>{num(a.beta)}</td>
                      <td>{pct(a.risk_contribution).replace("+", "")}</td><td className="dim" title={a.fx || ""}>{a.currency}{a.fx ? " → " + analysis.base_currency : ""}</td>
                    </tr>))}</tbody>
                </table>
              </section>
              <p className="dim" style={{ fontSize: 11 }}>
                Méthode : rendements simples quotidiens sur cours ajustés, fenêtre commune à tous les actifs, annualisation sur 252 séances. Sharpe = (rendement annualisé − taux sans risque) / volatilité ;
                Sortino utilise l&apos;écart-type des rendements sous le taux sans risque ; bêta et alpha de Jensen mesurés contre l&apos;indice de référence. Les actifs en autre devise sont convertis avec le taux de change Yahoo du jour.
                Les performances passées ne préjugent pas des performances futures.
              </p>
            </div>
          )}

          {tab === "optim" && opt && (
            <div className="grid" style={{ gridTemplateColumns: "minmax(0,1fr)" }}>
              <div className="notice">Estimations fondées sur les rendements et covariances historiques du {new Date(opt.start).toLocaleDateString("fr-FR")} au {new Date(opt.end).toLocaleDateString("fr-FR")} ({opt.days} séances). Un portefeuille « optimal » sur le passé n&apos;est pas une prévision : les rendements moyens historiques sont très instables d&apos;une période à l&apos;autre.</div>
              <div className="grid" style={{ gridTemplateColumns: "minmax(0,1.4fr) minmax(0,1fr)" }}>
                <section className="panel"><div className="panel-head">Frontière efficiente · contraintes {num(opt.min_weight * 100, 0)}–{num(opt.max_weight * 100, 0)} % par actif</div>{frontierOption && <EChart height={460} option={frontierOption} />}</section>
                <section className="panel scroll-x"><div className="panel-head">Pondérations</div>
                  <table className="data compact">
                    <thead><tr><th>Actif</th><th>Actuel</th><th>Équi.</th><th>Var. min</th><th>Sharpe max</th></tr></thead>
                    <tbody>
                      {opt.symbols.map((s, i) => (
                        <tr key={s}><td style={{ fontFamily: "var(--mono)" }}>{s}</td>
                          <td>{opt.current ? pct(opt.current.weights[i]).replace("+", "") : "—"}</td><td>{pct(opt.equal_weight.weights[i]).replace("+", "")}</td>
                          <td>{opt.min_variance ? pct(opt.min_variance.weights[i]).replace("+", "") : "—"}</td><td>{opt.max_sharpe ? pct(opt.max_sharpe.weights[i]).replace("+", "") : "—"}</td></tr>
                      ))}
                      {(["return", "volatility", "sharpe"] as const).map((k) => (
                        <tr key={k}><td className="muted">{k === "return" ? "Rendement attendu*" : k === "volatility" ? "Volatilité" : "Sharpe"}</td>
                          {[opt.current, opt.equal_weight, opt.min_variance, opt.max_sharpe].map((p, i) => <td key={i}>{p ? (k === "sharpe" ? num(p.sharpe) : pct(p[k]).replace("+", "")) : "—"}</td>)}</tr>
                      ))}
                    </tbody>
                  </table>
                  <div className="panel-body" style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    {opt.min_variance && <button className="btn" onClick={() => apply(opt.min_variance!.weights, "variance minimale")}>Appliquer var. min</button>}
                    {opt.max_sharpe && <button className="btn" onClick={() => apply(opt.max_sharpe!.weights, "Sharpe maximal")}>Appliquer Sharpe max</button>}
                  </div>
                  <div className="foot-note">* moyenne historique annualisée, pas une prévision.{opt.equal_weight.outside_bounds ? " L'équipondéré sort des contraintes choisies." : ""}</div>
                </section>
              </div>
              <section className="panel"><div className="panel-head">Backtest des allocations (dans l&apos;échantillon, rééquilibrage mensuel)</div>
                <EChart height={280} option={curvesOption(Object.entries(opt.backtest).map(([k, v]) => ({ name: k === "max_sharpe" ? "Sharpe max" : k === "min_variance" ? "Variance min" : "Équipondéré", data: v.curve })))} />
                <MetricsTable cols={Object.entries(opt.backtest).map(([k, v]) => ({ name: k === "max_sharpe" ? "Sharpe max" : k === "min_variance" ? "Variance min" : "Équipondéré", m: v.metrics }))} />
                <div className="foot-note">Biais d&apos;anticipation : les poids optimisés sont calculés avec les données de cette même période, ce backtest surestime donc leur avantage. Pour un test honnête, optimise sur une période puis analyse l&apos;allocation sur la suivante.</div>
              </section>
            </div>
          )}

          {tab === "compare" && (
            <div className="grid" style={{ gridTemplateColumns: "minmax(0,1fr)" }}>
              <section className="panel"><div className="panel-head">Portefeuilles enregistrés à comparer</div>
                <div className="panel-body" style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  {list.map((p) => <button key={p.id} className={"btn" + (cmpIds.includes(p.id) ? " on" : "")} onClick={() => setCmpIds(cmpIds.includes(p.id) ? cmpIds.filter((x) => x !== p.id) : [...cmpIds, p.id])}>{p.name}</button>)}
                </div>
              </section>
              {cmp.length > 0 && (<>
                <section className="panel"><div className="panel-head">Valeur de 100 investis</div>
                  <EChart height={300} option={curvesOption([...cmp.map((c) => ({ name: c.name, data: c.a.curves.portfolio })), ...(cmp[0].a.curves.benchmark ? [{ name: cmp[0].a.benchmark!, data: cmp[0].a.curves.benchmark }] : [])])} />
                </section>
                <section className="panel"><div className="panel-head">Comparaison</div>
                  <MetricsTable cols={[...cmp.map((c) => ({ name: c.name, m: c.a.portfolio })), ...(cmp[0].a.benchmark ? [{ name: cmp[0].a.benchmark, m: cmp[0].a.benchmark_metrics }] : [])]} />
                  <div className="foot-note">Chaque portefeuille est mesuré sur sa propre fenêtre commune (elle dépend de l&apos;actif le plus récent de chacun) : {cmp.map((c) => `${c.name} depuis ${new Date(c.a.start).toLocaleDateString("fr-FR")}`).join(" ; ")}.</div>
                </section>
              </>)}
            </div>
          )}

          {!busy && ((tab === "analyse" && !analysis) || (tab === "optim" && !opt) || (tab === "compare" && cmp.length === 0)) && (
            <div className="empty">Choisis tes paramètres puis « Lancer le calcul ».</div>
          )}
        </div>
      </div>
    </div>
  );
}
