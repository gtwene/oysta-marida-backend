import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { OfflineConnectivityManager } from "../components/OfflineConnectivityManager";
import "./globals.css";

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export const metadata: Metadata = {
  metadataBase: new URL("https://oysta-marida-frontend.vercel.app"),
  title: "OYSTA-Marida Management Portal",
  description: "Integrated Operations & Margin Control Platform",
  icons: {
    icon: "/oysta-mark.png",
    shortcut: "/oysta-mark.png",
    apple: "/oysta-mark.png",
  },
  openGraph: {
    title: "OYSTA-Marida Management Portal",
    description: "Integrated Operations & Margin Control Platform",
    url: "https://oysta-marida-frontend.vercel.app",
    siteName: "OYSTA-Marida",
    type: "website",
    images: [
      {
        url: "/oysta-logo.png",
        width: 1729,
        height: 511,
        alt: "OYSTA-Marida Logo",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "OYSTA-Marida Management Portal",
    description: "Integrated Operations & Margin Control Platform",
    images: ["/oysta-logo.png"],
  },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="bg-slate-50 text-slate-900 antialiased">
        <OfflineConnectivityManager />
        {children}
      </body>
    </html>
  );
}
