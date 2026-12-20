import type { Metadata, Viewport } from "next";
import "./globals.css";
import Sidebar from "@/components/Sidebar";
import SearchBox from "@/components/SearchBox";
import Clock from "@/components/Clock";
import FontPicker from "@/components/FontPicker";
import ThemePicker from "@/components/ThemePicker";
import TickerTape from "@/components/TickerTape";
import { FONT_VARS } from "@/lib/fonts";

// Applique le thème et la police choisis avant l'affichage, pour éviter un changement visible au chargement.
// Migration (v2) : le nouveau thème Bloomberg devient le thème par défaut une fois, ensuite le choix de l'utilisateur est respecté.
const FONT_INIT = `try{var d=document.documentElement,f=localStorage.getItem("tt.font"),t=localStorage.getItem("tt.theme");if(localStorage.getItem("tt.themeV")!=="2"){t="bloomberg";localStorage.setItem("tt.theme",t);localStorage.setItem("tt.themeV","2")}if(f)d.dataset.font=f;if(t)d.dataset.theme=t}catch(e){}`;

export const metadata: Metadata = {
  title: "Terminal Trading",
  description: "Terminal d'analyse des marchés financiers",
  // Ajout à l'écran d'accueil iPhone : plein écran, barre d'état sombre, icône dédiée
  appleWebApp: { capable: true, title: "Terminal", statusBarStyle: "black-translucent" },
  icons: { icon: "/icon-192.png", apple: "/icon-180.png" },
};

export const viewport: Viewport = { themeColor: "#000000", width: "device-width", initialScale: 1, viewportFit: "cover" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="fr" className={FONT_VARS} data-font="inter" data-theme="bloomberg" suppressHydrationWarning>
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
          <TickerTape />
          <Sidebar />
          <main className="main">{children}</main>
        </div>
      </body>
    </html>
  );
}
