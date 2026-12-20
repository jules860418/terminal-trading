import type { Metadata } from "next";
import "./globals.css";
import Sidebar from "@/components/Sidebar";
import SearchBox from "@/components/SearchBox";
import Clock from "@/components/Clock";
import FontPicker from "@/components/FontPicker";
import ThemePicker from "@/components/ThemePicker";
import { FONT_VARS } from "@/lib/fonts";

// Applique le thème et la police choisis avant l'affichage, pour éviter un changement visible au chargement.
const FONT_INIT = `try{var d=document.documentElement,f=localStorage.getItem("tt.font"),t=localStorage.getItem("tt.theme");if(f)d.dataset.font=f;if(t)d.dataset.theme=t}catch(e){}`;

export const metadata: Metadata = { title: "Terminal Trading", description: "Terminal d'analyse des marchés financiers" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="fr" className={FONT_VARS} data-font="inter" data-theme="graphite" suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: FONT_INIT }} /></head>
      <body>
        <div className="shell">
          <header className="topbar">
            <div className="brand">TERMINAL<span> · TT</span></div>
            <SearchBox />
            <Clock />
            <ThemePicker />
            <FontPicker />
          </header>
          <Sidebar />
          <main className="main">{children}</main>
        </div>
      </body>
    </html>
  );
}
