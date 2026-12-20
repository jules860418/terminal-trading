"use client";
import { useMemo } from "react";
import EChart, { ECH, baseAxis } from "@/components/EChart";
import Explain from "@/components/Explain";
import { fmtChange, fmtPrice, tone } from "@/lib/format";
import { alpha } from "@/lib/theme";

type Row = Record<string, number | string | null>;
export interface Upgrade { date: string; firm: string; to: string | null; from: string | null; action: string; action_label: string; pt_action: string; pt: number | null; pt_prior: number | null; symbol?: string }
export interface ConsResp {
  symbol: string; name: string; price: number; currency: string; as_of: string | null;
  recommendations: Row[]; score: number | null; price_targets: { current?: number; high?: number; low?: number; mean?: number; median?: number };
  upside_mean: number | null; earnings_estimate: Row[]; revenue_estimate: Row[]; earnings_history: Row[]; eps_trend: Row[]; eps_revisions: Row[]; growth: Row[];
  upgrades: Upgrade[]; summary: { ups_90d: number; downs_90d: number; pt_raises_90d: number; pt_cuts_90d: number; beats: number; misses: number; quarters: number };
  next_earnings: string | null; errors: string[]; source: string; generated_at: string;
}

const n = (v: unknown, d = 2) => (typeof v === "number" && isFinite(v) ? v.toLocaleString("fr-FR", { minimumFractionDigits: d, maximumFractionDigits: d }) : "—");
const bigN = (v: unknown) => {
  if (typeof v !== "number" || !isFinite(v)) return "—";
  const a = Math.abs(v);
  return a >= 1e9 ? `${n(v / 1e9, 2)} Md` : a >= 1e6 ? `${n(v / 1e6, 1)} M` : n(v, 2);
};
export const scoreLabel = (s: number | null) => s == null ? "—" : s <= 1.5 ? "Achat fort" : s <= 2.5 ? "Achat" : s <= 3.5 ? "Conserver" : s <= 4.5 ? "Vente" : "Vente forte";
const PERIOD: Record<string, string> = { "0m": "Ce mois", "-1m": "Il y a 1 mois", "-2m": "Il y a 2 mois", "-3m": "Il y a 3 mois" };

