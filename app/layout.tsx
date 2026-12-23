import "./globals.css";
import type { ReactNode } from "react";
import { DM_Sans } from "next/font/google";

// DM Sans : la typo de Snapdesk.
const dm = DM_Sans({ subsets: ["latin"], variable: "--font-dm", display: "swap" });

export const metadata = { title: "Radar prospects · Snapdesk", robots: { index: false, follow: false } };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="fr" className={dm.variable}>
      <body>{children}</body>
    </html>
  );
}
