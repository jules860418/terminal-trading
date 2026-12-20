"use client";
import { useMemo, useState } from "react";
import Link from "next/link";
import { usePolling } from "@/lib/usePolling";
import EChart, { ECH, baseAxis } from "@/components/EChart";
import Explain from "@/components/Explain";
import RefreshInfo from "@/components/RefreshInfo";
import { alpha } from "@/lib/theme";

interface Reaction { asset: string; dir: string; note: string }
interface Kind { key: string; label: string; importance: number; category: string; explain: string; above: Reaction[]; below: Reaction[]; note: string }
interface Ev {
  time: string; region: string; region_label: string; title: string; kind: Kind | null; importance: number; source: string;
  period: string | null; actual: number | string | null; forecast: number | string | null; previous: number | string | null; revised: number | null;
  surprise: { diff: number; direction: "above" | "below" | "inline" } | null;
  implied?: { move_to_pct: number | null; day_move_pct: number | null; atm_iv: number | null };
}
interface EcoResp { events: Ev[]; generated_at: string; warnings: string[]; implied_moves: Record<string, { move_to_pct: number | null; day_move_pct: number | null }>; regions: Record<string, string>; notes: string[] }
interface Earn { symbol: string; company: string; market_cap: number | null; event: string | null; time: string; timing: string; eps_estimate: number | null; eps_reported: number | null; surprise_pct: number | null }
interface EarnResp { items: Earn[]; notes: string[]; source: string }

const PARIS = "Europe/Paris";
const dayKey = (iso: string) => new Date(iso).toLocaleDateString("fr-CA", { timeZone: PARIS }); // AAAA-MM-JJ
const dayLabel = (k: string) => new Date(k + "T12:00:00Z").toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" });
const hm = (iso: string) => new Date(iso).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: PARIS });
const val = (v: number | string | null | undefined) => (v == null || v === "" ? "—" : typeof v === "number" ? v.toLocaleString("fr-FR", { maximumFractionDigits: 3 }) : v);
const pct = (v: number | null | undefined, d = 2) => (v == null ? "—" : `${(v * 100).toLocaleString("fr-FR", { minimumFractionDigits: d, maximumFractionDigits: d })} %`);
const big = (v: number | null) => (v == null ? "—" : v >= 1e12 ? `${(v / 1e12).toFixed(2)} T$` : `${(v / 1e9).toFixed(0)} Md$`);
const DEFAULT_REGIONS = ["US", "EU", "DE", "FR", "GB", "JP", "CN"];
const dirClass = (d: string) => (d === "↑" ? "up" : d === "↓" ? "down" : "muted");

function Stars({ n }: { n: number }) {
  return <span className={`imp imp-${n}`} title={["", "Importance faible", "Importance moyenne", "Importance forte"][n]}>{"●".repeat(n)}{"○".repeat(3 - n)}</span>;
}

function Reactions({ k, highlight }: { k: Kind; highlight?: "above" | "below" | "inline" | null }) {
  const box = (which: "above" | "below", title: string, list: Reaction[]) => (
    <div className="react-box" style={highlight === which ? { borderColor: "var(--accent)", boxShadow: "0 0 0 1px var(--accent) inset" } : undefined}>
      <h4 className={which === "above" ? "up" : "down"}>{title}{highlight === which && " · C'EST LE CAS"}</h4>
      {list.length === 0 ? <div className="dim">—</div> : list.map((r) => (
        <div key={r.asset} style={{ display: "flex", gap: 6 }}>
          <span className={dirClass(r.dir)} style={{ fontFamily: "var(--mono)", width: 14 }}>{r.dir}</span>
          <span><b style={{ color: "var(--text)" }}>{r.asset}</b>{r.note && <span className="dim"> : {r.note}</span>}</span>
        </div>
      ))}
    </div>
  );
  return (
    <div className="react-grid">
      {box("above", "Si le chiffre sort AU-DESSUS du consensus", k.above)}
      {box("below", "Si le chiffre sort EN DESSOUS du consensus", k.below)}
    </div>
  );
}

