"use client";
import { useEffect, useRef, useState } from "react";
import Markdown from "@/components/Markdown";

interface ToolCall { id: string; name: string; input: unknown; ok?: boolean; error?: string | null }
interface Done {
  answer: string; model: string; usage: { input_tokens: number; output_tokens: number; estimated_cost_usd: number | null };
  tools_used: { name: string; input: unknown; ok: boolean; error: string | null; source: string | null; retrieved_at: string | null }[];
  number_check: { checked: number; missing: string[]; missing_count: number }; sections: string[]; expected_sections: string[];
}
interface Turn { q: string; segments: string[]; tools: ToolCall[]; done?: Done; error?: string; running: boolean; at: string }

const TOOL_LABEL: Record<string, string> = {
  get_quotes: "Cotations", get_technical_analysis: "Analyse technique", get_fundamentals: "Fondamentaux SEC", get_macro_snapshot: "Indicateurs macro",
  get_yield_curve: "Courbe des taux", get_market_overview: "Vue marchés", get_news: "Actualités", list_portfolios: "Portefeuilles",
  analyze_portfolio: "Analyse de portefeuille", get_macro_relation: "Relation macro-marché",
};
const EXAMPLES = [
  "Analyse NVDA : valorisation, momentum technique et risques principaux.",
  "La courbe des taux US est-elle encore inversée et qu'est-ce que cela implique pour les actions ?",
  "Compare MSFT et GOOGL sur la rentabilité, la croissance et les multiples.",
  "Analyse le risque de mon portefeuille « Exemple tech + défensif ».",
  "Quels secteurs US surperforment depuis le début de l'année, et dans quel contexte macro ?",
];
const STORE = "research.turns.v1";
const short = (v: unknown) => { const s = JSON.stringify(v); return s && s !== "{}" ? s.replace(/[{}"]/g, "").slice(0, 60) : ""; };

function TurnView({ t }: { t: Turn }) {
  const answer = t.done ? t.done.answer : t.segments[t.segments.length - 1] || "";
  const notes = t.segments.slice(0, -1).filter((s) => s.trim());
  const nc = t.done?.number_check;
  const missingSections = t.done ? t.done.expected_sections.filter((s) => !t.done!.sections.includes(s)) : [];
  return (
    <div style={{ marginBottom: 22 }}>
      <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 8 }}>
        <div style={{ background: "var(--panel-2)", border: "1px solid var(--line-2)", borderRadius: 8, padding: "8px 12px", maxWidth: "75%" }}>{t.q}</div>
      </div>
      <div className="panel">
        <div className="panel-body">
          {(t.tools.length > 0 || notes.length > 0) && (
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 10 }}>
              {t.tools.map((c) => (
                <span key={c.id} className={"badge " + (c.ok === undefined ? "" : c.ok ? "realtime" : "unavailable")} title={c.error || JSON.stringify(c.input)}>
                  {c.ok === undefined ? <span className="spinner" style={{ width: 7, height: 7 }} /> : c.ok ? "✓" : "✗"} {TOOL_LABEL[c.name] || c.name} {short(c.input)}
                </span>
              ))}
            </div>
          )}
          {notes.map((n, i) => <div key={i} className="dim" style={{ fontSize: 11.5, marginBottom: 6 }}>{n}</div>)}
          {answer ? <Markdown text={answer} /> : t.running && <div className="dim"><span className="spinner" /> Consultation des données du terminal…</div>}
          {t.error && <div className="notice err" style={{ marginTop: 8 }}>{t.error}</div>}
        </div>
        {t.done && (
          <div className="foot-note" style={{ display: "grid", gap: 4 }}>
            <div>
              <b>Contrôle des chiffres :</b>{" "}
              {nc && nc.checked > 0 ? (
                nc.missing_count === 0 ? <span className="up">{nc.checked}/{nc.checked} nombres retrouvés dans les données consultées.</span> : (
                  <span><span className="down">{nc.missing_count} nombre(s) sur {nc.checked} non retrouvé(s)</span> dans les données consultées : {nc.missing.join(" · ")}. Il peut s'agir de calculs dérivés ; à vérifier avant usage.</span>)
              ) : "aucun nombre à vérifier."}
            </div>
            {missingSections.length > 0 && <div><b>Structure :</b> <span className="down">sections absentes : {missingSections.join(", ")}</span></div>}
            <div><b>Données utilisées :</b> {t.done.tools_used.length ? t.done.tools_used.map((u, i) => (
              <span key={i}>{i > 0 && " · "}{TOOL_LABEL[u.name] || u.name}{u.ok ? (u.retrieved_at ? ` (${new Date(u.retrieved_at).toLocaleTimeString("fr-FR")})` : "") : <span className="down"> (échec : {u.error})</span>}</span>
            )) : <span className="down">aucune : la réponse ne s'appuie sur aucune donnée du terminal.</span>}</div>
            <div>{t.done.model} · {t.done.usage.input_tokens + t.done.usage.output_tokens} jetons{t.done.usage.estimated_cost_usd != null && ` · coût estimé ${t.done.usage.estimated_cost_usd.toFixed(3)} $`} · réponse générée par IA, pas un conseil en investissement.</div>
          </div>
        )}
      </div>
    </div>
  );
}

export default function Research() {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [q, setQ] = useState("");
  const busy = turns.some((t) => t.running);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try { const s = localStorage.getItem(STORE); if (s) setTurns((JSON.parse(s) as Turn[]).map((t) => ({ ...t, running: false }))); } catch {}
  }, []);
  useEffect(() => {
    try { localStorage.setItem(STORE, JSON.stringify(turns.slice(-20))); } catch {}
  }, [turns]);
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" }); }, [turns.length]);

  const update = (idx: number, f: (t: Turn) => Turn) => setTurns((ts) => ts.map((t, i) => (i === idx ? f(t) : t)));

  const ask = async (question: string) => {
    if (!question.trim() || busy) return;
    const history = turns.filter((t) => t.done).slice(-4).flatMap((t) => [{ role: "user", content: t.q }, { role: "assistant", content: t.done!.answer }]);
    const idx = turns.length;
    setTurns((ts) => [...ts, { q: question, segments: [], tools: [], running: true, at: new Date().toISOString() }]);
    setQ("");
    try {
      const res = await fetch("/api/research/ask", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question, history }) });
      if (!res.ok || !res.body) {
        let msg = `Erreur ${res.status}`;
        try { const b = await res.json(); msg = typeof b.detail === "string" ? b.detail : msg; } catch {}
        throw new Error(msg);
      }
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let cut;
        while ((cut = buf.indexOf("\n\n")) >= 0) {
          const chunk = buf.slice(0, cut); buf = buf.slice(cut + 2);
          if (!chunk.startsWith("data: ")) continue;
          const ev = JSON.parse(chunk.slice(6));
          if (ev.type === "step") update(idx, (t) => ({ ...t, segments: [...t.segments, ""] }));
          else if (ev.type === "text") update(idx, (t) => ({ ...t, segments: [...t.segments.slice(0, -1), (t.segments[t.segments.length - 1] || "") + ev.delta] }));
          else if (ev.type === "tool") update(idx, (t) => ({ ...t, tools: [...t.tools, { id: ev.id, name: ev.name, input: ev.input }] }));
          else if (ev.type === "tool_result") update(idx, (t) => ({ ...t, tools: t.tools.map((c) => (c.id === ev.id ? { ...c, ok: ev.ok, error: ev.error } : c)) }));
          else if (ev.type === "done") update(idx, (t) => ({ ...t, done: ev, running: false }));
          else if (ev.type === "error") update(idx, (t) => ({ ...t, error: ev.message, running: false }));
        }
      }
      update(idx, (t) => (t.running ? { ...t, running: false, error: t.error || "Connexion interrompue avant la fin de la réponse." } : t));
    } catch (e) {
      const msg = e instanceof TypeError ? "Serveur local injoignable. Le backend Python est-il lancé ?" : e instanceof Error ? e.message : String(e);
      update(idx, (t) => ({ ...t, error: msg, running: false }));
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", minHeight: "calc(100vh - 72px)" }}>
      <div className="page-head">
        <h1>Assistant IA</h1><span className="sub">Répond uniquement à partir des données du terminal (cotations, technique, SEC, FRED, actualités, portefeuilles)</span>
        <span className="right">{turns.length > 0 && <button className="btn" onClick={() => setTurns([])} disabled={busy}>Nouvelle conversation</button>}</span>
      </div>
      <div style={{ flex: 1, maxWidth: 1100, width: "100%", margin: "0 auto" }}>
        {turns.length === 0 && (
          <div className="panel" style={{ marginBottom: 16 }}>
            <div className="panel-head">Exemples</div>
            <div className="panel-body" style={{ display: "grid", gap: 6 }}>
              {EXAMPLES.map((e) => <button key={e} className="btn" style={{ textAlign: "left" }} onClick={() => ask(e)}>{e}</button>)}
            </div>
            <div className="foot-note">Chaque réponse suit 7 sections : Contexte, Données quantitatives, Analyse fondamentale, Analyse technique, Facteurs macro, Risques, Scénarios.
              Les chiffres de la réponse sont ensuite comparés automatiquement aux données consultées. Une question coûte en général entre 0,05 et 0,30 $ avec Claude Opus (clé API requise dans backend\.env).</div>
          </div>
        )}
        {turns.map((t, i) => <TurnView key={i} t={t} />)}
        <div ref={endRef} />
      </div>
      <form onSubmit={(e) => { e.preventDefault(); ask(q); }} style={{ position: "sticky", bottom: 0, background: "var(--bg)", padding: "10px 0 4px", maxWidth: 1100, width: "100%", margin: "0 auto", display: "flex", gap: 8 }}>
        <textarea className="field" value={q} onChange={(e) => setQ(e.target.value)} rows={2} placeholder="Pose une question (ex. « Analyse AAPL »). Entrée pour envoyer, Maj+Entrée pour aller à la ligne."
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); ask(q); } }}
          style={{ flex: 1, resize: "vertical", background: "var(--panel)", border: "1px solid var(--line-2)", borderRadius: 6, padding: "8px 10px", outline: "none" }} />
        <button className="btn on" disabled={busy || !q.trim()} style={{ minWidth: 90 }}>{busy ? <span className="spinner" /> : "Envoyer"}</button>
      </form>
    </div>
  );
}
