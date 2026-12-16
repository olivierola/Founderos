import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";
import { CyberInspector } from "@/core/inspector";

export const metadata: Metadata = { title: process.env.APP_NAME || "Cyber App", description: "Built with Cyberlogie" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="fr">
      <body>
        {children}
        {/* Le lien avec le Studio de Cyberlogie (aperçu en développement). */}
        {process.env.NODE_ENV !== "production" && <CyberInspector />}
      </body>
    </html>
  );
}
