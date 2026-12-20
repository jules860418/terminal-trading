"use client";
import { useEffect, useMemo, useState } from "react";
import { api } from "@/lib/api";
import { num } from "@/lib/pct";
import Explain from "@/components/Explain";
import EChart, { ECH, baseAxis } from "@/components/EChart";
import { alpha } from "@/lib/theme";
import Sparkline from "@/components/Sparkline";

type Pt = [string, number];
interface Ind {
  id: string; label: string; group: string; freq: string; unit: string; chg: "bp" | "pt" | "rel"; desc: string; transform: string; source: string;
  error?: string; date?: string; value?: number; previous?: number | null; previous_date?: string | null; change?: number | null;
  year_ago?: number | null; change_1y?: number | null; fetched_at?: string; stale?: boolean; history?: Pt[];
  last_move?: { date: string; from: number | null; to: number } | null;
}
interface Dash { groups: string[]; indicators: Ind[]; recessions: [string, string][]; notes: Record<string, string>; source: string }
interface Curve {
  as_of: string; curves: { label: string; date: string; points: { id: string; label: string; years: number; value: number | null }[] }[];
  spreads: Record<string, Pt[]>; spread_latest: Record<string, { value: number; date: string }>;
  inversion: Record<string, { inverted: boolean; since?: string; last_inverted?: string | null }>; recessions: [string, string][];
  errors: { id: string; error: string }[]; source: string;
}
interface Rel {
  id: string | null; label: string; reading: string | null; caveat: string; n: number; start: string; end: string; corr: number | null; beta: number | null;
  window: number; rolling_corr: Pt[]; subperiods: { start: string; end: string; corr: number | null; n: number }[];
  levels: [string, number, number][]; scatter: [number, number, string][];
  a: { ref: string; label: string; unit: string; source: string }; b: { ref: string; label: string; unit: string; source: string };
}
interface Preset { id: string; label: string; a: string; b: string; reading: string }

const TABS = [{ k: "dash", l: "Tableau de bord" }, { k: "curve", l: "Courbe des taux" }, { k: "cb", l: "Banques centrales" }, { k: "rel", l: "Relations macro → marchés" }] as const;
type Tab = (typeof TABS)[number]["k"];

const fmtVal = (i: Pick<Ind, "unit">, v: number | null | undefined) => {
  if (v == null || !isFinite(v)) return "—";
  if (i.unit === "%") return `${num(v, 2)} %`;
  if (i.unit === "k") return `${v > 0 ? "+" : ""}${num(v, 0)} k`;
  if (i.unit === "n") return num(v, 0);
  if (i.unit === "M$") return `${num(v / 1e6, 2)} T$`;
  return num(v, 1);
};
const signed = (d: number, digits: number, unit: string) => {
  const r = Number(d.toFixed(digits));
  return `${r > 0 ? "+" : r < 0 ? "−" : ""}${num(Math.abs(r), digits)} ${unit}`;
};
const fmtChg = (i: Pick<Ind, "chg" | "unit">, d: number | null | undefined, base?: number | null) => {
  if (d == null || !isFinite(d)) return "—";
  if (i.chg === "bp") return signed(d * 100, 0, "pb");
  if (i.chg === "rel") return base ? signed((d / base) * 100, 1, "%") : "—";
  return i.unit === "k" ? signed(d, 0, "k") : signed(d, 2, "pt");
};
const cls = (d: number | null | undefined) => (d == null ? "dim" : d > 0 ? "up" : d < 0 ? "down" : "flat");
const period = (i: Ind) => {
  if (!i.date) return "";
  const d = new Date(i.date + "T00:00:00");
  if (i.freq === "M") return d.toLocaleDateString("fr-FR", { month: "long", year: "numeric" });
  if (i.freq === "Q") return `T${Math.floor(d.getMonth() / 3) + 1} ${d.getFullYear()}`;
  return d.toLocaleDateString("fr-FR");
};
const recArea = (rec: [string, string][], from?: string) => ({
  silent: true, itemStyle: { color: alpha(ECH.white, 0.06) },
  data: rec.filter((r) => !from || r[1] >= from).map((r) => [{ xAxis: r[0] < (from || "") ? from : r[0] }, { xAxis: r[1] }]),
});
const timeAxis = { type: "time", get axisLine() { return baseAxis.axisLine; }, get axisLabel() { return baseAxis.axisLabel; }, splitLine: { show: false } };