function Economic() {
  const { data, error, loading, updatedAt, reload, stale } = usePolling<EcoResp>("/api/calendar/economic?back=7&ahead=28", 10 * 60_000);
  const [minImp, setMinImp] = useState(2);
  const [regions, setRegions] = useState<string[]>(DEFAULT_REGIONS);
  const [showPast, setShowPast] = useState(true);
  const [sel, setSel] = useState<Ev | null>(null);
  const now = Date.now();
  const todayKey = dayKey(new Date().toISOString());

  const events = useMemo(() => (data?.events || []).filter((e) =>
    e.importance >= minImp && regions.includes(e.region) && (showPast || new Date(e.time).getTime() >= now - 3 * 3600_000)), [data, minImp, regions, showPast, now]);
  const byDay = useMemo(() => {
    const m = new Map<string, Ev[]>();
    events.forEach((e) => { const k = dayKey(e.time); m.set(k, [...(m.get(k) || []), e]); });
    return [...m.entries()];
  }, [events]);
  const next = (data?.events || []).find((e) => e.importance >= 3 && new Date(e.time).getTime() > now && regions.includes(e.region));
  const shown = sel || next || null;

  const movesOpt = useMemo(() => {
    if (!data) return null;
    const days = Object.entries(data.implied_moves).slice(0, 12);
    if (!days.length) return null;
    const highByDay = new Map<string, string[]>();
    data.events.filter((e) => e.region === "US" && e.importance >= 3).forEach((e) => {
      const k = new Date(e.time).toISOString().slice(0, 10);
      highByDay.set(k, [...(highByDay.get(k) || []), e.kind?.label || e.title]);
    });
    return {
      grid: { left: 48, right: 48, top: 28, bottom: 52 },
      legend: { textStyle: { color: ECH.text }, top: 0 },
      tooltip: { trigger: "axis", formatter: (ps: { axisValue: string; seriesName: string; value: number | null }[]) => {
        const d = ps[0]?.axisValue; const ev = highByDay.get(d) || [];
        return `<b>${d}</b><br/>` + ps.map((p) => `${p.seriesName} : ${p.value == null ? "—" : "±" + p.value.toFixed(2) + " %"}`).join("<br/>") + (ev.length ? `<br/><br/>Annonces majeures US :<br/>• ${[...new Set(ev)].join("<br/>• ")}` : "");
      } },
      xAxis: { type: "category", data: days.map(([d]) => d), ...baseAxis, axisLabel: { ...baseAxis.axisLabel, formatter: (d: string) => `${d.slice(8)}/${d.slice(5, 7)}${highByDay.has(d) ? " ●" : ""}` } },
      yAxis: [{ type: "value", name: "Jour ±%", ...baseAxis }, { type: "value", name: "Cumul ±%", ...baseAxis, splitLine: { show: false } }],
      series: [
        { name: "Mouvement propre à la journée", type: "bar", data: days.map(([d, m]) => ({ value: m.day_move_pct != null ? +(m.day_move_pct * 100).toFixed(2) : null, itemStyle: { color: highByDay.has(d) ? ECH.accent : alpha(ECH.accent, 0.45) } })) },
        { name: "Mouvement cumulé jusqu'à cette date", type: "line", yAxisIndex: 1, data: days.map(([, m]) => (m.move_to_pct != null ? +(m.move_to_pct * 100).toFixed(2) : null)), lineStyle: { color: ECH.teal }, itemStyle: { color: ECH.teal } },
      ],
    };
  }, [data]);

  const toggleRegion = (r: string) => setRegions((rs) => (rs.includes(r) ? rs.filter((x) => x !== r) : [...rs, r]));

  return (
    <>
      <div className="page-head">
        <h1>Calendrier économique</h1><span className="sub">ECO · annonces à venir, consensus, réalisé et réactions potentielles · heure de Paris</span>
        <RefreshInfo updatedAt={updatedAt} loading={loading} stale={stale} error={error} onReload={reload} />
      </div>
      {error && !data && <div className="notice err">{error}</div>}
      {data?.warnings.map((w) => <div key={w} className="notice" style={{ marginBottom: 6 }}>{w}</div>)}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 8 }}>
        <div className="seg">{[3, 2, 1].map((n) => <button key={n} className={minImp === n ? "on" : ""} onClick={() => setMinImp(n)}>{n === 3 ? "●●● forte" : n === 2 ? "●● moyenne +" : "Toutes"}</button>)}</div>
        <div className="seg">{Object.entries(data?.regions || {}).filter(([k]) => ["US", "EU", "DE", "FR", "GB", "IT", "ES", "JP", "CN", "CH", "CA", "AU"].includes(k)).map(([k, l]) => (
          <button key={k} className={regions.includes(k) ? "on" : ""} onClick={() => toggleRegion(k)} title={l}>{k}</button>))}</div>
        <button className={"btn" + (showPast ? " on" : "")} onClick={() => setShowPast(!showPast)}>Afficher les annonces passées</button>
      </div>
      {!data && !error && <div className="empty"><span className="spinner" /> Chargement du calendrier…</div>}
      {data && (
        <>
          <div className="kpis">
            <div className="kpi"><div className="k-label">Prochaine annonce majeure</div><div className="k-val" style={{ fontSize: 14 }}>{next ? (next.kind?.label || next.title) : "—"}</div><div className="k-sub">{next ? `${next.region_label} · ${dayLabel(dayKey(next.time))} ${hm(next.time)}` : ""}</div></div>
            <div className="kpi"><div className="k-label">Annonces ●●● (7 j)</div><div className="k-val">{data.events.filter((e) => e.importance >= 3 && regions.includes(e.region) && new Date(e.time).getTime() > now && new Date(e.time).getTime() < now + 7 * 86400_000).length}</div><div className="k-sub">zones sélectionnées</div></div>
            <div className="kpi"><div className="k-label">S&amp;P 500 : mouvement implicite 1 sem.</div><div className="k-val">±{pct(Object.values(data.implied_moves)[3]?.move_to_pct ?? null)}</div><div className="k-sub">options SPY, cumul ~4 séances</div></div>
            <div className="kpi"><div className="k-label">Surprises cette semaine</div><div className="k-val">{data.events.filter((e) => e.surprise && e.surprise.direction !== "inline").length}</div><div className="k-sub">réalisé ≠ consensus</div></div>
          </div>
          <div className="cols cols-2">
            <section className="panel">
              <div className="panel-head">Ce que les options anticipent · S&amp;P 500 (SPY)</div>
              {movesOpt ? <EChart option={movesOpt} height={250} /> : <div className="empty">Mouvements implicites indisponibles.</div>}
              <Explain id="cal-moves">
                <p>Les options sur le S&amp;P 500 expirent presque chaque jour. En comparant le prix de deux échéances qui se suivent, on isole <b>l&apos;agitation que le marché attend pour une journée précise</b> (barres). Une barre plus haute que ses voisines signale un jour à risque, souvent celui d&apos;une annonce (● sous la date = annonce majeure aux États-Unis).</p>
                <p>La ligne turquoise donne le mouvement total attendu d&apos;ici chaque date. Exemple : ±2 % signifie que le marché des options « paie » pour une variation d&apos;environ 2 % dans un sens ou dans l&apos;autre. Ce n&apos;est pas une direction.</p>
              </Explain>
            </section>
            <section className="panel">
              <div className="panel-head">Fiche annonce {shown && <span className="right dim">{shown.region_label} · {dayLabel(dayKey(shown.time))} {hm(shown.time)}</span>}</div>
              {!shown && <div className="empty">Clique sur une annonce dans le tableau.</div>}
              {shown && (
                <div className="panel-body" style={{ lineHeight: 1.55 }}>
                  <div style={{ display: "flex", gap: 8, alignItems: "baseline", flexWrap: "wrap" }}>
                    <Stars n={shown.importance} /><b style={{ fontSize: 14, color: "var(--accent)" }}>{shown.kind?.label || shown.title}</b><span className="dim">{shown.title}{shown.period ? ` · période ${shown.period}` : ""}</span>
                  </div>
                  <div className="kpis" style={{ marginTop: 6 }}>
                    <div className="kpi"><div className="k-label">Consensus (prévu)</div><div className="k-val">{val(shown.forecast)}</div></div>
                    <div className="kpi"><div className="k-label">Réalisé</div><div className={"k-val " + (shown.surprise ? (shown.surprise.direction === "above" ? "up" : shown.surprise.direction === "below" ? "down" : "") : "")}>{val(shown.actual)}</div></div>
                    <div className="kpi"><div className="k-label">Précédent</div><div className="k-val">{val(shown.previous)}</div></div>
                    {shown.implied && <div className="kpi"><div className="k-label">Options S&amp;P ce jour</div><div className="k-val">±{pct(shown.implied.day_move_pct ?? shown.implied.move_to_pct)}</div></div>}
                  </div>
                  {shown.kind ? (
                    <>
                      <p style={{ margin: "6px 0" }}>{shown.kind.explain}</p>
                      <Reactions k={shown.kind} highlight={shown.surprise?.direction} />
                      {shown.kind.note && <p className="dim" style={{ fontSize: 11 }}>{shown.kind.note}</p>}
                      {shown.surprise && <div className="explain"><div className="explain-body" style={{ paddingTop: 8 }}><div className="live">
                        Réalisé {val(shown.actual)} contre {val(shown.forecast)} attendu : {shown.surprise.direction === "above" ? "au-dessus du consensus" : shown.surprise.direction === "below" ? "en dessous du consensus" : "conforme au consensus (réaction limitée en général)"}.
                        Vérifie la réaction réelle sur le <Link href="/chart?symbol=SPY" style={{ color: "var(--accent)" }}>graphique SPY</Link>.</div></div></div>}
                    </>
                  ) : <p className="dim">Pas de fiche détaillée pour ce type d&apos;annonce (importance faible).</p>}
                  <p className="dim" style={{ fontSize: 10.5 }}>Source : {shown.source}. Réactions typiques historiques, pas des prévisions.</p>
                </div>
              )}
            </section>
          </div>
          <section className="panel" style={{ marginTop: 6 }}>
            <div className="panel-head">Agenda · {events.length} annonces</div>
            <div style={{ maxHeight: 640, overflow: "auto" }}>
              <table className="data compact">
                <thead><tr><th>Heure</th><th>Zone</th><th>Imp.</th><th style={{ textAlign: "left" }}>Annonce</th><th>Période</th><th>Réalisé</th><th>Consensus</th><th>Précédent</th><th>Surprise</th><th>Options S&amp;P</th></tr></thead>
                <tbody>
                  {byDay.map(([k, list]) => [
                    <tr key={k} className="day-row"><td colSpan={10}>{dayLabel(k)}{k === todayKey ? " · aujourd'hui" : ""}</td></tr>,
                    ...list.map((e, i) => (
                      <tr key={k + i} className={"clickable" + (k === todayKey ? " today-row" : "")} onClick={() => setSel(e)} style={{ opacity: new Date(e.time).getTime() < now ? 0.75 : 1, outline: sel === e ? "1px solid var(--accent)" : undefined }}>
                        <td>{hm(e.time)}</td><td title={e.region_label}>{e.region}</td><td><Stars n={e.importance} /></td>
                        <td style={{ whiteSpace: "normal", fontFamily: "var(--sans)", textAlign: "left" }}><span style={{ color: "var(--text)" }}>{e.kind?.label || e.title}</span>{e.kind && <span className="dim"> · {e.title}</span>}</td>
                        <td>{e.period || ""}</td>
                        <td className={e.surprise ? (e.surprise.direction === "above" ? "up" : e.surprise.direction === "below" ? "down" : "") : ""}><b>{val(e.actual)}</b></td>
                        <td>{val(e.forecast)}</td><td className="dim">{val(e.previous)}</td>
                        <td>{e.surprise ? (e.surprise.direction === "above" ? <span className="up">▲ au-dessus</span> : e.surprise.direction === "below" ? <span className="down">▼ en dessous</span> : "= conforme") : ""}</td>
                        <td>{e.implied ? `±${pct(e.implied.day_move_pct ?? e.implied.move_to_pct)}` : ""}</td>
                      </tr>
                    )),
                  ])}
                </tbody>
              </table>
            </div>
            <Explain id="cal-table" title="Comment lire le calendrier">
              <p>Les marchés ne réagissent pas au chiffre lui-même mais à <b>l&apos;écart avec le consensus</b> (la moyenne des prévisions des économistes). Un chiffre « mauvais » mais meilleur que prévu peut faire monter la Bourse.</p>
              <ul>
                <li><b>●●●</b> : annonces qui font régulièrement bouger tous les marchés (inflation, emploi, banques centrales). <b>●●</b> : effet surtout si la surprise est forte.</li>
                <li><b>Surprise</b> : ▲ réalisé au-dessus du consensus, ▼ en dessous. Clique sur une ligne pour voir la réaction typique des actions, des taux, du dollar et de l&apos;or.</li>
                <li><b>Options S&amp;P</b> : mouvement que le marché des options anticipe pour cette journée (voir graphique ci-dessus).</li>
              </ul>
              <div className="live">{data.notes.join(" ")}</div>
            </Explain>
          </section>
        </>
      )}
    </>
  );
}

