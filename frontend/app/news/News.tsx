"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/api";
import { usePolling } from "@/lib/usePolling";
import { fmtChange, fmtPrice, tone } from "@/lib/format";
import RefreshInfo from "@/components/RefreshInfo";
import Explain from "@/components/Explain";
import { ConsensusMini, UpgradesTable, type ConsResp, type Upgrade } from "@/components/ConsensusPanels";
import type { DataStatus } from "@/lib/types";

/** Avis des analystes : consensus du ticker choisi, sinon fil des derniers changements d'avis sur les grandes capitalisations. */
function StreetPanel({ sym }: { sym: string }) {
  const cons = usePolling<ConsResp>(sym ? `/api/consensus/${encodeURIComponent(sym)}` : null, 30 * 60_000);
  const street = usePolling<{ items: Upgrade[]; note: string }>(sym ? null : "/api/consensus/street?days=7", 30 * 60_000);
  return (
    <div className="panel" style={{ marginBottom: 12 }}>
      <div className="panel-head">{sym ? `Avis & consensus des analystes · ${sym}` : "Derniers avis des analystes (7 j)"}
        <span className="right"><Link className="btn" href={sym ? `/consensus?symbol=${encodeURIComponent(sym)}` : "/consensus"}>Détail →</Link></span>
      </div>
      {sym && cons.error && <div className="notice err" style={{ margin: 8 }}>{cons.error}</div>}
      {sym && !cons.data && !cons.error && <div className="empty"><span className="spinner" /></div>}
      {sym && cons.data && <ConsensusMini c={cons.data} />}
      {!sym && street.error && <div className="notice err" style={{ margin: 8 }}>{street.error}</div>}
      {!sym && !street.data && !street.error && <div className="empty"><span className="spinner" /></div>}
      {!sym && street.data && <div style={{ maxHeight: 300, overflow: "auto" }}><UpgradesTable items={street.data.items} showSymbol max={30} /></div>}
      <Explain id="news-street" title="Pourquoi regarder les avis à côté des news">
        <p>Une news dit <b>ce qui s&apos;est passé</b> ; les analystes disent <b>ce qu&apos;ils en pensent</b> pour la suite (note, objectif de cours). Quand une bonne nouvelle s&apos;accompagne de relèvements d&apos;objectifs, le mouvement a plus de chances de durer. Ce sont des opinions : elles divergent souvent et se trompent régulièrement.</p>
      </Explain>
    </div>
  );
}

interface Item { id: string; title: string; link: string; published: string | null; summary: string; source: string; category: string }
interface FeedStatus { source: string; category: string; ok: boolean; error: string | null; fetched_at: string | null; stale: boolean; count: number }
interface Feed { items: Item[]; feeds: FeedStatus[]; categories: string[]; note: string }
interface Market { ticker: string; verified: boolean; error?: string; name?: string; price?: number; currency?: string; change_pct?: number | null; as_of?: string | null; status?: DataStatus; source?: string }
interface Analysis {
  summary: string; sectors: string[]; interpretations: string[]; bull_case: string; bear_case: string; confidence: string; limits: string;
  companies: { name: string; ticker: string | null; impact: string; market: Market | null }[];
  facts: { statement: string; quote: string; verified: boolean }[];
  item: Item; basis: "article" | "rss"; basis_chars: number; model: string; created_at: string; cached: boolean; disclaimer: string;
  usage: { input_tokens: number; output_tokens: number; estimated_cost_usd: number | null };
}

const when = (iso: string | null) => {
  if (!iso) return "date inconnue";
  const d = new Date(iso);
  const mins = Math.round((Date.now() - d.getTime()) / 60000);
  const abs = d.toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  if (mins < 60) return `il y a ${Math.max(mins, 0)} min · ${abs}`;
  if (mins < 24 * 60) return `il y a ${Math.round(mins / 60)} h · ${abs}`;
  return abs;
};

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div style={{ marginBottom: 14 }}>
      <div className="dim" style={{ fontSize: 10.5, textTransform: "uppercase", letterSpacing: ".08em", marginBottom: 5 }}>{title}</div>
      {children}
    </div>
  );
}

