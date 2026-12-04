import type { Metadata } from "next";
import Link from "next/link";
import Scorecard from "@/components/Scorecard";

export const metadata: Metadata = {
  title: "Scorecard: how often Flyway Risk was right",
  description: "Rolling-origin backtest of the weekly county bird-flu forecast since 2023, against 'same as last month' and the seasonal record, plus live weeks.",
};

export default function Page() {
  return (
    <>
      <header className="mx-auto flex max-w-5xl items-center justify-between px-4 py-3 md:px-6">
        <Link href="/" className="font-serif text-xl font-semibold text-fg no-underline">Flyway Risk</Link>
        <Link href="/" className="text-sm">Map</Link>
      </header>
      <Scorecard />
    </>
  );
}