function Kpi({ l, v, sub, c }: { l: string; v: string; sub?: string; c?: string }) {
  return (
    <div style={{ background: "var(--panel)", border: "1px solid var(--line)", borderRadius: 6, padding: "8px 10px" }}>
      <div className="dim" style={{ fontSize: 10.5, textTransform: "uppercase", letterSpacing: ".06em" }}>{l}</div>
      <div className={c} style={{ fontFamily: "var(--mono)", fontSize: 15, marginTop: 2 }}>{v}</div>
      {sub && <div className="dim" style={{ fontSize: 10.5, marginTop: 2 }}>{sub}</div>}
    </div>
  );
}

function Err({ e }: { e: string | null }) { return e ? <div className="notice err" style={{ marginBottom: 12 }}>{e}</div> : null; }
const Loading = () => <div className="empty"><span className="spinner" /> Chargement des séries FRED…</div>;

/* ---------- Tableau de bord ---------- */
function Dashboard({ dash }: { dash: Dash }) {
  const [sel, setSel] = useState<string>("CPIAUCSL");
  const [years, setYears] = useState<number | null>(10);
  const [hist, setHist] = useState<Ind | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const meta = dash.indicators.find((i) => i.id === sel);
  useEffect(() => {
    setErr(null);
    api<{ series: Ind[] }>(`/api/macro/series?ids=${sel}${years ? `&years=${years}` : ""}`).then((r) => setHist(r.series[0])).catch((e) => setErr(e.message));
  }, [sel, years]);
  const option = useMemo(() => {
    if (!hist?.history?.length) return null;
    const from = hist.history[0][0];
    const isBar = hist.id === "PAYEMS" || hist.id === "A191RL1Q225SBEA";
    return {
      tooltip: { trigger: "axis", valueFormatter: (v: number) => fmtVal(hist, v) },
      grid: { left: 56, right: 18, top: 16, bottom: 52 },
      xAxis: timeAxis, yAxis: { type: "value", scale: !isBar, ...baseAxis },
      dataZoom: [{ type: "inside" }, { type: "slider", height: 18, bottom: 8, borderColor: ECH.line, textStyle: { color: ECH.text } }],
      series: [{
        name: hist.label, type: isBar ? "bar" : "line", showSymbol: false, color: ECH.accent, data: hist.history, barMaxWidth: 6,
        markArea: recArea(dash.recessions, from),
        markLine: hist.unit === "%" && hist.group === "Inflation" && hist.transform === "yoy"
          ? { symbol: "none", lineStyle: { color: ECH.text, type: "dashed" }, label: { color: ECH.text, formatter: "cible 2 %", position: "insideEndTop" }, data: [{ yAxis: 2 }] }
          : hist.unit === "pts" && hist.id.startsWith("GACD") ? { symbol: "none", lineStyle: { color: ECH.text, type: "dashed" }, label: { show: false }, data: [{ yAxis: 0 }] } : undefined,
      }],
    };
  }, [hist, dash.recessions]);

  return (
    <>
      {meta && (
        <div className="panel" style={{ marginBottom: 12 }}>
          <div className="panel-head">{meta.label} <span className="dim" style={{ textTransform: "none", letterSpacing: 0 }}>· {meta.id}</span>
            <span className="right"><div className="seg">{[2, 5, 10, 25, null].map((y) => <button key={String(y)} className={y === years ? "on" : ""} onClick={() => setYears(y)}>{y ? `${y}A` : "MAX"}</button>)}</div></span>
          </div>
          <Err e={err} />
          {option ? <EChart option={option} height={300} /> : !err && <Loading />}
          <Explain id="macro-ind"><p>Historique de l&apos;indicateur sélectionné (clique sur une tuile ci-dessous pour en changer). Les <b>zones grisées</b> sont les récessions américaines officielles : regarde comment l&apos;indicateur se comportait juste avant. Ce qui fait bouger les marchés, c&apos;est surtout la <b>tendance</b> et l&apos;écart avec ce qui était attendu (voir le calendrier ECO), plus que le niveau lui-même.</p></Explain>
          <div className="foot-note">{meta.desc} Zones grisées : récessions NBER. Source : {meta.source}.{meta.fetched_at && ` Chargé à ${new Date(meta.fetched_at).toLocaleTimeString("fr-FR")}.`}</div>
        </div>
      )}
      {dash.groups.map((g) => (
        <div key={g} style={{ marginBottom: 14 }}>
          <div className="nav-group" style={{ padding: "4px 2px 6px" }}>{g}</div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(240px, 1fr))", gap: 8 }}>
            {dash.indicators.filter((i) => i.group === g).map((i) => (
              <button key={i.id} onClick={() => setSel(i.id)} style={{ textAlign: "left", background: "var(--panel)", border: `1px solid ${i.id === sel ? "var(--accent)" : "var(--line)"}`, borderRadius: 6, padding: "8px 10px", cursor: "pointer", color: "var(--text)" }}>
                <div style={{ fontSize: 11.5, color: "var(--text-2)", minHeight: 30 }}>{i.label}</div>
                {i.error ? <div className="down" style={{ fontSize: 11 }}>Indisponible : {i.error}</div> : (
                  <>
                    <div style={{ display: "flex", alignItems: "flex-end", gap: 8 }}>
                      <div style={{ fontFamily: "var(--mono)", fontSize: 17 }}>{fmtVal(i, i.value)}</div>
                      <Sparkline data={(i.history || []).slice(-60).map((p) => p[1])} width={80} height={22} />
                    </div>
                    <div style={{ display: "flex", gap: 10, fontFamily: "var(--mono)", fontSize: 10.5, marginTop: 3 }}>
                      <span className={cls(i.change ? Number((i.chg === "bp" ? i.change * 100 : i.change).toFixed(2)) : i.change)} title={`vs ${i.previous_date}`}>{fmtChg(i, i.change, i.previous)}</span>
                      <span className={cls(i.change_1y)} title="sur 1 an">{fmtChg(i, i.change_1y, i.year_ago)} /1A</span>
                      <span className="dim" style={{ marginLeft: "auto" }}>{period(i)}{i.stale && <span className="badge stale" style={{ marginLeft: 4 }}>PÉRIMÉ</span>}</span>
                    </div>
                  </>
                )}
              </button>
            ))}
          </div>
        </div>
      ))}
      <div className="notice" style={{ marginTop: 6 }}>
        <b>PMI :</b> {dash.notes.pmi}<br /><b>Confiance :</b> {dash.notes.confidence}<br /><b>Dates :</b> {dash.notes.dates}
      </div>
    </>
  );
}

