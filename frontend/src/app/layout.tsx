import type { ReactNode } from "react";
import "./globals.css";

export const metadata = {
  title: "OYSTA-Marida Management Portal",
  description: "Integrated Operations & Margin Control Platform",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="bg-slate-50 text-slate-900 antialiased">{children}</body>
    </html>
  );
}
