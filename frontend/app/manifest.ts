import type { MetadataRoute } from "next";

// Permet d'installer le terminal comme une appli (écran d'accueil iPhone, Chrome, Edge).
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Terminal Trading",
    short_name: "Terminal",
    description: "Terminal d'analyse des marchés financiers",
    start_url: "/",
    display: "standalone",
    background_color: "#0b0e14",
    theme_color: "#0b0e14",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
  };
}
