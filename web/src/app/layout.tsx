import type { Metadata, Viewport } from "next";
import { Atkinson_Hyperlegible_Next, Source_Serif_4 } from "next/font/google";
import "./globals.css";

const atkinson = Atkinson_Hyperlegible_Next({ variable: "--font-atkinson", subsets: ["latin"] });
const serif = Source_Serif_4({ variable: "--font-source-serif", subsets: ["latin"], axes: ["opsz"] });

export const metadata: Metadata = {
  title: "Flyway Risk: where bird flu is likely to turn up next",
  description:
    "A weekly, county-level chance of a new H5N1 bird-flu detection in the next four weeks, explained in plain words and scored against what happened. A risk-awareness tool, not official guidance.",
};

export const viewport: Viewport = { themeColor: "#12130f" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${atkinson.variable} ${serif.variable} h-full antialiased`}>
      <body className="min-h-full">{children}</body>
    </html>
  );
}
