import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Training Log",
  description: "Your prescribed training and the work you recorded.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body suppressHydrationWarning>{children}</body>
    </html>
  );
}
