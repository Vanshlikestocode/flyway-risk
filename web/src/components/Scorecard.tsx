"use client";

import ReactECharts from "echarts-for-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { FluidTabs } from "./watermelon/fluid-tabs";
import type { Target } from "@/lib/data";

type ModelKey = "published" | "gbm" | "hawkes" | "seasonal" | "persistence";
interface Bin { lo: number; hi: number; n: number; mean_p: number; observed: number; events: number }
interface ModelScore { brier: number; logloss: number; capture5: number; skill_vs_persistence: number; skill_vs_seasonal: number; calibration: Bin[] }
interface Result {
  rows: number;
  events: number;
  base_rate: number;
  models: Record<ModelKey, ModelScore>;
  by_season: ({ season: string; events: number } & Record<string, number | string>)[];
}
interface LiveWeek { week: string; status: "waiting" | "scored"; y_poultry?: Record<string, number>; y_any?: Record<string, number> }
interface Card {
  first_week: string;
  last_week: string;
  refit_every_weeks: number;
  results: Record<Target, Result>;
  live?: { since: string; weeks: LiveWeek[] };
}

export const MODEL_NAME: Record<ModelKey, string> = {
  published: "Published forecast (blend)",
  gbm: "Gradient boosting alone",
  hawkes: "Self-exciting process",
  seasonal: "Seasonal record",
  persistence: "Same as last month",
};
const MODEL_COLOR: Record<ModelKey, string> = { published: "#ee9a5e", gbm: "#fbd8b0", hawkes: "#8ea6f5", seasonal: "#c9b98a", persistence: "#9c9681" };
const ORDER: ModelKey[] = ["published", "gbm", "hawkes", "seasonal", "persistence"];

const f4 = (x: number) => x.toFixed(x < 0.01 ? 5 : 4);
const pc = (x: number, d = 0) => `${(x * 100).toFixed(d)}%`;
const day = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

