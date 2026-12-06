import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = { title: "Age of Men — Campaign", description: "Live campaign map" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