/* ---------- Courbe des taux ---------- */
const curveColors = () => [ECH.accent, ECH.blue, ECH.violet, ECH.text];
function YieldCurve() {
  const [c, setC] = useState<Curve | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { api<Curve>("/api/macro/curve").then(setC).catch((e) => setErr(e.message)); }, []);
  const curveOpt = useMemo(() => c && {
    tooltip: { trigger: "axis", valueFormatter: (v: number) => (v == null ? "—" : `${num(v, 2)} %`) },
    legend: { textStyle: { color: ECH.text }, bottom: 0 },
    grid: { left: 48, right: 18, top: 16, bottom: 40 },
    xAxis: { type: "category", data: c.curves[0].points.map((p) => p.label), ...baseAxis },
    yAxis: { type: "value", scale: true, ...baseAxis, axisLabel: { ...baseAxis.axisLabel, formatter: "{value} %" } },
    series: c.curves.map((cv, k) => ({ name: `${cv.label} (${cv.date})`, type: "line", color: curveColors()[k], symbolSize: 5, connectNulls: true,
      lineStyle: { width: k === 0 ? 2.4 : 1.4, type: k === 0 ? "solid" : "dashed" }, data: cv.points.map((p) => p.value) })),
  }, [c]);
  const spreadOpt = useMemo(() => c && {
    tooltip: { trigger: "axis", valueFormatter: (v: number) => `${num(v * 100, 0)} pb` },
    legend: { textStyle: { color: ECH.text }, top: 0 },
    grid: { left: 48, right: 18, top: 28, bottom: 52 },
    xAxis: timeAxis, yAxis: { type: "value", ...baseAxis, axisLabel: { ...baseAxis.axisLabel, formatter: "{value} %" } },
    dataZoom: [{ type: "inside", start: 70 }, { type: "slider", height: 18, bottom: 8, borderColor: ECH.line, textStyle: { color: ECH.text }, start: 70 }],
    series: [
      { name: "10 ans − 2 ans", type: "line", showSymbol: false, color: ECH.accent, data: c.spreads.T10Y2Y || [], markArea: recArea(c.recessions, (c.spreads.T10Y2Y || [])[0]?.[0]),
        markLine: { symbol: "none", lineStyle: { color: ECH.down, type: "dashed" }, label: { show: false }, data: [{ yAxis: 0 }] } },
      { name: "10 ans − 3 mois", type: "line", showSymbol: false, color: ECH.blue, data: c.spreads.T10Y3M || [] },
    ],
  }, [c]);
  if (err) return <Err e={err} />;
  if (!c) return <Loading />;
  const cur = c.curves[0].points;
  const inv = (id: string, l: string) => {
    const s = c.spread_latest[id]; const i = c.inversion[id];
    if (!s) return <Kpi l={l} v="—" />;
    return <Kpi l={l} v={`${num(s.value * 100, 0)} pb`} c={s.value < 0 ? "down" : "up"}
      sub={i?.inverted ? `Inversée depuis le ${new Date(i.since!).toLocaleDateString("fr-FR")}` : i?.last_inverted ? `Positive ; dernière inversion ${new Date(i.last_inverted).toLocaleDateString("fr-FR")}` : "Positive"} />;
  };
  return (
    <>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 8, marginBottom: 12 }}>
        {inv("T10Y2Y", "Pente 10 ans − 2 ans")}{inv("T10Y3M", "Pente 10 ans − 3 mois")}
        <Kpi l="Treasury 2 ans" v={fmtVal({ unit: "%" }, cur.find((p) => p.id === "DGS2")?.value)} />
        <Kpi l="Treasury 10 ans" v={fmtVal({ unit: "%" }, cur.find((p) => p.id === "DGS10")?.value)} sub={`Au ${new Date(c.as_of).toLocaleDateString("fr-FR")} (clôture)`} />
      </div>
      <div className="grid grid-2">
        <div className="panel"><div className="panel-head">Courbe des taux US (Treasuries, maturité constante)</div>{curveOpt && <EChart option={curveOpt} height={320} />}
          <Explain id="macro-curve"><p>Le taux auquel l&apos;État américain emprunte selon la durée (3 mois à gauche, 30 ans à droite). Normalement la courbe <b>monte</b> : prêter longtemps est plus risqué, donc mieux payé. Si les taux courts dépassent les taux longs (courbe <b>inversée</b>), le marché parie que la Fed devra baisser ses taux, souvent à cause d&apos;un ralentissement à venir. Les pointillés montrent la courbe il y a 1 mois et 1 an.</p></Explain></div>
        <div className="panel scroll-x"><div className="panel-head">Variations par maturité</div>
          <table className="data compact"><thead><tr><th>Maturité</th>{c.curves.map((cv) => <th key={cv.label} className="num">{cv.label}</th>)}<th className="num">Δ 1 mois</th><th className="num">Δ 1 an</th></tr></thead>
            <tbody>{cur.map((p, k) => {
              const v = (n: number) => c.curves[n]?.points[k]?.value;
              const d = (n: number) => (p.value != null && v(n) != null ? (p.value - v(n)!) * 100 : null);
              return <tr key={p.id}><td>{p.label}</td>{c.curves.map((cv, n) => <td key={n} className="num">{v(n) != null ? num(v(n)!, 2) : "—"}</td>)}
                <td className={"num " + cls(d(1) != null ? Math.round(d(1)!) : null)}>{d(1) != null ? signed(d(1)!, 0, "pb") : "—"}</td>
                <td className={"num " + cls(d(2) != null ? Math.round(d(2)!) : null)}>{d(2) != null ? signed(d(2)!, 0, "pb") : "—"}</td></tr>;
            })}</tbody></table>
        </div>
      </div>
      <div className="panel" style={{ marginTop: 12 }}><div className="panel-head">Pente de la courbe et récessions</div>{spreadOpt && <EChart option={spreadOpt} height={300} />}
        <Explain id="macro-spread"><p>L&apos;écart entre le taux à 10 ans et le taux à 2 ans (ou 3 mois). <b>Sous la ligne rouge (négatif)</b> = courbe inversée. Observe les zones grisées : presque chaque récession a été précédée d&apos;une inversion. Mais le délai varie beaucoup, et c&apos;est souvent quand la courbe se <b>ré-pentifie</b> (repasse au-dessus de 0) que la récession arrive.</p></Explain>
        <div className="foot-note">Une courbe inversée (écart négatif) a précédé les dernières récessions US, avec un délai très variable (6 à 24 mois) et au moins un faux signal ; ce n'est pas une prévision. Zones grisées : récessions NBER. Source : {c.source}.</div>
      </div>
      {c.errors.length > 0 && <div className="notice err" style={{ marginTop: 12 }}>Séries indisponibles : {c.errors.map((e) => e.id).join(", ")}</div>}
    </>
  );
}

