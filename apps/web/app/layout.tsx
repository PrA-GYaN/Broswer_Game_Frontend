import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import type { ReactNode } from "react";
import "./globals.css";

/** Archivo, under the SIL Open Font License (fonts/OFL.txt). */
const archivo = localFont({ src: "./fonts/Archivo.woff2", weight: "400 900", declarations: [{ prop: "font-stretch", value: "62% 125%" }], variable: "--font", display: "swap" });

const description = "A first-person arena shooter in your browser. Two to eight players, a shrinking safe zone, and the last one standing wins.";
const host = process.env.VERCEL_PROJECT_PRODUCTION_URL;

export const metadata: Metadata = {
  metadataBase: new URL(host ? `https://${host}` : "http://localhost:3000"),
  title: { default: "Project Arena", template: "%s · Project Arena" },
  description,
  openGraph: { siteName: "Project Arena", type: "website", description },
  twitter: { card: "summary_large_image" },
};
export const viewport: Viewport = { themeColor: "#0f1a18", colorScheme: "dark" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={archivo.variable}>
      <body>{children}</body>
    </html>
  );
}
