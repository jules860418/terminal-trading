import { Inter, JetBrains_Mono, IBM_Plex_Sans, IBM_Plex_Mono, Roboto, Roboto_Mono } from "next/font/google";

// Polices téléchargées une fois par Next.js puis servies en local (aucun appel à Google pendant l'utilisation).
export const inter = Inter({ subsets: ["latin"], variable: "--f-inter", display: "swap" });
export const jetbrains = JetBrains_Mono({ subsets: ["latin"], variable: "--f-jetbrains", display: "swap" });
export const plexSans = IBM_Plex_Sans({ subsets: ["latin"], weight: ["400", "500", "600", "700"], variable: "--f-plex-sans", display: "swap" });
export const plexMono = IBM_Plex_Mono({ subsets: ["latin"], weight: ["400", "500", "700"], variable: "--f-plex-mono", display: "swap" });
export const roboto = Roboto({ subsets: ["latin"], weight: ["400", "500", "700"], variable: "--f-roboto", display: "swap" });
export const robotoMono = Roboto_Mono({ subsets: ["latin"], variable: "--f-roboto-mono", display: "swap" });

export const FONT_VARS = [inter, jetbrains, plexSans, plexMono, roboto, robotoMono].map((f) => f.variable).join(" ");