function Earnings() {
  const { data, error, loading, updatedAt, reload, stale } = usePolling<EarnResp>("/api/calendar/earnings?back=5&ahead=21&min_cap=10000000000", 15 * 60_000);
  const byDay = useMemo(() => {
    const m = new Map<string, Earn[]>();
    (data?.items || []).forEach((e) => { const k = e.time.slice(0, 10); m.set(k, [...(m.get(k) || []), e]); });
    return [...m.entries()];
  }, [data]);
  const reported = (data?.items || []).filter((e) => e.surprise_pct != null).sort((a, b) => (b.market_cap || 0) - (a.market_cap || 0)).slice(0, 20);
  const opt = useMemo(() => reported.length ? {
    grid: { left: 60, right: 16, top: 12, bottom: 40 },
    tooltip: { trigger: "axis", valueFormatter: (v: number) => `${v.toFixed(1)} %` },
    xAxis: { type: "category", data: reported.map((r) => r.symbol), ...baseAxis, axisLabel: { ...baseAxis.axisLabel, rotate: 45 } },
    yAxis: { type: "value", name: "Surprise %", ...baseAxis },
    series: [{ type: "bar", data: reported.map((r) => ({ value: r.surprise_pct, itemStyle: { color: (r.surprise_pct || 0) >= 0 ? ECH.up : ECH.down } })) }],
  } : null, [reported]);
  return (
    <>
      <div className="page-head">
        <h1>Résultats d&apos;entreprises</h1><span className="sub">EE · capitalisations &gt; 10 Md$ · BPA attendu vs publié</span>
        <RefreshInfo updatedAt={updatedAt} loading={loading} stale={stale} error={error} onReload={reload} />
      </div>
      {error && !data && <div className="notice err">{error}</div>}
      {!data && !error && <div className="empty"><span className="spinner" /></div>}
      {data && (
        <div className="cols cols-2">
          <section className="panel">
            <div className="panel-head">Agenda des publications · {data.items.length}</div>
            <div style={{ maxHeight: 620, overflow: "auto" }}>
              <table className="data compact"><thead><tr><th>Société</th><th>Moment</th><th>Capi.</th><th>BPA attendu</th><th>BPA publié</th><th>Surprise</th></tr></thead>
                <tbody>{byDay.map(([k, list]) => [
                  <tr key={k} className="day-row"><td colSpan={6}>{dayLabel(k)}</td></tr>,
                  ...list.map((e) => (
                    <tr key={e.symbol + k} className="clickable" onClick={() => { window.location.href = `/consensus?symbol=${encodeURIComponent(e.symbol)}`; }}>
                      <td style={{ whiteSpace: "normal" }}><span className="name">{e.company}</span><span className="sym">{e.symbol}</span></td>
                      <td>{e.timing === "BMO" ? "avant ouverture" : e.timing === "AMC" ? "après clôture" : "non précisé"}</td>
                      <td>{big(e.market_cap)}</td><td>{val(e.eps_estimate)}</td><td><b>{val(e.eps_reported)}</b></td>
                      <td className={e.surprise_pct == null ? "" : e.surprise_pct >= 0 ? "up" : "down"}>{e.surprise_pct == null ? "" : `${e.surprise_pct > 0 ? "+" : ""}${e.surprise_pct.toFixed(1)} %`}</td>
                    </tr>)),
                ])}</tbody></table>
            </div>
            <Explain id="earn-table" title="Comment lire ce tableau">
              <p>Chaque trimestre, les entreprises publient leur bénéfice par action (BPA). Les analystes publient avant une prévision ; la moyenne est le <b>consensus</b>.
                Battre le consensus (surprise positive) fait souvent monter l&apos;action, mais les <b>prévisions de la direction</b> pour la suite comptent souvent davantage. Clique une ligne pour le détail des analystes.</p>
              <div className="live">{data.notes.join(" ")}</div>
            </Explain>
          </section>
          <section className="panel">
            <div className="panel-head">Surprises des publications récentes</div>
            {opt ? <EChart option={opt} height={300} /> : <div className="empty">Aucune publication avec résultat sur la période.</div>}
            <Explain id="earn-chart">
              <p>Écart entre le BPA publié et le consensus, en %. Les barres vertes ont battu les attentes, les rouges ont déçu. Environ 3 entreprises américaines sur 4 battent le consensus en temps normal : les analystes ont tendance à placer la barre un peu bas.</p>
            </Explain>
          </section>
        </div>
      )}
    </>
  );
}

export default function Calendar() {
  const [tab, setTab] = useState<"eco" | "earn">("eco");
  return (
    <div>
      <div className="seg" style={{ marginBottom: 8 }}>
        <button className={tab === "eco" ? "on" : ""} onClick={() => setTab("eco")}>Économie &amp; banques centrales</button>
        <button className={tab === "earn" ? "on" : ""} onClick={() => setTab("earn")}>Résultats d&apos;entreprises</button>
      </div>
      {tab === "eco" ? <Economic /> : <Earnings />}
    </div>
  );
}