/* ---------- Banques centrales ---------- */
function CentralBanks({ dash }: { dash: Dash }) {
  const [years, setYears] = useState(15);
  const [s, setS] = useState<Ind[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    api<{ series: Ind[] }>(`/api/macro/series?ids=DFEDTARU,DFEDTARL,ECBDFR,PCEPILFE,CP0000EZ19M086NEST,WALCL&years=${years}`).then((r) => setS(r.series)).catch((e) => setErr(e.message));
  }, [years]);
  const g = (id: string) => dash.indicators.find((i) => i.id === id);
  const up = g("DFEDTARU"), lo = g("DFEDTARL"), effr = g("EFFR"), dfr = g("ECBDFR"), mro = g("ECBMRRFR"), core = g("PCEPILFE"), hicp = g("CP0000EZ19M086NEST");
  const move = (i?: Ind) => i?.last_move ? `Dernière décision : ${new Date(i.last_move.date).toLocaleDateString("fr-FR")} (${fmtChg(i, i.last_move.to - (i.last_move.from ?? i.last_move.to))})` : undefined;
  const byId = (id: string) => s?.find((x) => x.id === id)?.history || [];
  const ratesOpt = useMemo(() => s && {
    tooltip: { trigger: "axis", valueFormatter: (v: number) => (v == null ? "—" : `${num(v, 2)} %`) },
    legend: { textStyle: { color: ECH.text }, top: 0 }, grid: { left: 48, right: 18, top: 30, bottom: 52 },
    xAxis: timeAxis, yAxis: { type: "value", ...baseAxis, axisLabel: { ...baseAxis.axisLabel, formatter: "{value} %" } },
    dataZoom: [{ type: "inside" }, { type: "slider", height: 18, bottom: 8, borderColor: ECH.line, textStyle: { color: ECH.text } }],
    series: [
      { name: "Fed : borne haute", type: "line", step: "end", showSymbol: false, color: ECH.accent, data: byId("DFEDTARU"), markArea: recArea(dash.recessions, byId("DFEDTARU")[0]?.[0]) },
      { name: "BCE : taux de dépôt", type: "line", step: "end", showSymbol: false, color: ECH.blue, data: byId("ECBDFR") },
      { name: "PCE sous-jacent US (a/a)", type: "line", showSymbol: false, color: ECH.violet, lineStyle: { type: "dashed", width: 1.2 }, data: byId("PCEPILFE") },
      { name: "IPCH zone euro (a/a)", type: "line", showSymbol: false, color: ECH.teal, lineStyle: { type: "dashed", width: 1.2 }, data: byId("CP0000EZ19M086NEST") },
    ],
  }, [s, dash.recessions]); // eslint-disable-line react-hooks/exhaustive-deps
  const bsOpt = useMemo(() => s && {
    tooltip: { trigger: "axis", valueFormatter: (v: number) => `${num(v / 1e6, 2)} T$` }, grid: { left: 56, right: 18, top: 16, bottom: 24 },
    xAxis: timeAxis, yAxis: { type: "value", scale: true, ...baseAxis, axisLabel: { ...baseAxis.axisLabel, formatter: (v: number) => `${num(v / 1e6, 1)} T$` } },
    series: [{ name: "Actif total de la Fed", type: "line", showSymbol: false, color: ECH.accent, areaStyle: { opacity: 0.08 }, data: byId("WALCL") }],
  }, [s]); // eslint-disable-line react-hooks/exhaustive-deps
  const realFed = up?.value != null && core?.value != null ? up.value - core.value : null;
  const realEcb = dfr?.value != null && hicp?.value != null ? dfr.value - hicp.value : null;
  return (
    <>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 8, marginBottom: 12 }}>
        <Kpi l="Fed : fourchette cible" v={lo?.value != null && up?.value != null ? `${num(lo.value, 2)} – ${num(up.value, 2)} %` : "—"} sub={move(up)} />
        <Kpi l="Fed Funds effectif" v={fmtVal({ unit: "%" }, effr?.value)} sub={effr?.date && `Au ${new Date(effr.date).toLocaleDateString("fr-FR")}`} />
        <Kpi l="BCE : taux de dépôt" v={fmtVal({ unit: "%" }, dfr?.value)} sub={move(dfr)} />
        <Kpi l="BCE : refinancement principal" v={fmtVal({ unit: "%" }, mro?.value)} sub={move(mro)} />
        <Kpi l="Taux réel Fed (calculé)" v={realFed != null ? `${num(realFed, 2)} %` : "—"} c={cls(realFed)} sub={`Borne haute − PCE sous-jacent (${core ? period(core) : "—"})`} />
        <Kpi l="Taux réel BCE (calculé)" v={realEcb != null ? `${num(realEcb, 2)} %` : "—"} c={cls(realEcb)} sub={`Dépôt − IPCH (${hicp ? period(hicp) : "—"})`} />
      </div>
      <Err e={err} />
      <div className="panel" style={{ marginBottom: 12 }}>
        <div className="panel-head">Taux directeurs et inflation <span className="right"><div className="seg">{[5, 10, 15, 25].map((y) => <button key={y} className={y === years ? "on" : ""} onClick={() => setYears(y)}>{y}A</button>)}</div></span></div>
        {ratesOpt ? <EChart option={ratesOpt} height={320} /> : !err && <Loading />}
        <Explain id="macro-rates"><p>Lignes pleines en escalier : les taux directeurs de la Fed (orange) et de la BCE (bleu). Pointillés : l&apos;inflation qu&apos;elles surveillent. Quand le taux directeur est <b>au-dessus</b> de l&apos;inflation, l&apos;argent coûte cher en termes réels : la politique freine l&apos;économie (et pèse souvent sur les actions de croissance). Quand il est en dessous, elle la stimule.</p></Explain>
        <div className="foot-note">Un taux réel positif signale une politique restrictive ; la Fed raisonne en PCE et la BCE en IPCH, avec une cible de 2 % chacune. Le « taux réel » affiché est un calcul simple (taux directeur − dernière inflation publiée), pas une mesure officielle. La borne haute de la Fed n'existe que depuis décembre 2008.</div>
      </div>
      <div className="panel"><div className="panel-head">Bilan de la Fed (QE / QT)</div>{bsOpt ? <EChart option={bsOpt} height={240} /> : !err && <Loading />}
        <Explain id="macro-bs"><p>Le total des titres que détient la Fed. Quand il <b>monte</b> (QE, « assouplissement quantitatif »), la Fed crée de la monnaie pour acheter des obligations : plus de liquidités, souvent favorable aux actions et aux cryptos. Quand il <b>baisse</b> (QT), elle retire ces liquidités du système.</p></Explain>
        <div className="foot-note">Série hebdomadaire WALCL (H.4.1). Les décisions de la Banque d'Angleterre et de la Banque du Japon ne sont pas incluses : leurs taux ne sont pas publiés de façon fiable sur les sources gratuites utilisées ici.</div>
      </div>
    </>
  );
}

