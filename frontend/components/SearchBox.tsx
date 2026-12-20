"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api";
import type { SearchResult } from "@/lib/types";

export default function SearchBox() {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [res, setRes] = useState<SearchResult[]>([]);
  const [open, setOpen] = useState(false);
  const [sel, setSel] = useState(0);
  const [err, setErr] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "/" && document.activeElement?.tagName !== "INPUT") {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    const term = q.trim();
    if (!term) { setRes([]); setErr(null); return; }
    const t = setTimeout(async () => {
      try {
        const r = await api<SearchResult[]>(`/api/search?q=${encodeURIComponent(term)}`);
        setRes(r); setSel(0); setErr(null); setOpen(true);
      } catch (e) {
        setErr(e instanceof Error ? e.message : String(e)); setRes([]); setOpen(true);
      }
    }, 250);
    return () => clearTimeout(t);
  }, [q]);

  const go = (symbol: string) => {
    setOpen(false); setQ("");
    router.push(`/chart?symbol=${encodeURIComponent(symbol)}`);
  };

  /** Commandes façon terminal : « NVDA OMON », « OMON NVDA », « ECO », « ANR AAPL », « CN TSLA » (Entrée = GO). */
  const command = (raw: string): boolean => {
    const words = raw.trim().toUpperCase().split(/\s+/);
    const CMDS: Record<string, (s?: string) => string> = {
      OMON: (s) => `/options?symbol=${s || "SPY"}`, OVDV: (s) => `/options?symbol=${s || "SPY"}`, OPT: (s) => `/options?symbol=${s || "SPY"}`,
      ANR: (s) => `/consensus${s ? `?symbol=${s}` : ""}`, EE: (s) => `/consensus${s ? `?symbol=${s}` : ""}`,
      CN: (s) => `/news${s ? `?symbol=${s}` : ""}`, NEWS: (s) => `/news${s ? `?symbol=${s}` : ""}`,
      ECO: () => "/calendar", WECO: () => "/calendar", GP: (s) => `/chart?symbol=${s || "SPY"}`, DES: (s) => `/fundamentals?symbol=${s || "AAPL"}`,
      FA: (s) => `/fundamentals?symbol=${s || "AAPL"}`, ECST: () => "/macro", VOL: () => "/options",
    };
    const ci = words.findIndex((w) => w in CMDS);
    if (ci < 0) return false;
    const sym = words.filter((_, i) => i !== ci && words[i] !== "GO" && words[i] !== "<GO>")[0];
    setOpen(false); setQ("");
    router.push(CMDS[words[ci]](sym ? encodeURIComponent(sym) : undefined));
    return true;
  };

  return (
    <div className="search">
      <span className="icon">⌕</span>
      <input
        ref={inputRef}
        value={q}
        placeholder="Ticker ou commande : NVDA OMON · ECO · ANR AAPL · CN TSLA  ( / )"
        onChange={(e) => setQ(e.target.value)}
        onFocus={() => res.length && setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); setSel((s) => Math.min(s + 1, res.length - 1)); }
          if (e.key === "ArrowUp") { e.preventDefault(); setSel((s) => Math.max(s - 1, 0)); }
          if (e.key === "Enter") {
            if (command(q)) return;
            if (res[sel]) go(res[sel].symbol);
            else if (q.trim()) go(q.trim().toUpperCase());
          }
          if (e.key === "Escape") setOpen(false);
        }}
      />
      {open && (res.length > 0 || err) && (
        <div className="results">
          {err && <div className="res"><span className="x">{err}</span></div>}
          {res.map((r, i) => (
            <div key={r.symbol} className={"res" + (i === sel ? " sel" : "")} onMouseDown={() => go(r.symbol)}>
              <span className="s">{r.symbol}</span>
              <span>{r.name}</span>
              <span className="x">{[r.type, r.exchange].filter(Boolean).join(" · ")}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
