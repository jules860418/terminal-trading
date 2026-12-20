"use client";
import { useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { usePolling } from "@/lib/usePolling";
import { fmtChange, fmtPrice, tone } from "@/lib/format";
import EChart, { ECH, baseAxis } from "@/components/EChart";
import Explain from "@/components/Explain";
import RefreshInfo from "@/components/RefreshInfo";
import { alpha } from "@/lib/theme";
import type { Quote } from "@/lib/types";

interface Expiry {
  exp: string; days: number; atm_strike: number | null; atm_iv: number | null; straddle: number | null;
  expected_move_pct: number | null; iv_move_pct: number | null; max_pain: number | null;
  call_volume: number; put_volume: number; call_oi: number; put_oi: number; pcr_volume: number | null; pcr_oi: number | null; skew_95_105: number | null;
}
interface Flow {
  contract: string; exp: string; days: number; kind: "call" | "put"; strike: number; volume: number; oi: number; vol_oi: number | null;
  premium: number; mid: number | null; last: number | null; bid: number | null; ask: number | null; iv: number | null; delta: number | null;
  moneyness: number; side: string; last_trade: string | null;
}
interface OptResp {
  symbol: string; name: string; currency: string; spot: number; spot_time: string | null; generated_at: string; source: string;
  risk_free: number; risk_free_source: string; expiries: Expiry[]; moneyness: number[];
  iv_surface: { exp: string; days: number; iv: (number | null)[] }[];
  smiles: Record<string, { strike: number; iv: number; kind: string }[]>;
  oi_surface: { strikes: number[]; exps: string[]; calls: number[][]; puts: number[][]; max_oi: number };
  gex: { strike: number; gex: number }[]; gex_total: number; gamma_flip: number | null;
  totals: { call_vol: number; put_vol: number; call_oi: number; put_oi: number; call_prem: number; put_prem: number; pcr_volume: number | null; pcr_oi: number | null };
  flow: Flow[]; notes: string[];
}
interface VolResp { items: (Quote & { desc: string })[]; vix_history: { t: string; v: number }[]; vix_percentile_2y: number | null; term_ratio: number | null; source: string }

const PRESETS = ["SPY", "QQQ", "IWM", "^SPX", "AAPL", "NVDA", "TSLA", "MSFT", "AMZN", "META"];
const pct = (v: number | null | undefined, d = 1) => (v == null || !isFinite(v) ? "—" : `${(v * 100).toLocaleString("fr-FR", { minimumFractionDigits: d, maximumFractionDigits: d })} %`);
const num = (v: number | null | undefined, d = 2) => (v == null || !isFinite(v) ? "—" : v.toLocaleString("fr-FR", { minimumFractionDigits: d, maximumFractionDigits: d }));
const big = (v: number | null | undefined) => {
  if (v == null || !isFinite(v)) return "—";
  const a = Math.abs(v), s = v < 0 ? "−" : "";
  if (a >= 1e9) return `${s}${num(a / 1e9, 2)} Md`;
  if (a >= 1e6) return `${s}${num(a / 1e6, 1)} M`;
  if (a >= 1e3) return `${s}${num(a / 1e3, 0)} k`;
  return `${s}${num(a, 0)}`;
};
const shortDate = (iso: string) => new Date(iso + "T12:00:00Z").toLocaleDateString("fr-FR", { day: "2-digit", month: "short" });

/** Garde les colonnes de moneyness renseignées pour ≥ 70 % des échéances, puis les échéances complètes sur ces colonnes (aucune valeur inventée). */
function cleanSurface(m: number[], rows: OptResp["iv_surface"]) {
  const keepCols = m.map((_, j) => rows.filter((r) => r.iv[j] != null).length >= rows.length * 0.7);
  const cols = m.map((v, j) => (keepCols[j] ? j : -1)).filter((j) => j >= 0);
  const keptRows = rows.filter((r) => cols.every((j) => r.iv[j] != null));
  return { cols, rows: keptRows, dropped: rows.length - keptRows.length };
}

export default function Options() {
  const params = useSearchParams();
  const router = useRouter();
  const symbol = (params.get("symbol") || "SPY").toUpperCase();
  const [input, setInput] = useState(symbol);
  const { data, error, loading, updatedAt, reload, stale } = usePolling<OptResp>(`/api/options/analyze?symbol=${encodeURIComponent(symbol)}`, 5 * 60_000);
  const vol = usePolling<VolResp>("/api/options/vol", 5 * 60_000);
  const [selExp, setSelExp] = useState<string | null>(null);
  const [flowKind, setFlowKind] = useState<"all" | "call" | "put">("all");
  const go = (s: string) => { const t = s.trim().toUpperCase(); if (t) { setSelExp(null); router.push(`/options?symbol=${encodeURIComponent(t)}`); } };

  const exp = useMemo(() => {
    if (!data) return null;
    if (selExp) return data.expiries.find((e) => e.exp === selExp) || null;
    return data.expiries.find((e) => e.days >= 20) || data.expiries[data.expiries.length - 1];
  }, [data, selExp]);
  const front = data?.expiries[0];

  // ---------- Graphiques ----------
  const ivSurfaceOpt = useMemo(() => {
    if (!data) return null;
    // Échéances de moins de 3 jours écartées : leurs options très éloignées du cours ont des volatilités extrêmes qui écrasent l'échelle.
    const { cols, rows } = cleanSurface(data.moneyness, data.iv_surface.filter((r) => r.days >= 3));
    if (rows.length < 2 || cols.length < 3) return null;
    const pts: [number, number, number][] = [];
    rows.forEach((r, yi) => cols.forEach((j) => pts.push([data.moneyness[j] * 100, yi, (r.iv[j] as number) * 100])));
    const zs = pts.map((p) => p[2]);
    return {
      tooltip: { formatter: (p: { value: number[] }) => `Strike ${num(p.value[0], 1)} % du cours<br/>Échéance ${rows[p.value[1]]?.exp}<br/>Vol. implicite ${num(p.value[2], 1)} %` },
      visualMap: { show: false, dimension: 2, min: Math.min(...zs), max: Math.max(...zs), inRange: { color: [ECH.teal, "#1b6f8a", "#3b2a6a", "#b5651d", ECH.accent, "#ffd27a"] } },
      xAxis3D: { type: "value", name: "Strike (% du cours)", min: data.moneyness[cols[0]] * 100, max: data.moneyness[cols[cols.length - 1]] * 100, nameTextStyle: { color: ECH.text }, axisLabel: { color: ECH.text, formatter: "{value}" } },
      yAxis3D: { type: "category", name: "Échéance", data: rows.map((r) => shortDate(r.exp)), nameTextStyle: { color: ECH.text }, axisLabel: { color: ECH.text, interval: 0 } },
      zAxis3D: { type: "value", name: "Vol. impl. %", nameTextStyle: { color: ECH.text }, axisLabel: { color: ECH.text } },
      grid3D: {
        boxWidth: 110, boxDepth: 90, boxHeight: 60, environment: "transparent",
        axisLine: { lineStyle: { color: ECH.line } }, splitLine: { lineStyle: { color: alpha(ECH.white, 0.08) } }, axisPointer: { lineStyle: { color: ECH.accent } },
        viewControl: { projection: "perspective", alpha: 22, beta: 38, distance: 210, rotateSensitivity: 1.2 }, light: { main: { intensity: 1.1 }, ambient: { intensity: 0.5 } },
      },
      series: [{ type: "surface", data: pts, shading: "lambert", wireframe: { show: true, lineStyle: { color: "rgba(255,255,255,0.35)", width: 0.6 } } }],
    };
  }, [data]);

  const oiSurfaceOpt = useMemo(() => {
    if (!data) return null;
    const s = data.oi_surface;
    const n = Math.min(s.exps.length, 14);
    if (n < 2) return null;
    const mk = (m: number[][]) => {
      const out: [number, number, number][] = [];
      for (let yi = 0; yi < n; yi++) s.strikes.forEach((k, xi) => out.push([k, yi, m[yi][xi]]));
      return out;
    };
    return {
      tooltip: { formatter: (p: { seriesName: string; value: number[] }) => `${p.seriesName}<br/>Strike ≈ ${num(p.value[0], 0)}<br/>Échéance ${s.exps[p.value[1]]}<br/>Intensité ${num(p.value[2], 2)} (≈ ${big(p.value[2] * s.max_oi)} contrats)` },
      legend: { data: ["Calls (open interest)", "Puts (open interest)"], textStyle: { color: ECH.text }, top: 0 },
      xAxis3D: { type: "value", name: "Strike", min: s.strikes[0], max: s.strikes[s.strikes.length - 1], nameTextStyle: { color: ECH.text }, axisLabel: { color: ECH.text } },
      yAxis3D: { type: "category", name: "Échéance", data: s.exps.slice(0, n).map(shortDate), nameTextStyle: { color: ECH.text }, axisLabel: { color: ECH.text } },
      zAxis3D: { type: "value", name: "Intensité relative", min: 0, max: 1, nameTextStyle: { color: ECH.text }, axisLabel: { color: ECH.text } },
      grid3D: {
        boxWidth: 110, boxDepth: 90, boxHeight: 55, environment: "transparent",
        axisLine: { lineStyle: { color: ECH.line } }, splitLine: { lineStyle: { color: alpha(ECH.white, 0.08) } },
        viewControl: { projection: "perspective", alpha: 20, beta: 35, distance: 210 }, light: { main: { intensity: 1.1 }, ambient: { intensity: 0.5 } },
      },
      series: [
        { type: "surface", name: "Calls (open interest)", data: mk(s.calls), shading: "lambert", itemStyle: { color: ECH.accent, opacity: 0.88 }, wireframe: { show: true, lineStyle: { color: "rgba(255,255,255,0.35)", width: 0.5 } } },
        { type: "surface", name: "Puts (open interest)", data: mk(s.puts), shading: "lambert", itemStyle: { color: ECH.teal, opacity: 0.75 }, wireframe: { show: true, lineStyle: { color: "rgba(255,255,255,0.3)", width: 0.5 } } },
        { type: "scatter3D", name: "Cours actuel", data: [[data.spot, 0, 0]], symbolSize: 14, itemStyle: { color: ECH.yellow } },
      ],
    };
  }, [data]);

  const smileOpt = useMemo(() => {
    if (!data || !exp) return null;
    const pts = data.smiles[exp.exp] || [];
    const lo = data.spot * 0.8, hi = data.spot * 1.2;
    const f = pts.filter((p) => p.strike >= lo && p.strike <= hi);
    return {
      grid: { left: 52, right: 16, top: 24, bottom: 36 },
      tooltip: { trigger: "axis", valueFormatter: (v: number) => `${num(v, 1)} %` },
      xAxis: { type: "value", min: Math.floor(lo), max: Math.ceil(hi), name: "Strike", nameLocation: "middle", nameGap: 24, nameTextStyle: { color: ECH.text }, ...baseAxis },
      yAxis: { type: "value", scale: true, name: "Vol. impl. %", nameTextStyle: { color: ECH.text }, ...baseAxis },
      series: [
        { name: "Puts hors de la monnaie", type: "line", showSymbol: true, symbolSize: 4, data: f.filter((p) => p.kind === "put").map((p) => [p.strike, p.iv * 100]), lineStyle: { color: ECH.teal }, itemStyle: { color: ECH.teal } },
        { name: "Calls hors de la monnaie", type: "line", showSymbol: true, symbolSize: 4, data: f.filter((p) => p.kind === "call").map((p) => [p.strike, p.iv * 100]), lineStyle: { color: ECH.accent }, itemStyle: { color: ECH.accent },
          markLine: { symbol: "none", label: { color: ECH.text, formatter: "Cours" }, lineStyle: { color: ECH.white, type: "dashed" }, data: [{ xAxis: data.spot }] } },
      ],
    };
  }, [data, exp]);

  const termOpt = useMemo(() => {
    if (!data) return null;
    const ex = data.expiries.filter((e) => e.atm_iv != null);
    return {
      grid: { left: 52, right: 52, top: 28, bottom: 36 },
      legend: { textStyle: { color: ECH.text }, top: 0 },
      tooltip: { trigger: "axis" },
      xAxis: { type: "category", data: ex.map((e) => `${shortDate(e.exp)} (${e.days} j)`), ...baseAxis },
      yAxis: [
        { type: "value", name: "Vol. ATM %", scale: true, nameTextStyle: { color: ECH.text }, ...baseAxis },
        { type: "value", name: "Mouvement ±%", nameTextStyle: { color: ECH.text }, ...baseAxis, splitLine: { show: false } },
      ],
      series: [
        { name: "Vol. implicite à la monnaie", type: "line", data: ex.map((e) => +(e.atm_iv! * 100).toFixed(2)), lineStyle: { color: ECH.accent, width: 2 }, itemStyle: { color: ECH.accent } },
        { name: "Mouvement attendu (straddle)", type: "bar", yAxisIndex: 1, data: ex.map((e) => (e.expected_move_pct != null ? +(e.expected_move_pct * 100).toFixed(2) : null)), itemStyle: { color: alpha(ECH.blue, 0.55) } },
      ],
    };
  }, [data]);

  const gexOpt = useMemo(() => {
    if (!data) return null;
    const g = data.gex.filter((x) => Math.abs(x.strike / data.spot - 1) <= 0.1);
    return {
      grid: { left: 64, right: 16, top: 16, bottom: 36 },
      tooltip: { trigger: "axis", valueFormatter: (v: number) => `${big(v)} $ par 1 %` },
      xAxis: { type: "category", data: g.map((x) => x.strike), ...baseAxis },
      yAxis: { type: "value", ...baseAxis, axisLabel: { ...baseAxis.axisLabel, formatter: (v: number) => big(v) } },
      series: [{
        type: "bar", data: g.map((x) => ({ value: x.gex, itemStyle: { color: x.gex >= 0 ? ECH.up : ECH.down } })),
        markLine: { symbol: "none", lineStyle: { color: ECH.white, type: "dashed" }, label: { color: ECH.text, formatter: "Cours" },
          data: g.length ? [{ xAxis: String(g.reduce((a, b) => (Math.abs(b.strike - data.spot) < Math.abs(a.strike - data.spot) ? b : a)).strike) }] : [] },
      }],
    };
  }, [data]);

  const vixOpt = useMemo(() => {
    if (!vol.data?.vix_history.length) return null;
    const h = vol.data.vix_history;
    return {
      grid: { left: 40, right: 12, top: 12, bottom: 28 },
      tooltip: { trigger: "axis" },
      xAxis: { type: "category", data: h.map((x) => x.t), ...baseAxis },
      yAxis: { type: "value", scale: true, ...baseAxis },
      series: [{ type: "line", showSymbol: false, data: h.map((x) => x.v), lineStyle: { color: ECH.accent, width: 1.3 }, areaStyle: { color: alpha(ECH.accent, 0.12) },
        markLine: { symbol: "none", lineStyle: { type: "dashed", color: ECH.line }, label: { color: ECH.text }, data: [{ yAxis: 20, label: { formatter: "20 : seuil de stress" } }] } }],
    };
  }, [vol.data]);

  const vixTermOpt = useMemo(() => {
    if (!vol.data) return null;
    const by = Object.fromEntries(vol.data.items.map((i) => [i.symbol, i]));
    const pts = [["9 j", "^VIX9D"], ["30 j", "^VIX"], ["3 mois", "^VIX3M"], ["6 mois", "^VIX6M"]].map(([l, s]) => [l, by[s]?.price ?? null] as [string, number | null]);
    return {
      grid: { left: 40, right: 12, top: 16, bottom: 28 },
      tooltip: { trigger: "axis" },
      xAxis: { type: "category", data: pts.map((p) => p[0]), ...baseAxis },
      yAxis: { type: "value", scale: true, ...baseAxis },
      series: [{ type: "line", data: pts.map((p) => p[1]), symbolSize: 8, lineStyle: { color: ECH.teal, width: 2 }, itemStyle: { color: ECH.teal }, label: { show: true, color: ECH.textMain, formatter: (p: { value: number }) => num(p.value, 1) } }],
    };
  }, [vol.data]);

  const flows = (data?.flow || []).filter((f) => flowKind === "all" || f.kind === flowKind);
  const t = data?.totals;
  const vixQ = vol.data?.items.find((i) => i.symbol === "^VIX");
  const exp30 = data?.expiries.find((e) => e.days >= 25) || null;

  return (
    <div>
      <div className="page-head">
        <h1>Options &amp; volatilité</h1>
        <span className="sub">OMON · OVDV · flux d&apos;options · {data ? <>{data.name} · <span className="badge delayed">DIFFÉRÉ</span> cours {fmtPrice(data.spot)} {data.currency}{data.spot_time && ` au ${new Date(data.spot_time).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}`}</> : "chargement…"}</span>
        <RefreshInfo updatedAt={updatedAt} loading={loading} stale={stale} error={error} onReload={() => { reload(); vol.reload(); }} />
      </div>
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginBottom: 8 }}>
        <form onSubmit={(e) => { e.preventDefault(); go(input); }} style={{ display: "flex", gap: 6 }}>
          <input className="field" value={input} onChange={(e) => setInput(e.target.value)} placeholder="Ticker (SPY, AAPL…)" style={{ width: 120, fontFamily: "var(--mono)" }} />
          <button className="btn">Charger</button>
        </form>
        <div className="seg">{PRESETS.map((p) => <button key={p} className={p === symbol ? "on" : ""} onClick={() => { setInput(p); go(p); }}>{p}</button>)}</div>
        <Link className="btn" href={`/consensus?symbol=${encodeURIComponent(symbol.replace("^", ""))}`}>Consensus analystes →</Link>
      </div>

      {error && !data && <div className="notice err" style={{ marginBottom: 8 }}>{error}</div>}
      {!data && !error && <div className="empty"><span className="spinner" /> Récupération des chaînes d&apos;options (10 à 30 s la première fois)…</div>}

      {data && t && (
        <>
          <div className="kpis">
            <div className="kpi"><div className="k-label">Cours {data.symbol}</div><div className="k-val">{fmtPrice(data.spot)}</div><div className="k-sub">{data.currency} · différé</div></div>
            <div className="kpi"><div className="k-label">Vol. implicite ~30 j</div><div className="k-val">{pct(exp30?.atm_iv)}</div><div className="k-sub">échéance {exp30 ? shortDate(exp30.exp) : "—"}, à la monnaie</div></div>
            <div className="kpi"><div className="k-label">Mouvement attendu</div><div className="k-val">±{pct(front?.expected_move_pct, 2)}</div><div className="k-sub">d&apos;ici le {front ? shortDate(front.exp) : "—"} (straddle)</div></div>
            <div className="kpi"><div className="k-label">Put / Call (volume)</div><div className={"k-val " + ((t.pcr_volume ?? 1) > 1 ? "down" : "up")}>{num(t.pcr_volume, 2)}</div><div className="k-sub">{big(t.put_vol)} puts / {big(t.call_vol)} calls</div></div>
            <div className="kpi"><div className="k-label">Put / Call (open int.)</div><div className="k-val">{num(t.pcr_oi, 2)}</div><div className="k-sub">positions ouvertes</div></div>
            <div className="kpi"><div className="k-label">Max pain {exp ? shortDate(exp.exp) : ""}</div><div className="k-val">{fmtPrice(exp?.max_pain)}</div><div className="k-sub">{exp?.max_pain ? fmtChange((exp.max_pain / data.spot - 1) * 100) + " vs cours" : ""}</div></div>
            <div className="kpi"><div className="k-label">Gamma des teneurs (est.)</div><div className={"k-val " + tone(data.gex_total)}>{big(data.gex_total)} $</div><div className="k-sub">par 1 % · bascule {data.gamma_flip ? fmtPrice(data.gamma_flip) : "—"}</div></div>
            <div className="kpi"><div className="k-label">Primes échangées</div><div className="k-val">{big(t.call_prem + t.put_prem)} $</div><div className="k-sub"><span className="up">calls {big(t.call_prem)}</span> · <span className="down">puts {big(t.put_prem)}</span></div></div>
          </div>

          <div className="cols cols-2">
            <section className="panel">
              <div className="panel-head">Surface de volatilité implicite 3D · {data.symbol}<span className="right dim">glisser pour tourner · molette pour zoomer</span></div>
              {ivSurfaceOpt ? <EChart option={ivSurfaceOpt} height={420} gl /> : <div className="empty">Pas assez de cotations valides pour tracer la surface (marché fermé longtemps ou ticker peu liquide).</div>}
              <Explain id="opt-ivsurf">
                <p>Chaque point est le <b>prix de l&apos;assurance</b> sur {data.symbol}, exprimé en volatilité implicite : la variation annuelle que les acheteurs d&apos;options « paient » d&apos;avance.
                  Axe de gauche à droite : le prix d&apos;exercice (strike) en % du cours actuel (100 = cours). Axe de profondeur : la date d&apos;échéance. Hauteur et couleur : la volatilité implicite. (Échéances de moins de 3 jours non représentées : leurs valeurs extrêmes écraseraient l&apos;échelle.)</p>
                <ul>
                  <li><b>Pente vers la gauche (« skew »)</b> : les puts sous le cours coûtent plus cher que les calls au-dessus. Les investisseurs paient pour se protéger d&apos;une baisse ; plus la pente est forte, plus la peur d&apos;un krach est élevée.</li>
                  <li><b>Échéances courtes plus hautes que les longues</b> : le marché craint un événement proche (annonce, résultats). L&apos;inverse (courtes plus basses) est la situation calme habituelle.</li>
                </ul>
                <div className="live">Maintenant : skew 95 %/105 % sur l&apos;échéance {exp ? shortDate(exp.exp) : "—"} = {exp?.skew_95_105 != null ? `${num(exp.skew_95_105 * 100, 1)} points` : "—"} {exp?.skew_95_105 != null && (exp.skew_95_105 > 0.04 ? "→ protections contre la baisse nettement plus chères que les paris à la hausse." : exp.skew_95_105 > 0 ? "→ skew modéré, situation habituelle." : "→ calls plus chers que les puts : appétit spéculatif à la hausse.")}</div>
              </Explain>
            </section>
            <section className="panel">
              <div className="panel-head">Intensité des positions (open interest) · calls vs puts<span className="right dim">par strike × échéance</span></div>
              {oiSurfaceOpt ? <EChart option={oiSurfaceOpt} height={420} gl /> : <div className="empty">Données insuffisantes.</div>}
              <Explain id="opt-oisurf">
                <p>Les deux nappes montrent <b>où sont concentrés les contrats ouverts</b> : en orange les calls (paris ou couvertures à la hausse), en turquoise les puts (protections ou paris à la baisse).
                  La hauteur est normalisée : 1 = le plus gros paquet de contrats de toute la surface ({big(data.oi_surface.max_oi)} contrats). Le point jaune est le cours actuel.</p>
                <ul>
                  <li>Un <b>pic de calls au-dessus du cours</b> agit souvent comme un plafond (les vendeurs de calls défendent ce niveau) ; un <b>pic de puts en dessous</b> comme un plancher.</li>
                  <li>Les gros paquets sur les échéances proches comptent le plus : à l&apos;approche de l&apos;échéance, les couvertures des teneurs de marché peuvent « aimanter » le cours vers ces strikes.</li>
                </ul>
              </Explain>
            </section>
          </div>

          <div className="cols cols-2" style={{ marginTop: 6 }}>
            <section className="panel">
              <div className="panel-head">Sourire de volatilité
                <span className="right"><select className="field" value={exp?.exp || ""} onChange={(e) => setSelExp(e.target.value)} style={{ fontSize: 11 }}>
                  {data.expiries.map((e) => <option key={e.exp} value={e.exp}>{e.exp} ({e.days} j)</option>)}
                </select></span>
              </div>
              {smileOpt && <EChart option={smileOpt} height={260} />}
              <Explain id="opt-smile">
                <p>Coupe de la surface pour une seule échéance. On ne garde que les options <b>hors de la monnaie</b> (puts sous le cours, calls au-dessus), les plus liquides et les plus fiables.
                  Une courbe en forme de « sourire en coin » plus haute à gauche est la norme sur les actions depuis le krach de 1987.</p>
              </Explain>
            </section>
            <section className="panel">
              <div className="panel-head">Structure par terme &amp; mouvement attendu</div>
              {termOpt && <EChart option={termOpt} height={260} />}
              <Explain id="opt-term">
                <p><b>Ligne orange</b> : volatilité implicite à la monnaie pour chaque échéance. <b>Barres bleues</b> : mouvement attendu jusqu&apos;à cette échéance, calculé avec le prix du straddle (achat d&apos;un call + d&apos;un put au cours actuel) divisé par le cours.
                  Il y a environ 2 chances sur 3 que le cours reste dans cette fourchette, d&apos;après le prix des options (pas une prévision de direction).</p>
                <div className="live">Échéance la plus proche ({front ? shortDate(front.exp) : "—"}) : ±{pct(front?.expected_move_pct, 2)} soit ±{fmtPrice(front?.straddle)} {data.currency}.</div>
              </Explain>
            </section>
          </div>

          <div className="cols cols-2" style={{ marginTop: 6 }}>
            <section className="panel">
              <div className="panel-head">Exposition gamma des teneurs de marché (estimation) · ±10 % du cours</div>
              {gexOpt && <EChart option={gexOpt} height={260} />}
              <Explain id="opt-gex">
                <p>Les teneurs de marché (banques qui vendent les options) se couvrent en achetant ou vendant l&apos;action. Cette barre estime, par strike, combien de dollars ils devraient échanger si le cours bouge de 1 %.</p>
                <ul>
                  <li><b>Barres vertes (gamma positif)</b> : ils achètent quand ça baisse et vendent quand ça monte → le marché a tendance à se <b>calmer</b>.</li>
                  <li><b>Barres rouges (gamma négatif)</b> : ils vendent quand ça baisse et achètent quand ça monte → les mouvements peuvent <b>s&apos;amplifier</b>.</li>
                </ul>
                <div className="live">Total : {big(data.gex_total)} $ par 1 % ({data.gex_total >= 0 ? "gamma positif, régime plutôt amortisseur" : "gamma négatif, régime plutôt amplificateur"}). Niveau de bascule estimé : {data.gamma_flip ? fmtPrice(data.gamma_flip) : "aucun dans la zone"}.
                  Hypothèse : les teneurs de marché sont acheteurs des calls et vendeurs des puts du public, ce qui n&apos;est pas vérifiable avec des données publiques.</div>
              </Explain>
            </section>
            <section className="panel">
              <div className="panel-head">Échéances · put/call · max pain</div>
              <div style={{ maxHeight: 300, overflow: "auto" }}>
                <table className="data compact"><thead><tr><th>Échéance</th><th>Jours</th><th>Vol. ATM</th><th>Mouv. ±</th><th>Max pain</th><th>P/C vol.</th><th>P/C OI</th><th>Vol. calls</th><th>Vol. puts</th></tr></thead>
                  <tbody>{data.expiries.map((e) => (
                    <tr key={e.exp} className="clickable" onClick={() => setSelExp(e.exp)} style={e.exp === exp?.exp ? { outline: "1px solid var(--accent)" } : undefined}>
                      <td>{e.exp}</td><td>{e.days}</td><td>{pct(e.atm_iv)}</td><td>{pct(e.expected_move_pct, 2)}</td><td>{fmtPrice(e.max_pain)}</td>
                      <td className={(e.pcr_volume ?? 0) > 1 ? "down" : "up"}>{num(e.pcr_volume)}</td><td>{num(e.pcr_oi)}</td><td>{big(e.call_volume)}</td><td>{big(e.put_volume)}</td>
                    </tr>))}</tbody></table>
              </div>
              <Explain id="opt-table" title="Comment lire ce tableau">
                <p><b>Put/Call</b> : nombre de puts échangés pour 1 call. Au-dessus de 1, les acheteurs de protections dominent (prudence) ; nettement sous 0,7, l&apos;optimisme domine.
                  Les extrêmes sont souvent lus « à contre-courant » : trop de peur précède parfois un rebond.</p>
                <p><b>Max pain</b> : le cours d&apos;échéance auquel les acheteurs d&apos;options perdraient le plus. Certains traders pensent que le cours y est attiré à l&apos;échéance ; l&apos;effet est débattu et faible.</p>
              </Explain>
            </section>
          </div>

          <section className="panel" style={{ marginTop: 6 }}>
            <div className="panel-head">Flux d&apos;options inhabituel · {data.symbol}
              <span className="right" style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <div className="seg">{(["all", "call", "put"] as const).map((k) => <button key={k} className={flowKind === k ? "on" : ""} onClick={() => setFlowKind(k)}>{k === "all" ? "Tous" : k === "call" ? "Calls" : "Puts"}</button>)}</div>
              </span>
            </div>
            <div style={{ maxHeight: 420, overflow: "auto" }}>
              {flows.length === 0 ? <div className="empty">Aucun contrat inhabituel (volume &gt; open interest) dans l&apos;instantané actuel.</div> : (
                <table className="data compact"><thead><tr><th>Contrat</th><th>Type</th><th>Strike</th><th>Échéance</th><th>Écart / cours</th><th>Volume</th><th>Open int.</th><th>Vol/OI</th><th>Prime</th><th>Prix moy.</th><th>Côté estimé</th><th>Vol. impl.</th><th>Delta</th></tr></thead>
                  <tbody>{flows.map((f) => (
                    <tr key={f.contract}>
                      <td>{f.contract}</td>
                      <td className={f.kind === "call" ? "up" : "down"}>{f.kind === "call" ? "CALL" : "PUT"}</td>
                      <td>{fmtPrice(f.strike)}</td><td>{f.exp} <span className="dim">({f.days} j)</span></td>
                      <td className={tone(f.moneyness)}>{fmtChange(f.moneyness * 100)}</td>
                      <td>{big(f.volume)}</td><td>{big(f.oi)}</td><td>{f.vol_oi != null ? `${num(f.vol_oi, 1)}×` : "nouveau"}</td>
                      <td style={{ color: f.premium >= 1e6 ? "var(--accent)" : undefined, fontWeight: f.premium >= 1e6 ? 600 : undefined }}>{big(f.premium)} $</td>
                      <td>{fmtPrice(f.mid)}</td>
                      <td className={f.side === "achat" ? (f.kind === "call" ? "up" : "down") : f.side === "vente" ? "dim" : ""}>{f.side}</td>
                      <td>{pct(f.iv)}</td><td>{num(f.delta, 2)}</td>
                    </tr>))}</tbody></table>
              )}
            </div>
            <Explain id="opt-flow" title="Comment lire le flux d'options">
              <p>On repère les contrats dont le <b>volume du jour dépasse l&apos;open interest de la veille</b> : il s&apos;est échangé plus de contrats qu&apos;il n&apos;en existait, donc de nouvelles positions ont très probablement été ouvertes. C&apos;est ce que les traders appellent du « flux inhabituel ».</p>
              <ul>
                <li><b>Prime</b> = volume × prix moyen × 100 : l&apos;argent réellement engagé. Les lignes en orange dépassent 1 million de $ (souvent des institutionnels).</li>
                <li><b>Côté estimé</b> : si le dernier prix est au niveau de l&apos;ask, l&apos;acheteur était pressé (« achat ») ; au niveau du bid, c&apos;est plutôt une vente. Un call acheté agressivement = pari haussier ; un put acheté = protection ou pari baissier.</li>
                <li><b>Delta</b> ≈ probabilité que l&apos;option finisse dans la monnaie, et sensibilité au cours.</li>
              </ul>
              <div className="live">Limite : Yahoo donne un instantané différé et le volume cumulé de la journée, pas chaque transaction. Le vrai « tape » (heure, taille et prix de chaque ordre) est payant. Un gros volume peut aussi être une couverture ou un spread, pas un pari directionnel.</div>
            </Explain>
          </section>
        </>
      )}

      <section className="panel" style={{ marginTop: 6 }}>
        <div className="panel-head">Régime de volatilité · tous marchés<span className="right dim">{vol.data?.source}</span></div>
        {vol.error && !vol.data && <div className="notice err" style={{ margin: 8 }}>{vol.error}</div>}
        {vol.data && (
          <>
            <div className="kpis" style={{ padding: 6, marginBottom: 0 }}>
              {vol.data.items.map((i) => (
                <div className="kpi" key={i.symbol} title={i.desc}>
                  <div className="k-label">{i.name}</div>
                  <div className="k-val">{fmtPrice(i.price)}</div>
                  <div className="k-sub"><span className={tone(i.change_pct)}>{fmtChange(i.change_pct)}</span> · {i.desc}</div>
                </div>
              ))}
            </div>
            <div className="cols cols-2">
              <div>{vixOpt && <EChart option={vixOpt} height={220} />}</div>
              <div>{vixTermOpt && <EChart option={vixTermOpt} height={220} />}</div>
            </div>
            <Explain id="opt-vix">
              <p><b>À gauche</b> : le VIX sur 2 ans. Sous 15, le marché est serein ; au-dessus de 20, il est stressé ; au-dessus de 30, c&apos;est la panique (2020, 2022…).
                <b> À droite</b> : la structure par terme du VIX (9 jours → 6 mois). Normalement la courbe monte (« contango ») : on paie plus pour se couvrir longtemps. Quand elle s&apos;inverse (court terme plus cher, « backwardation »), le marché est en mode crise.</p>
              <div className="live">
                Maintenant : VIX {fmtPrice(vixQ?.price)}, plus élevé que {vol.data.vix_percentile_2y != null ? pct(vol.data.vix_percentile_2y, 0) : "—"} des séances des 2 dernières années.
                Ratio VIX 30 j / VIX 3 mois = {num(vol.data.term_ratio, 2)} {vol.data.term_ratio != null && (vol.data.term_ratio > 1 ? "→ courbe inversée : stress à court terme." : "→ courbe normale (contango).")}
                {" "}MOVE (taux), OVX (pétrole) et GVZ (or) se lisent de la même façon pour leurs marchés.
              </div>
            </Explain>
          </>
        )}
      </section>

      {data && <p className="foot-note" style={{ border: "none", paddingLeft: 0 }}>{data.notes.join(" ")} Taux sans risque utilisé : {pct(data.risk_free, 2)} ({data.risk_free_source}). Source : {data.source}. Pas un conseil en investissement.</p>}
    </div>
  );
}
