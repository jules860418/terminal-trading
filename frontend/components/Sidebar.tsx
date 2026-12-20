"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

type NavItem = { href: string; key: string; label: string; soon?: string };
const NAV: { group: string; items: NavItem[] }[] = [
  { group: "Marchés", items: [
    { href: "/", key: "F1", label: "Market Overview" },
    { href: "/watchlists", key: "F2", label: "Watchlists" },
    { href: "/chart", key: "F3", label: "Advanced Charting" },
    { href: "/options", key: "OMON", label: "Options & volatilité" },
  ]},
  { group: "Analyse", items: [
    { href: "/fundamentals", key: "F4", label: "Fondamentaux" },
    { href: "/consensus", key: "ANR", label: "Consensus analystes" },
    { href: "/portfolio", key: "F5", label: "Portefeuilles" },
    { href: "/macro", key: "F6", label: "Macroéconomie" },
    { href: "/calendar", key: "ECO", label: "Calendrier éco" },
  ]},
  { group: "Intelligence", items: [
    { href: "/news", key: "F7", label: "News" },
    { href: "/research", key: "F8", label: "Assistant IA" },
  ]},
  { group: "Système", items: [
    { href: "/status", key: "", label: "Sources de données" },
  ]},
];

export default function Sidebar() {
  const path = usePathname();
  return (
    <nav className="sidebar">
      {NAV.map((g) => (
        <div key={g.group}>
          <div className="nav-group">{g.group}</div>
          {g.items.map((it) => {
            const active = it.href === "/" ? path === "/" : path.startsWith(it.href);
            return (
              <Link key={it.href} href={it.href} className={"nav-item" + (active ? " active" : "")}>
                <span className="nav-key">{it.key}</span>
                {it.label}
                {it.soon ? <span className="nav-soon">{it.soon}</span> : null}
              </Link>
            );
          })}
        </div>
      ))}
    </nav>
  );
}
