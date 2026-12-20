"use client";
import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { usePolling } from "@/lib/usePolling";
import RefreshInfo from "@/components/RefreshInfo";
import Explain from "@/components/Explain";
import { ConsensusFull, UpgradesTable, type ConsResp, type Upgrade } from "@/components/ConsensusPanels";

const PRESETS = ["AAPL", "MSFT", "NVDA", "AMZN", "GOOGL", "META", "TSLA", "JPM", "MC.PA", "AIR.PA"];

export default function Consensus() {
  const params = useSearchParams();
  const router = useRouter();
  const symbol = (params.get("symbol") || "NVDA").toUpperCase();
  const [input, setInput] = useState(symbol);
  const { data, error, loading, updatedAt, reload, stale } = usePolling<ConsResp>(`/api/consensus/${encodeURIComponent(symbol)}`, 30 * 60_000);
  const street = usePolling<{ items: Upgrade[]; note: string; days: number }>("/api/consensus/street?days=14", 30 * 60_000);
  const go = (s: string) => { const t = s.trim().toUpperCase(); if (t) router.push(`/consensus?symbol=${encodeURIComponent(t)}`); };

  return (
    <div>
      <div className="page-head">
        <h1>Consensus des analystes</h1>
        <span className="sub">ANR · EE · {data ? `${data.name} (${data.symbol})` : symbol}</span>
        <RefreshInfo updatedAt={updatedAt} loading={loading} stale={stale} error={error} onReload={reload} />
      </div>
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginBottom: 8 }}>
        <form onSubmit={(e) => { e.preventDefault(); go(input); }} style={{ display: "flex", gap: 6 }}>
          <input className="field" value={input} onChange={(e) => setInput(e.target.value)} placeholder="Ticker" style={{ width: 120 }} />
          <button className="btn">Charger</button>
        </form>
        <div className="seg">{PRESETS.map((p) => <button key={p} className={p === symbol ? "on" : ""} onClick={() => { setInput(p); go(p); }}>{p}</button>)}</div>
        <Link className="btn" href={`/options?symbol=${encodeURIComponent(symbol)}`}>Options →</Link>
        <Link className="btn" href={`/news?symbol=${encodeURIComponent(symbol)}`}>News →</Link>
        <Link className="btn" href={`/chart?symbol=${encodeURIComponent(symbol)}`}>Graphique →</Link>
      </div>
      {error && !data && <div className="notice err" style={{ marginBottom: 8 }}>{error}</div>}
      {!data && !error && <div className="empty"><span className="spinner" /> Chargement du consensus…</div>}
      {data && <ConsensusFull c={data} />}

      <section className="panel" style={{ marginTop: 6 }}>
        <div className="panel-head">Fil des avis d&apos;analystes · grandes capitalisations US · {street.data?.days ?? 14} derniers jours</div>
        {street.error && !street.data && <div className="notice err" style={{ margin: 8 }}>{street.error}</div>}
        {!street.data && !street.error && <div className="empty"><span className="spinner" /></div>}
        {street.data && <div style={{ maxHeight: 420, overflow: "auto" }}><UpgradesTable items={street.data.items} showSymbol max={150} /></div>}
        <Explain id="cons-street" title="À quoi sert ce fil">
          <p>Tous les changements d&apos;avis récents des banques (Goldman Sachs, Morgan Stanley, JP Morgan…) sur les plus grosses entreprises américaines. Sur les salles de marché, ces « upgrades / downgrades » sont lus chaque matin avant l&apos;ouverture : un relèvement d&apos;une grande banque peut faire gagner plusieurs % à une action dans la journée.</p>
          {street.data && <div className="live">{street.data.note}</div>}
        </Explain>
      </section>
    </div>
  );
}