function AnalysisView({ a, onRedo }: { a: Analysis; onRedo: () => void }) {
  const verified = a.facts.filter((f) => f.verified).length;
  return (
    <div className="panel-body" style={{ fontSize: 12.5, lineHeight: 1.55 }}>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 10 }}>
        <span className={"badge " + (a.basis === "article" ? "eod" : "delayed")}>{a.basis === "article" ? `TEXTE DE L'ARTICLE (${a.basis_chars} car.)` : "TITRE + CHAPÔ SEULEMENT"}</span>
        <span className="badge">CONFIANCE {a.confidence.toUpperCase()}</span>
        <span className="badge">{a.model}</span>
        {a.cached && <span className="badge">ENREGISTRÉE {new Date(a.created_at).toLocaleString("fr-FR")}</span>}
      </div>
      <Section title="Résumé"><div>{a.summary}</div></Section>
      {a.companies.length > 0 && (
        <Section title="Entreprises concernées">
          <table className="data compact"><tbody>
            {a.companies.map((c, i) => (
              <tr key={i}>
                <td style={{ whiteSpace: "normal" }}><b>{c.name}</b>{c.ticker && <span className="dim"> · {c.ticker}</span>}<div className="dim" style={{ fontSize: 11 }}>{c.impact}</div></td>
                <td className="num" style={{ verticalAlign: "top" }}>
                  {c.market?.verified ? (
                    <Link href={`/chart?symbol=${encodeURIComponent(c.market.ticker)}`} title={`${c.market.source}, ${c.market.as_of ?? ""}`}>
                      {fmtPrice(c.market.price)} {c.market.currency} <span className={tone(c.market.change_pct)}>{fmtChange(c.market.change_pct)}</span>{" "}
                      <span className={"badge " + (c.market.status || "")}>{c.market.status === "delayed" ? "DIFFÉRÉ" : (c.market.status || "").toUpperCase()}</span>
                    </Link>
                  ) : c.ticker ? <span className="down" title={c.market?.error}>ticker non vérifié</span> : <span className="dim">pas de ticker</span>}
                </td>
              </tr>
            ))}
          </tbody></table>
        </Section>
      )}
      {a.sectors.length > 0 && <Section title="Secteurs potentiellement affectés"><div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>{a.sectors.map((s) => <span key={s} className="badge">{s}</span>)}</div></Section>}
      <Section title={`Faits établis par le texte (${verified}/${a.facts.length} citations vérifiées)`}>
        {a.facts.length === 0 && <div className="dim">Aucun fait exploitable dans le texte disponible.</div>}
        {a.facts.map((f, i) => (
          <div key={i} style={{ marginBottom: 6 }}>
            <span className={f.verified ? "up" : "down"} title={f.verified ? "Extrait retrouvé mot pour mot dans le texte source" : "Extrait introuvable dans le texte source : à considérer comme non établi"}>{f.verified ? "✓" : "⚠"}</span>{" "}
            {f.statement}
            <div className="dim" style={{ fontSize: 11, fontStyle: "italic", marginLeft: 14 }}>« {f.quote} »{!f.verified && " (citation non retrouvée)"}</div>
          </div>
        ))}
      </Section>
      <Section title="Interprétations (non établies par le texte)"><ul style={{ margin: 0, paddingLeft: 18 }}>{a.interpretations.map((x, i) => <li key={i}>{x}</li>)}</ul></Section>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginBottom: 14 }}>
        <div style={{ border: "1px solid color-mix(in srgb, var(--up) 40%, transparent)", borderRadius: 6, padding: 8 }}><div className="up" style={{ fontSize: 10.5, letterSpacing: ".08em", marginBottom: 4 }}>SCÉNARIO HAUSSIER</div>{a.bull_case}</div>
        <div style={{ border: "1px solid color-mix(in srgb, var(--down) 40%, transparent)", borderRadius: 6, padding: 8 }}><div className="down" style={{ fontSize: 10.5, letterSpacing: ".08em", marginBottom: 4 }}>SCÉNARIO BAISSIER</div>{a.bear_case}</div>
      </div>
      <Section title="Limites"><div className="muted">{a.limits}</div></Section>
      <div className="foot-note" style={{ padding: "8px 0 0" }}>
        {a.disclaimer}{" "}
        {!a.cached && a.usage.estimated_cost_usd != null && `Coût estimé : ${a.usage.estimated_cost_usd.toFixed(3)} $ (${a.usage.input_tokens} + ${a.usage.output_tokens} jetons). `}
        <button className="btn" style={{ marginLeft: 6 }} onClick={onRedo}>Relancer l'analyse</button>
      </div>
    </div>
  );
}

