"use client";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { usePolling } from "@/lib/usePolling";
import type { Quote, Watchlist } from "@/lib/types";
import QuoteTable from "@/components/QuoteTable";
import RefreshInfo from "@/components/RefreshInfo";

export default function WatchlistsPage() {
  const [lists, setLists] = useState<Watchlist[]>([]);
  const [active, setActive] = useState<number | null>(null);
  const [newName, setNewName] = useState("");
  const [newSym, setNewSym] = useState("");
  const [err, setErr] = useState<string | null>(null);

  const refresh = async () => {
    try {
      const l = await api<Watchlist[]>("/api/watchlists");
      setLists(l);
      if (active == null || !l.find((w) => w.id === active)) setActive(l[0]?.id ?? null);
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
  };
  useEffect(() => { refresh(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const current = lists.find((w) => w.id === active);
  const path = current && current.symbols.length ? `/api/quotes?symbols=${encodeURIComponent(current.symbols.join(","))}` : null;
  const q = usePolling<Quote[]>(path, 60_000);

  const run = async (fn: () => Promise<Watchlist[]>) => {
    try { setLists(await fn()); setErr(null); } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
  };

  return (
    <div>
      <div className="page-head">
        <h1>Watchlists</h1>
        <span className="sub">Sauvegardées localement (SQLite)</span>
        {path && <RefreshInfo updatedAt={q.updatedAt} loading={q.loading} stale={q.stale} error={q.error} onReload={q.reload} />}
      </div>
      {err && <div className="notice err" style={{ marginBottom: 12 }}>{err}</div>}
      <div style={{ display: "flex", gap: 8, marginBottom: 12, flexWrap: "wrap", alignItems: "center" }}>
        <div className="seg">
          {lists.map((w) => (
            <button key={w.id} className={w.id === active ? "on" : ""} onClick={() => setActive(w.id)}>{w.name} ({w.symbols.length})</button>
          ))}
        </div>
        <input className="field" placeholder="Nouvelle watchlist" value={newName} onChange={(e) => setNewName(e.target.value)}
               onKeyDown={(e) => { if (e.key === "Enter" && newName.trim()) { run(() => api("/api/watchlists", { method: "POST", body: JSON.stringify({ name: newName }) })); setNewName(""); } }} />
        {current && (
          <>
            <input className="field" placeholder="Ajouter un ticker (ex. MSFT, AIR.PA)" value={newSym} onChange={(e) => setNewSym(e.target.value)}
                   onKeyDown={(e) => { if (e.key === "Enter" && newSym.trim()) { run(() => api(`/api/watchlists/${current.id}/items`, { method: "POST", body: JSON.stringify({ symbol: newSym }) })); setNewSym(""); } }} />
            <button className="btn" onClick={() => { if (confirm(`Supprimer « ${current.name} » ?`)) run(() => api(`/api/watchlists/${current.id}`, { method: "DELETE" })); }}>Supprimer la liste</button>
          </>
        )}
      </div>
      <section className="panel">
        <div className="panel-head">{current?.name || "—"}</div>
        {current && current.symbols.length === 0 && <div className="empty">Liste vide. Ajoute un ticker ci-dessus.</div>}
        {q.error && !q.data && <div className="notice err">{q.error}</div>}
        {q.data && current && (
          <QuoteTable items={q.data} onRemove={(s) => run(() => api(`/api/watchlists/${current.id}/items/${encodeURIComponent(s)}`, { method: "DELETE" }))} />
        )}
      </section>
      <p className="dim" style={{ fontSize: 11 }}>Suffixes Yahoo : .PA Paris, .DE Xetra, .L Londres, .AS Amsterdam, .MI Milan, .T Tokyo. Sans suffixe : marché US.</p>
    </div>
  );
}