/* ---------- Relations ---------- */
function Relations() {
  const [presets, setPresets] = useState<Preset[]>([]);
  const [id, setId] = useState("dgs10_spx");
  const [years, setYears] = useState(20);
  const [win, setWin] = useState(36);
  const [r, setR] = useState<Rel | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  useEffect(() => { api<{ relations: Preset[] }>("/api/macro/relations").then((d) => setPresets(d.relations)).catch(() => {}); }, []);
  useEffect(() => {
    setLoading(true); setErr(null);
    api<Rel>(`/api/macro/relation?id=${id}&years=${years}&window=${win}`).then(setR).catch((e) => { setErr(e.message); setR(null); }).finally(() => setLoading(false));
  }, [id, years, win]);
  const lvlOpt = useMemo(() => r && {
    tooltip: { trigger: "axis" }, legend: { textStyle: { color: ECH.text }, top: 0 }, grid: { left: 52, right: 56, top: 30, bottom: 24 },
    xAxis: timeAxis, yAxis: [{ type: "value", scale: true, ...baseAxis }, { type: "value", scale: true, ...baseAxis, splitLine: { show: false } }],
    series: [
      { name: r.a.label, type: "line", showSymbol: false, color: ECH.accent, data: r.levels.map((l) => [l[0], l[1]]) },
      { name: r.b.label, type: "line", showSymbol: false, color: ECH.blue, yAxisIndex: 1, data: r.levels.map((l) => [l[0], l[2]]) },
    ],
  }, [r]);
  const rollOpt = useMemo(() => r && {
    tooltip: { trigger: "axis", valueFormatter: (v: number) => num(v, 2) }, grid: { left: 44, right: 18, top: 16, bottom: 24 },
    xAxis: timeAxis, yAxis: { type: "value", min: -1, max: 1, ...baseAxis },
    series: [{ name: `Corrélation glissante ${r.window} mois`, type: "line", showSymbol: false, color: ECH.violet, areaStyle: { opacity: 0.1 }, data: r.rolling_corr,
      markLine: { symbol: "none", lineStyle: { color: ECH.text, type: "dashed" }, label: { show: false }, data: [{ yAxis: 0 }] } }],
  }, [r]);
  const scatOpt = useMemo(() => {
    if (!r) return null;
    const xs = r.scatter.map((p) => p[0]); const lo = Math.min(...xs), hi = Math.max(...xs);
    const my = r.scatter.reduce((a, p) => a + p[1], 0) / r.scatter.length, mx = xs.reduce((a, x) => a + x, 0) / xs.length;
    const fit = r.beta != null ? [[lo, my + r.beta * (lo - mx)], [hi, my + r.beta * (hi - mx)]] : [];
    return {
      tooltip: { formatter: (p: { value: [number, number, string] }) => `${p.value[2]}<br/>A : ${num(p.value[0], 2)}<br/>B : ${num(p.value[1], 2)}` },
      grid: { left: 48, right: 18, top: 16, bottom: 40 },
      xAxis: { type: "value", scale: true, name: r.a.unit, nameLocation: "middle", nameGap: 26, nameTextStyle: { color: ECH.text }, ...baseAxis },
      yAxis: { type: "value", scale: true, ...baseAxis },
      series: [{ type: "scatter", symbolSize: 4, color: alpha(ECH.blue, 0.55), data: r.scatter },
               { type: "line", showSymbol: false, color: ECH.accent, data: fit, tooltip: { show: false } }],
    };
  }, [r]);
  const preset = presets.find((p) => p.id === id);
  return (
    <>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 10 }}>
        {presets.map((p) => <button key={p.id} className={"btn" + (p.id === id ? " on" : "")} onClick={() => setId(p.id)}>{p.label}</button>)}
      </div>
      <div style={{ display: "flex", gap: 16, alignItems: "center", marginBottom: 12, color: "var(--text-2)", fontSize: 12 }}>
        <span>Historique <div className="seg">{[10, 20, 30].map((y) => <button key={y} className={y === years ? "on" : ""} onClick={() => setYears(y)}>{y}A</button>)}</div></span>
        <span>Fenêtre glissante <div className="seg">{[24, 36, 60].map((w) => <button key={w} className={w === win ? "on" : ""} onClick={() => setWin(w)}>{w} mois</button>)}</div></span>
        {loading && <span className="spinner" />}
      </div>
      <Err e={err} />
      {preset && <div className="notice" style={{ marginBottom: 12 }}><b>Mécanisme attendu :</b> {preset.reading}</div>}
      {r && (
        <>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 8, marginBottom: 12 }}>
            <Kpi l="Corrélation (mensuelle)" v={r.corr != null ? num(r.corr, 2) : "—"} c={cls(r.corr)} sub={`${r.n} mois, ${r.start.slice(0, 7)} → ${r.end.slice(0, 7)}`} />
            <Kpi l="Bêta de B sur A" v={r.beta != null ? num(r.beta, 2) : "—"} sub={`${r.b.unit} par unité de A`} />
            {r.subperiods.map((sp) => <Kpi key={sp.start} l={`${sp.start.slice(0, 4)} – ${sp.end.slice(0, 4)}`} v={sp.corr != null ? num(sp.corr, 2) : "—"} c={cls(sp.corr)} sub={`corrélation, ${sp.n} mois`} />)}
          </div>
          <div className="grid grid-2">
            <div className="panel"><div className="panel-head">Niveaux (fin de mois)</div>{lvlOpt && <EChart option={lvlOpt} height={280} />}</div>
            <div className="panel"><div className="panel-head">Corrélation glissante</div>{rollOpt && <EChart option={rollOpt} height={280} />}
              <Explain id="macro-roll"><p>La corrélation mesure si A et B bougent ensemble (+1), en sens inverse (−1) ou sans lien (0), sur une fenêtre glissante. Si la courbe change souvent de signe, la relation n&apos;est <b>pas stable</b> : méfiance avant d&apos;en faire une règle.</p></Explain></div>
          </div>
          <div className="panel" style={{ marginTop: 12 }}><div className="panel-head">Variations mensuelles : A ({r.a.unit}) vs B ({r.b.unit})</div>{scatOpt && <EChart option={scatOpt} height={300} />}
            <Explain id="macro-scat"><p>Chaque point est un mois : sa variation de A (horizontal) et de B (vertical). La droite orange résume la tendance (bêta). Un nuage très dispersé autour de la droite veut dire que A n&apos;explique qu&apos;une petite partie des mouvements de B.</p></Explain>
            <div className="foot-note">{r.caveat} Sources : A = {r.a.source}, B = {r.b.source}. Les cours Yahoo des contrats à terme (or, pétrole) sont des contrats glissants : les changements d'échéance ajoutent du bruit.</div>
          </div>
        </>
      )}
    </>
  );
}