export default function Scorecard() {
  const [card, setCard] = useState<Card | null>(null);
  const [target, setTarget] = useState<Target>("y_poultry");
  useEffect(() => {
    fetch("/data/scorecard.json").then((r) => r.json()).then(setCard);
  }, []);
  if (!card) return <p className="px-4 py-10 text-faint md:px-6">Loading the scorecard…</p>;
  const r = card.results[target];
  const best = ORDER.reduce((a, b) => (r.models[a].brier <= r.models[b].brier ? a : b));
  const g = r.models.published;
  const what = target === "y_poultry" ? "a poultry flock detection" : "any detection";
  const vsP = g.skill_vs_persistence;
  const wins = r.by_season.filter((x) => (x.published as number) < (x.persistence as number)).map((x) => x.season);
  const losses = r.by_season.filter((x) => (x.published as number) >= (x.persistence as number)).map((x) => x.season);
  const hot = g.calibration.filter((b) => b.n >= 200 && b.mean_p >= 0.05 && b.mean_p > 1.3 * b.observed).at(-1);

  const calib = {
    animation: true,
    animationDuration: 700,
    grid: { left: 52, right: 16, top: 96, bottom: 48 },
    tooltip: { trigger: "item", backgroundColor: "#1b1c17", borderColor: "#3a3b31", textStyle: { color: "#f1ecdf" },
      formatter: (p: { seriesName: string; data: [number, number, number] }) =>
        `${p.seriesName}<br/>forecast ${pc(p.data[0], 1)}, happened ${pc(p.data[1], 1)}<br/>${p.data[2].toLocaleString()} county-weeks` },
    xAxis: { type: "log", min: 0.001, max: 1, name: "Forecast chance", nameLocation: "middle", nameGap: 30,
      axisLabel: { color: "#9c9681", formatter: (v: number) => pc(v, v < 0.01 ? 1 : 0) }, axisLine: { lineStyle: { color: "#3a3b31" } }, splitLine: { show: false } },
    yAxis: { type: "log", min: 0.001, max: 1, name: "How often it happened", nameLocation: "middle", nameGap: 40,
      axisLabel: { color: "#9c9681", formatter: (v: number) => pc(v, v < 0.01 ? 1 : 0) }, splitLine: { lineStyle: { color: "#25261f" } } },
    series: [
      { type: "line", name: "Perfect", data: [[0.001, 0.001], [1, 1]], showSymbol: false, lineStyle: { color: "#6e6c5c", type: "dashed", width: 1 }, silent: true },
      ...ORDER.filter((m) => m !== "persistence").map((m) => ({
        type: "line",
        name: MODEL_NAME[m],
        data: r.models[m].calibration.filter((b) => b.observed > 0).map((b) => [b.mean_p, b.observed, b.n]),
        symbol: m === "published" ? "circle" : m === "gbm" ? "emptyCircle" : m === "hawkes" ? "diamond" : "triangle",
        symbolSize: (d: number[]) => Math.max(6, Math.min(16, Math.log10(d[2]) * 3)),
        lineStyle: { color: MODEL_COLOR[m], width: m === "published" ? 2.5 : 1.5, type: m === "gbm" ? "dotted" : "solid" },
        itemStyle: { color: MODEL_COLOR[m] },
      })),
    ],
    legend: { top: 0, textStyle: { color: "#c2bba6" }, itemGap: 16, data: ORDER.filter((m) => m !== "persistence").map((m) => MODEL_NAME[m]) },
  };

  return (
    <main className="mx-auto max-w-5xl px-4 py-8 md:px-6">
      <h1 className="text-4xl leading-tight">How often the forecasts were right</h1>
      <p className="mt-3 max-w-3xl text-muted">
        Every Monday from {day(card.first_week)} to {day(card.last_week)} was replayed with only what was known that morning: the models
        were refitted every {card.refit_every_weeks} weeks on outcomes already over, then asked about every county. The scores below are
        for those {r.rows.toLocaleString()} county-weeks, of which {r.events.toLocaleString()} ({pc(r.base_rate, 1)}) saw {what} in the
        following four weeks. Lower Brier score and log loss are better.
      </p>
      <FluidTabs
        className="mt-6 w-fit"
        label="Which forecast"
        tabs={[{ id: "y_poultry", label: "Poultry flocks" }, { id: "y_any", label: "Any detection" }]}
        value={target}
        onChange={(v) => setTarget(v as Target)}
      />

<section className="mt-6 max-w-3xl" aria-labelledby="vs-h">
        <h2 id="vs-h" className="text-2xl">Against &ldquo;same as last month&rdquo;</h2>
        <p className="mt-2 font-serif text-xl leading-snug">
          {vsP >= 0
            ? `Over all ${r.by_season.length} seasons, the published forecast's Brier score was ${pc(vsP, 1)} lower (better) than "same as last month", the simplest baseline.`
            : `Over all ${r.by_season.length} seasons, the published forecast's Brier score was ${pc(-vsP, 1)} higher (worse) than "same as last month", the simplest baseline.`}
        </p>
        <ul className="mt-3 flex list-disc flex-col gap-2 pl-5 text-muted">
          <li>
            Seasons where it beat that baseline: {wins.length ? wins.join(", ") : "none"}. Seasons where it did not: {losses.length ? losses.join(", ") : "none"}.
            {losses.includes("2022-23") && " The 2022-23 season was forecast with under a year of history, and its first 26 weeks used gradient boosting before the blend could be fitted."}
          </li>
          <li>
            Lowest Brier score overall: {best === "published" ? "the published forecast" : `${MODEL_NAME[best].toLowerCase()} (${f4(r.models[best].brier)}, against ${f4(g.brier)} for the published forecast)`}.
          </li>
          <li>
            Log loss, which punishes confident misses harder: published {f4(g.logloss)}, same as last month {f4(r.models.persistence.logloss)}.
          </li>
          <li>
            In an average week, the 5% of counties it ranked riskiest held {pc(g.capture5)} of the counties where {what} followed; for &ldquo;same as last month&rdquo; it was {pc(r.models.persistence.capture5)}.
          </li>
          {hot && (
            <li>
              It is too confident at the top: forecasts averaging {pc(hot.mean_p)} came true {pc(hot.observed)} of the time. Treat high chances as &ldquo;well above usual&rdquo;, not as exact odds.
            </li>
          )}
        </ul>
      </section>

      <div className="relative mt-6 overflow-x-auto">
        <table className="w-full min-w-[560px] border-collapse text-left text-sm">
          <caption className="sr-only">Backtest scores by model</caption>
          <thead className="text-faint">
            <tr className="border-b border-line">
              <th className="py-2 pr-3 font-normal">Model</th>
              <th className="py-2 pr-3 text-right font-normal">Brier</th>
              <th className="py-2 pr-3 text-right font-normal">Log loss</th>
              <th className="py-2 pr-3 text-right font-normal">Top 5% holds</th>
              <th className="py-2 text-right font-normal">vs same as last month</th>
            </tr>
          </thead>
          <tbody className="tnum">
            {ORDER.map((m) => (
              <tr key={m} className={`border-b border-line ${m === best ? "text-fg" : "text-muted"}`}>
                <th scope="row" className="py-2.5 pr-3 font-normal">
                  <span className="mr-2 inline-block size-2.5 rounded-full align-middle" style={{ background: MODEL_COLOR[m] }} aria-hidden />
                  {MODEL_NAME[m]}
                  {m === best && <span className="ml-2 text-xs text-faint">lowest error</span>}
                </th>
                <td className="py-2.5 pr-3 text-right">{f4(r.models[m].brier)}</td>
                <td className="py-2.5 pr-3 text-right">{f4(r.models[m].logloss)}</td>
                <td className="py-2.5 pr-3 text-right">{pc(r.models[m].capture5)}</td>
                <td className="py-2.5 text-right">{m === "persistence" ? "reference" : `${r.models[m].skill_vs_persistence >= 0 ? "" : "−"}${pc(Math.abs(r.models[m].skill_vs_persistence))} ${r.models[m].skill_vs_persistence >= 0 ? "lower" : "higher"}`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <section className="mt-10" aria-labelledby="cal-h">
        <h2 id="cal-h" className="text-2xl">Calibration: when it says 5%, does it happen about 5% of the time?</h2>
        <p className="mt-2 max-w-3xl text-muted">
          Forecasts grouped by chance (log scales). Points on the dashed line are perfectly calibrated; above it, detections happened more
          often than forecast. Larger points hold more county-weeks.
        </p>
        <div className="panel mt-4 p-2">
          <ReactECharts option={calib} style={{ height: 470 }} notMerge opts={{ renderer: "svg" }} />
        </div>
        <details className="mt-3 text-sm text-muted">
          <summary className="cursor-pointer">The numbers behind the chart</summary>
          <table className="tnum mt-2 w-full max-w-xl text-left">
            <thead className="text-faint"><tr><th className="font-normal">Forecast range</th><th className="text-right font-normal">County-weeks</th><th className="text-right font-normal">Mean forecast</th><th className="text-right font-normal">Happened</th></tr></thead>
            <tbody>
              {g.calibration.map((b) => (
                <tr key={b.lo} className="border-t border-line"><td>{pc(b.lo, 1)} to {pc(b.hi, 1)}</td><td className="text-right">{b.n.toLocaleString()}</td><td className="text-right">{pc(b.mean_p, 2)}</td><td className="text-right">{pc(b.observed, 2)}</td></tr>
              ))}
            </tbody>
          </table>
        </details>
      </section>

      <section className="mt-10" aria-labelledby="season-h">
        <h2 id="season-h" className="text-2xl">Season by season</h2>
        <p className="mt-2 max-w-3xl text-muted">Brier score per surveillance year (July to June). The lowest in each row is marked.</p>
        <div className="relative mt-4 overflow-x-auto">
          <table className="tnum w-full min-w-[560px] text-left text-sm">
            <thead className="text-faint">
              <tr className="border-b border-line">
                <th className="py-2 pr-3 font-normal">Season</th>
                <th className="py-2 pr-3 text-right font-normal">Counties with {target === "y_poultry" ? "a flock" : "a detection"}</th>
                {ORDER.map((m) => <th key={m} className="py-2 pr-3 text-right font-normal">{MODEL_NAME[m].replace(" forecast (blend)", "").replace(" alone", "")}</th>)}
              </tr>
            </thead>
            <tbody>
              {r.by_season.map((s) => {
                const low = ORDER.reduce((a, b) => ((s[a] as number) <= (s[b] as number) ? a : b));
                return (
                  <tr key={s.season} className="border-b border-line">
                    <td className="whitespace-nowrap py-2 pr-3">{s.season}</td>
                    <td className="py-2 pr-3 text-right">{s.events.toLocaleString()}</td>
                    {ORDER.map((m) => (
                      <td key={m} className={`py-2 pr-3 text-right ${m === low ? "font-semibold text-fg" : "text-muted"}`}>
                        {f4(s[m] as number)}{m === low && <span className="sr-only"> (lowest)</span>}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <section className="mt-10" aria-labelledby="live-h">
        <h2 id="live-h" className="text-2xl">Live weeks</h2>
        <p className="mt-2 max-w-3xl text-muted">
          Forecasts published since {card.live ? day(card.live.since) : "launch"}, scored once their four weeks (and a week for APHIS to post
          results) are over. Nothing here can be tuned after the fact.
        </p>
        <ul className="mt-4 flex flex-col">
          {(card.live?.weeks ?? []).map((w) => (
            <li key={w.week} className="tnum grid grid-cols-[8rem_1fr] gap-3 border-t border-line py-2.5 text-sm">
              <span>{day(w.week)}</span>
              {w.status === "scored" && w[target] ? (
                <span className="text-muted">
                  {w[target]!.events} counties with {target === "y_poultry" ? "a flock" : "a detection"}. Brier: published {f4(w[target]!.published)}, same as last
                  month {f4(w[target]!.persistence)}, seasonal {f4(w[target]!.seasonal)}.
                </span>
              ) : (
                <span className="text-faint">Waiting for the four weeks to finish.</span>
              )}
            </li>
          ))}
        </ul>
      </section>

      <section className="mt-10 max-w-3xl text-muted" aria-labelledby="limits-h">
        <h2 id="limits-h" className="text-2xl text-fg">What this cannot see</h2>
        <ul className="mt-3 flex list-disc flex-col gap-2 pl-5">
          <li>Wild-bird detections depend on where people look: hunter-harvest sampling and carcass reports cluster where hunters and agencies are. A county with no sampling can have virus and no detections.</li>
          <li>APHIS dates wild-bird detections by the laboratory test, often two weeks or more after the bird was collected, and backfills results. The backtest uses today&apos;s tables, so it may know slightly more about the past than a forecaster did at the time.</li>
          <li>Dairy herds are published by state only, and poultry density comes from 2022 sales, not live bird counts.</li>
          <li>Flyway membership follows the USFWS administrative flyways; real birds cross between them.</li>
          <li>This is a risk-awareness tool. It is not official guidance and never a confirmed case.</li>
        </ul>
      </section>
      <p className="mt-10 text-sm"><Link href="/">Back to the map</Link></p>
    </main>
  );
}
