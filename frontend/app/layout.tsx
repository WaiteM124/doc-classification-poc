import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Document Classification POC",
  description: "Tiered calibrated document classification pipeline — executive demo",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