export default function Macro() {
  const [tab, setTab] = useState<Tab>("dash");
  const [dash, setDash] = useState<Dash | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { api<Dash>("/api/macro/dashboard").then(setDash).catch((e) => setErr(e.message)); }, []);
  const failed = dash?.indicators.filter((i) => i.error).length || 0;
  return (
    <div>
      <div className="page-head">
        <h1>Macroéconomie</h1><span className="sub">Publications officielles via FRED · mise à jour à chaque publication (cache 6 h)</span>
        <span className="right"><span className="badge eod">PUBLICATION OFFICIELLE</span>{failed > 0 && <span className="badge unavailable">{failed} SÉRIE(S) INDISPONIBLE(S)</span>}</span>
      </div>
      <div className="seg" style={{ marginBottom: 12 }}>{TABS.map((t) => <button key={t.k} className={t.k === tab ? "on" : ""} onClick={() => setTab(t.k)}>{t.l}</button>)}</div>
      <Err e={err} />
      {tab === "dash" && (dash ? <Dashboard dash={dash} /> : !err && <Loading />)}
      {tab === "curve" && <YieldCurve />}
      {tab === "cb" && (dash ? <CentralBanks dash={dash} /> : !err && <Loading />)}
      {tab === "rel" && <Relations />}
    </div>
  );
}
