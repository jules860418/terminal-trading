"use client";
import { useEffect, useState } from "react";

const CHOICES = [
  { id: "inter", label: "Inter + JetBrains Mono" },
  { id: "plex", label: "IBM Plex" },
  { id: "roboto", label: "Roboto" },
  { id: "system", label: "Windows (Segoe UI + Consolas)" },
];
const KEY = "tt.font";

/** Choix de la police, mémorisé dans le navigateur. */
export default function FontPicker() {
  const [font, setFont] = useState("inter");
  useEffect(() => {
    try { const f = localStorage.getItem(KEY); if (f && CHOICES.some((c) => c.id === f)) setFont(f); } catch {}
  }, []);
  const change = (f: string) => {
    setFont(f);
    document.documentElement.dataset.font = f;
    try { localStorage.setItem(KEY, f); } catch {}
  };
  return (
    <label className="font-picker" title="Police d'écriture">
      <span>Aa</span>
      <select value={font} onChange={(e) => change(e.target.value)} aria-label="Police d'écriture">
        {CHOICES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
      </select>
    </label>
  );
}
