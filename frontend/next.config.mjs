/** Le navigateur n'appelle que /api/* : Next.js relaie vers le serveur Python local.
 *  Aucune clé API n'existe côté frontend. */
const BACKEND = process.env.BACKEND_URL || "http://127.0.0.1:8000";

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // "standalone" : version autonome utilisée pour la mise en ligne (Dockerfile). Sans effet sur start.bat.
  output: "standalone",
  // Dossier de compilation séparé possible (tests en parallèle de l'appli ouverte, sans corrompre .next)
  distDir: process.env.NEXT_DIST_DIR || ".next",
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${BACKEND}/api/:path*` }];
  },
};
export default nextConfig;
