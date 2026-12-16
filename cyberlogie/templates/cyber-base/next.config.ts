import type { NextConfig } from "next";

const config: NextConfig = {
  // Une image autonome pour le Dockerfile (NEXT_OUTPUT=standalone) ; `next start` ailleurs.
  output: process.env.NEXT_OUTPUT === "standalone" ? "standalone" : undefined,
  // PGlite (Postgres embarqué, en local) charge son WASM lui-même.
  serverExternalPackages: ["@electric-sql/pglite"],
  poweredByHeader: false,
  // Le dossier de build (.next par défaut) : une release peut construire ailleurs.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  // Les en-têtes de sécurité (contrôlés par Cyberlogie › Sécurité › Posture).
  // En développement, l'aperçu reste intégrable dans le Studio.
  async headers() {
    const prod = process.env.NODE_ENV === "production";
    return [{
      source: "/:path*",
      headers: [
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ...(prod ? [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
        ] : []),
      ],
    }];
  },
};

export default config;