export default function News() {
  const [cat, setCat] = useState<string>("");
  const [symInput, setSymInput] = useState("");
  const [sym, setSym] = useState("");
  const path = sym ? `/api/news?symbol=${encodeURIComponent(sym)}` : `/api/news${cat ? `?category=${encodeURIComponent(cat)}` : ""}`;
  const { data, error, loading, updatedAt, reload, stale } = usePolling<Feed>(path, 5 * 60_000);
  const [sel, setSel] = useState<Item | null>(null);
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [aErr, setAErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState("");
  useEffect(() => {
    // Lien direct /news?symbol=XXX (depuis Consensus, Options…)
    const s = new URLSearchParams(window.location.search).get("symbol");
    if (s) { setSym(s.toUpperCase()); setSymInput(s.toUpperCase()); }
  }, []);

  const run = async (it: Item, force = false) => {
    setSel(it); setAnalysis(null); setAErr(null); setBusy(true);
    try { setAnalysis(await api<Analysis>("/api/news/analyze", { method: "POST", body: JSON.stringify({ ...it, force }) })); }
    catch (e) { setAErr(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };
  const items = (data?.items || []).filter((i) => !q || (i.title + " " + i.summary).toLowerCase().includes(q.toLowerCase()));
  const failed = data?.feeds.filter((f) => !f.ok || f.stale) || [];

  return (
    <div>
      <div className="page-head">
        <h1>News</h1><span className="sub">Flux RSS publics des éditeurs · actualisation toutes les 5 min · analyse IA à la demande</span>
        <RefreshInfo updatedAt={updatedAt} loading={loading} stale={stale} error={error} onReload={reload} />
      </div>
      <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", marginBottom: 12 }}>
        <div className="seg">
          <button className={!cat && !sym ? "on" : ""} onClick={() => { setCat(""); setSym(""); }}>Toutes</button>
          {(data?.categories || []).map((c) => <button key={c} className={c === cat && !sym ? "on" : ""} onClick={() => { setCat(c); setSym(""); }}>{c}</button>)}
        </div>
        <form onSubmit={(e) => { e.preventDefault(); setSym(symInput.trim().toUpperCase()); }} style={{ display: "flex", gap: 6 }}>
          <input className="field" value={symInput} onChange={(e) => setSymInput(e.target.value)} placeholder="Ticker (ex. NVDA)" style={{ width: 130, fontFamily: "var(--mono)", fontSize: 12 }} />
          <button className={"btn" + (sym ? " on" : "")}>Actus société</button>
        </form>
        <input className="field" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filtrer les titres…" style={{ width: 200, fontSize: 12 }} />
      </div>
      {error && !data && <div className="notice err" style={{ marginBottom: 12 }}>{error}</div>}
      <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)", gap: 12, alignItems: "start" }}>
        <div className="panel">
          <div className="panel-head">{sym ? `Actualités ${sym}` : cat || "Toutes catégories"} <span className="right dim">{items.length} articles</span></div>
          {!data && !error && <div className="empty"><span className="spinner" /> Chargement des flux…</div>}
          {data && items.length === 0 && <div className="empty">Aucun article.</div>}
          <div>
            {items.map((it) => (
              <div key={it.id} style={{ padding: "9px 12px", borderBottom: "1px solid var(--line)", background: sel?.id === it.id ? "var(--panel-2)" : undefined }}>
                <div style={{ display: "flex", gap: 8, fontSize: 10.5, fontFamily: "var(--mono)" }} className="dim">
                  <span>{when(it.published)}</span><span style={{ color: "var(--accent)" }}>{it.source}</span><span>{it.category}</span>
                </div>
                <a href={it.link} target="_blank" rel="noopener noreferrer" style={{ display: "block", margin: "3px 0", fontSize: 13, color: "var(--text)" }}>{it.title} ↗</a>
                {it.summary && <div className="muted" style={{ fontSize: 11.5 }}>{it.summary}</div>}
                <button className="btn" style={{ marginTop: 5, fontSize: 11, padding: "2px 8px" }} onClick={() => run(it)} disabled={busy && sel?.id === it.id}>Analyser avec l'IA</button>
              </div>
            ))}
          </div>
          {data && <div className="foot-note">{data.note}</div>}
          <Explain id="news-list" title="Comment lire les news">
            <p>Les catégories <b>Marchés</b>, <b>Macro</b> et <b>Entreprises</b> rapportent des faits. La catégorie <b>Analyses &amp; opinions</b> (Seeking Alpha, Investing.com, Calculated Risk…) donne des avis d&apos;auteurs : utiles pour comprendre les arguments haussiers et baissiers, mais ce ne sont que des points de vue.</p>
            <p>Réflexe de pro : se demander si la nouvelle était <b>attendue</b> (déjà dans les prix) ou si c&apos;est une <b>surprise</b>. Compare avec le consensus (panneau des analystes) et le calendrier économique.</p>
          </Explain>
        </div>
        <div style={{ position: "sticky", top: 0 }}>
          <StreetPanel sym={sym} />
          <div className="panel">
            <div className="panel-head">Analyse IA {sel && <span className="right dim" style={{ maxWidth: 380, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{sel.title}</span>}</div>
            {!sel && <div className="empty">Choisis un article puis « Analyser avec l'IA ». L'analyse utilise uniquement le texte de l'article ; les cours affichés viennent de Yahoo. (Nécessite une clé API Claude dans backend\.env.)</div>}
            {busy && <div className="empty"><span className="spinner" /> Lecture de l'article et analyse en cours (10 à 40 s)…</div>}
            {aErr && <div className="notice err" style={{ margin: 12 }}>{aErr}</div>}
            {analysis && <AnalysisView a={analysis} onRedo={() => sel && run(sel, true)} />}
          </div>
          {data && (
            <div className="panel" style={{ marginTop: 12 }}>
              <div className="panel-head">État des flux <span className="right">{failed.length ? <span className="badge unavailable">{failed.length} EN ÉCHEC</span> : <span className="badge realtime">TOUS OK</span>}</span></div>
              <table className="data compact"><tbody>
                {data.feeds.map((f) => (
                  <tr key={f.source + f.category}><td>{f.source}</td><td className="dim">{f.category}</td>
                    <td className="num">{f.ok && !f.stale ? `${f.count} art.` : <span className="down" title={f.error || ""}>{f.stale ? "copie périmée" : "échec"}</span>}</td>
                    <td className="num dim">{f.fetched_at ? new Date(f.fetched_at).toLocaleTimeString("fr-FR") : "—"}</td></tr>
                ))}
              </tbody></table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
