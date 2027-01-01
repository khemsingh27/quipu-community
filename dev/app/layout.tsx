import type { ReactNode } from "react";
import "./globals.css";

export const metadata = {
  title: "Quipu Community · Database Studio",
  icons: { icon: "/favicon.svg", apple: "/apple-touch-icon.svg" },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="contents">{children}</body>
    </html>
  );
}