export function UpgradesTable({ items, showSymbol = false, max = 40 }: { items: Upgrade[]; showSymbol?: boolean; max?: number }) {
  return (
    <table className="data compact">
      <thead><tr><th>Date</th>{showSymbol && <th>Titre</th>}<th>Banque / broker</th><th>Avis</th><th>Note</th><th>Objectif de cours</th></tr></thead>
      <tbody>{items.slice(0, max).map((u, i) => {
        const ptCls = u.pt_action === "Raises" ? "up" : u.pt_action === "Lowers" ? "down" : "";
        return (
          <tr key={i}>
            <td>{new Date(u.date).toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit" })}</td>
            {showSymbol && <td><a href={`/consensus?symbol=${u.symbol}`} style={{ color: "var(--accent)" }}>{u.symbol}</a></td>}
            <td style={{ fontFamily: "var(--sans)" }}>{u.firm}</td>
            <td className={u.action === "up" ? "up" : u.action === "down" ? "down" : u.action === "init" ? "" : "dim"}>{u.action === "up" ? "▲ " : u.action === "down" ? "▼ " : ""}{u.action_label}</td>
            <td>{u.from && u.from !== u.to ? <><span className="dim">{u.from} → </span>{u.to}</> : u.to}</td>
            <td className={ptCls}>{u.pt ? <>{u.pt_prior && u.pt_prior !== u.pt ? <span className="dim">{fmtPrice(u.pt_prior)} → </span> : null}{fmtPrice(u.pt)}</> : "—"}</td>
          </tr>
        );
      })}</tbody>
    </table>
  );
}

/** Résumé compact (page News) : note moyenne, objectif de cours, derniers avis. */
export function ConsensusMini({ c }: { c: ConsResp }) {
  const pt = c.price_targets;
  return (
    <div className="panel-body" style={{ fontSize: 12 }}>
      <div className="kpis">
        <div className="kpi"><div className="k-label">Consensus</div><div className="k-val" style={{ fontSize: 15 }}>{scoreLabel(c.score)}</div><div className="k-sub">note {n(c.score, 2)} / 5 (1 = achat fort)</div></div>
        <div className="kpi"><div className="k-label">Objectif moyen</div><div className="k-val" style={{ fontSize: 15 }}>{fmtPrice(pt.mean)}</div><div className={"k-sub " + tone(c.upside_mean)}>{c.upside_mean != null ? fmtChange(c.upside_mean * 100) + " vs cours" : ""}</div></div>
        <div className="kpi"><div className="k-label">Avis 90 j</div><div className="k-val" style={{ fontSize: 15 }}><span className="up">▲{c.summary.ups_90d}</span> <span className="down">▼{c.summary.downs_90d}</span></div><div className="k-sub">objectifs : +{c.summary.pt_raises_90d} / −{c.summary.pt_cuts_90d}</div></div>
      </div>
      <UpgradesTable items={c.upgrades} max={8} />
    </div>
  );
}

export function ConsensusFull({ c }: { c: ConsResp }) {
  const pt = c.price_targets;
  const recOpt = useMemo(() => {
    const r = [...c.recommendations].reverse();
    if (!r.length) return null;
    const keys: [string, string, string][] = [["strongBuy", "Achat fort", ECH.up], ["buy", "Achat", alpha(ECH.up, 0.55)], ["hold", "Conserver", ECH.line], ["sell", "Vente", alpha(ECH.down, 0.6)], ["strongSell", "Vente forte", ECH.down]];
    return {
      grid: { left: 40, right: 12, top: 28, bottom: 28 }, legend: { textStyle: { color: ECH.text }, top: 0 }, tooltip: { trigger: "axis" },
      xAxis: { type: "category", data: r.map((x) => PERIOD[String(x.period)] || x.period), ...baseAxis },
      yAxis: { type: "value", name: "Analystes", ...baseAxis },
      series: keys.map(([k, l, col]) => ({ name: l, type: "bar", stack: "r", data: r.map((x) => x[k]), itemStyle: { color: col } })),
    };
  }, [c]);
  const ptOpt = useMemo(() => {
    if (!pt.low || !pt.high) return null;
    const pts = [["Plus bas", pt.low], ["Médian", pt.median], ["Moyen", pt.mean], ["Plus haut", pt.high]].filter((x) => x[1] != null) as [string, number][];
    return {
      grid: { left: 16, right: 16, top: 30, bottom: 30 },
      tooltip: { formatter: (p: { name: string; value: number[] }) => `${p.name} : ${fmtPrice(p.value[0])}` },
      xAxis: { type: "value", scale: true, ...baseAxis, min: Math.min(pt.low, c.price) * 0.95, max: Math.max(pt.high, c.price) * 1.05 },
      yAxis: { type: "category", data: [""], show: false },
      series: [
        { type: "scatter", symbolSize: 14, data: pts.map(([l, v]) => ({ name: l, value: [v, 0], itemStyle: { color: l === "Moyen" ? ECH.accent : ECH.teal }, label: { show: true, position: l === "Médian" || l === "Plus bas" ? "bottom" : "top", color: ECH.text, formatter: `${l}\n${fmtPrice(v)}` } })),
          markLine: { symbol: "none", lineStyle: { color: ECH.white, type: "dashed" }, label: { color: ECH.textMain, formatter: `Cours ${fmtPrice(c.price)}` }, data: [{ xAxis: c.price }] },
          markArea: { itemStyle: { color: alpha(ECH.accent, 0.08) }, data: [[{ xAxis: pt.low }, { xAxis: pt.high }]] } },
      ],
    };
  }, [c, pt]);
  const histOpt = useMemo(() => {
    const h = c.earnings_history.filter((x) => x.epsActual != null || x.epsEstimate != null);
    if (!h.length) return null;
    return {
      grid: { left: 44, right: 44, top: 28, bottom: 28 }, legend: { textStyle: { color: ECH.text }, top: 0 }, tooltip: { trigger: "axis" },
      xAxis: { type: "category", data: h.map((x) => String(x.quarter).slice(0, 7)), ...baseAxis },
      yAxis: [{ type: "value", name: "BPA", ...baseAxis }, { type: "value", name: "Surprise %", ...baseAxis, splitLine: { show: false } }],
      series: [
        { name: "BPA attendu", type: "scatter", symbolSize: 12, data: h.map((x) => x.epsEstimate), itemStyle: { color: "transparent", borderColor: ECH.white, borderWidth: 2 } },
        { name: "BPA publié", type: "scatter", symbolSize: 12, data: h.map((x) => ({ value: x.epsActual, itemStyle: { color: (Number(x.surprisePercent) || 0) >= 0 ? ECH.up : ECH.down } })) },
        { name: "Surprise %", type: "bar", yAxisIndex: 1, barWidth: 10, data: h.map((x) => (x.surprisePercent != null ? +(Number(x.surprisePercent) * 100).toFixed(1) : null)), itemStyle: { color: alpha(ECH.accent, 0.35) } },
      ],
    };
  }, [c]);
  const trendOpt = useMemo(() => {
    const t = c.eps_trend.filter((x) => x.period === "0y" || x.period === "+1y" || x.period === "0q");
    if (!t.length) return null;
    const cols: [string, string][] = [["90daysAgo", "−90 j"], ["60daysAgo", "−60 j"], ["30daysAgo", "−30 j"], ["7daysAgo", "−7 j"], ["current", "Auj."]];
    const colors = [ECH.accent, ECH.teal, ECH.violet];
    return {
      grid: { left: 48, right: 12, top: 28, bottom: 28 }, legend: { textStyle: { color: ECH.text }, top: 0 }, tooltip: { trigger: "axis" },
      xAxis: { type: "category", data: cols.map((x) => x[1]), ...baseAxis },
      yAxis: { type: "value", scale: true, name: "BPA estimé", ...baseAxis },
      series: t.map((r, i) => ({ name: String(r.period_label), type: "line", data: cols.map(([k]) => r[k]), lineStyle: { color: colors[i] }, itemStyle: { color: colors[i] } })),
    };
  }, [c]);

  const rev = c.eps_revisions.find((r) => r.period === "0y") || c.eps_revisions[0];
  return (
    <>
      <div className="kpis">
        <div className="kpi"><div className="k-label">Cours {c.symbol}</div><div className="k-val">{fmtPrice(c.price)}</div><div className="k-sub">{c.currency} · différé</div></div>
        <div className="kpi"><div className="k-label">Recommandation moyenne</div><div className="k-val">{scoreLabel(c.score)}</div><div className="k-sub">{n(c.score, 2)} / 5 (1 = achat fort, 5 = vente forte)</div></div>
        <div className="kpi"><div className="k-label">Objectif de cours moyen</div><div className="k-val">{fmtPrice(pt.mean)}</div><div className={"k-sub " + tone(c.upside_mean)}>{c.upside_mean != null ? fmtChange(c.upside_mean * 100) + " de potentiel selon les analystes" : ""}</div></div>
        <div className="kpi"><div className="k-label">Avis sur 90 jours</div><div className="k-val"><span className="up">▲ {c.summary.ups_90d}</span> <span className="down">▼ {c.summary.downs_90d}</span></div><div className="k-sub">objectifs relevés {c.summary.pt_raises_90d} · abaissés {c.summary.pt_cuts_90d}</div></div>
        <div className="kpi"><div className="k-label">Historique des surprises</div><div className="k-val">{c.summary.beats}/{c.summary.quarters}</div><div className="k-sub">trimestres au-dessus du consensus</div></div>
        <div className="kpi"><div className="k-label">Révisions BPA (exercice)</div><div className="k-val"><span className="up">+{n(rev?.upLast30days, 0)}</span> / <span className="down">−{n(rev?.downLast30days, 0)}</span></div><div className="k-sub">analystes en hausse / baisse sur 30 j</div></div>
        <div className="kpi"><div className="k-label">Prochains résultats</div><div className="k-val" style={{ fontSize: 15 }}>{c.next_earnings ? new Date(c.next_earnings + "T12:00:00Z").toLocaleDateString("fr-FR", { day: "numeric", month: "short", year: "numeric" }) : "—"}</div><div className="k-sub">date annoncée ou estimée</div></div>
      </div>

      <div className="cols cols-2">
        <section className="panel">
          <div className="panel-head">Recommandations des analystes · 4 derniers mois</div>
          {recOpt ? <EChart option={recOpt} height={240} /> : <div className="empty">Non disponible.</div>}
          <Explain id="cons-rec">
            <p>Nombre d&apos;analystes qui recommandent d&apos;acheter, de conserver ou de vendre, mois par mois. Ce qui compte surtout, c&apos;est <b>l&apos;évolution</b> : des analystes qui passent d&apos;« achat » à « conserver » est un signal de prudence.</p>
            <p>Attention : les recommandations « vente » sont rares (les banques ménagent leurs relations avec les entreprises). Une majorité « achat » est la norme, pas un signal en soi.</p>
          </Explain>
        </section>
        <section className="panel">
          <div className="panel-head">Objectifs de cours à 12 mois</div>
          {ptOpt ? <EChart option={ptOpt} height={240} /> : <div className="empty">Non disponible.</div>}
          <Explain id="cons-pt">
            <p>Chaque analyste publie le prix qu&apos;il juge atteignable dans 12 mois. La zone orange va de l&apos;objectif le plus bas au plus haut ; la ligne pointillée est le cours actuel.
              Un écart très large signifie que les analystes sont <b>en désaccord</b> : l&apos;incertitude est forte. Historiquement, les objectifs moyens sont souvent trop optimistes.</p>
          </Explain>
        </section>
      </div>

      <div className="cols cols-2" style={{ marginTop: 6 }}>
        <section className="panel">
          <div className="panel-head">Prévu vs réalisé · bénéfice par action (BPA)</div>
          {histOpt ? <EChart option={histOpt} height={240} /> : <div className="empty">Non disponible.</div>}
          <Explain id="cons-hist">
            <p>Cercle blanc = ce que les analystes attendaient ; point vert/rouge = ce que l&apos;entreprise a publié. Les barres donnent la surprise en %. Une entreprise qui bat régulièrement ses attentes inspire confiance, mais le marché finit par l&apos;anticiper : seule une surprise plus forte que d&apos;habitude fait vraiment bouger l&apos;action.</p>
          </Explain>
        </section>
        <section className="panel">
          <div className="panel-head">Évolution des prévisions de BPA (90 derniers jours)</div>
          {trendOpt ? <EChart option={trendOpt} height={240} /> : <div className="empty">Non disponible.</div>}
          <Explain id="cons-trend">
            <p>Comment la prévision moyenne a changé au cours des 3 derniers mois. Des <b>prévisions qui montent</b> (révisions en hausse) sont l&apos;un des signaux les plus suivis par les gérants : elles précèdent souvent la hausse de l&apos;action. Des prévisions qui baissent avant les résultats annoncent souvent une déception.</p>
          </Explain>
        </section>
      </div>

      <div className="cols cols-2" style={{ marginTop: 6 }}>
        <section className="panel">
          <div className="panel-head">Estimations du consensus</div>
          <table className="data compact">
            <thead><tr><th>Période</th><th>BPA moyen</th><th>Fourchette</th><th>Analystes</th><th>Croiss. BPA</th><th>CA moyen</th><th>Croiss. CA</th></tr></thead>
            <tbody>{c.earnings_estimate.map((e) => {
              const r = c.revenue_estimate.find((x) => x.period === e.period);
              return (
                <tr key={String(e.period)}>
                  <td>{e.period_label}</td><td><b>{n(e.avg)}</b></td><td className="dim">{n(e.low)} – {n(e.high)}</td><td>{n(e.numberOfAnalysts, 0)}</td>
                  <td className={tone(Number(e.growth))}>{e.growth != null ? fmtChange(Number(e.growth) * 100) : "—"}</td>
                  <td>{bigN(r?.avg)}</td><td className={tone(Number(r?.growth))}>{r?.growth != null ? fmtChange(Number(r.growth) * 100) : "—"}</td>
                </tr>
              );
            })}</tbody>
          </table>
          <Explain id="cons-est" title="Comment lire ce tableau">
            <p><b>BPA</b> = bénéfice par action ; <b>CA</b> = chiffre d&apos;affaires. La fourchette montre l&apos;écart entre l&apos;analyste le plus prudent et le plus optimiste. La croissance compare à la même période un an plus tôt. Ce sont des <b>prévisions</b>, pas des certitudes.</p>
          </Explain>
        </section>
        <section className="panel">
          <div className="panel-head">Avis des banques et brokers · 6 derniers mois</div>
          <div style={{ maxHeight: 330, overflow: "auto" }}>{c.upgrades.length ? <UpgradesTable items={c.upgrades} /> : <div className="empty">Aucun avis récent.</div>}</div>
          <Explain id="cons-ups" title="Comment lire les avis">
            <p><b>▲ Relèvement</b> / <b>▼ Abaissement</b> : l&apos;analyste change sa recommandation, c&apos;est ce qui fait le plus bouger une action le jour même. Un simple <b>maintien</b> avec un objectif de cours relevé reste un signal positif. « Overweight / Outperform » ≈ achat, « Equal-weight / Neutral / Hold » ≈ conserver, « Underweight / Underperform » ≈ vente.</p>
          </Explain>
        </section>
      </div>
      {c.errors.length > 0 && <p className="foot-note" style={{ border: "none", paddingLeft: 0 }}>Blocs manquants chez Yahoo : {c.errors.join(", ")}.</p>}
      <p className="foot-note" style={{ border: "none", paddingLeft: 0 }}>Source : {c.source}, consensus compilé à partir des analystes (données mises en cache 30 min). Les avis et objectifs sont des opinions, pas des certitudes ; ce n&apos;est pas un conseil en investissement.</p>
    </>
  );
}
