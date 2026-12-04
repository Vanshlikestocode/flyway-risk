"use client";

import Link from "next/link";
import CountUp from "./reactbits/CountUp";
import { pct, pts, reasons, STATE_NAME, type Counties, type Forecast, type Target, type Week } from "@/lib/data";

function fmtDay(iso: string) {
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

interface Props {
  f: Forecast;
  c: Counties;
  i: number;
  target: Target;
  weeks: Week[];
}

export default function ForecastPanel({ f, c, i, target, weeks }: Props) {
  const tf = f.forecast[target];
  const bp = tf.p[i];
  const rank = tf.rank[i] / 10;
  const rs = reasons(f, c, i, target);
  const ranked = rs.filter((r) => r.group !== "context");
  const context = rs.filter((r) => r.group === "context");
  const what = target === "y_poultry" ? "a poultry flock" : "a wild bird or poultry flock";

  // the county's recent weeks: what the forecast said, and whether a detection followed in that week
  const hist = weeks.map((w) => ({
    week: w.week,
    p: w[target][i],
    hit: w.detections.some(([fips, kind]) => fips === c.fips[i] && (target === "y_any" || kind === "poultry")),
  }));
  const maxP = Math.max(...hist.map((h) => h.p), bp, 100);

  return (
    <section aria-labelledby="county-h" className="flex flex-col gap-5">
      <header>
        <h2 id="county-h" className="text-2xl leading-tight">
          {c.name[i]} County, {STATE_NAME[c.state[i]] ?? c.state[i]}
        </h2>
        <p className="mt-0.5 text-sm text-faint">{c.flyway[i]} Flyway</p>
      </header>

      <div>
        <p className="font-serif text-6xl font-semibold leading-none tnum" aria-live="polite">
          {bp < 10 ? "<0.1" : <CountUp key={`${c.fips[i]}-${target}`} to={bp / 100} decimals={bp < 1000 ? 1 : 0} duration={0.7} trigger="load" />}
          <span className="text-4xl">%</span>
        </p>
        <p className="mt-2 text-muted">
          chance that {what} in this county is confirmed with H5N1 between {fmtDay(f.week)} and {fmtDay(f.until)}.
        </p>
        <p className="mt-1 text-sm text-faint">
          {rank >= 99.95 ? "The highest chance of any US county this week." : rank >= 50 ? `Higher than ${Math.min(99, Math.floor(rank))}% of US counties this week.` : `Lower than ${Math.ceil(100 - rank)}% of US counties this week.`}
        </p>
        {bp >= 500 && (
          <p className="mt-1 text-sm text-faint">
            Chances this high have come true less often than stated in the backtest. Read it as well above usual, not as exact odds.{" "}
            <Link href="/scorecard">See the scorecard</Link>
          </p>
        )}
      </div>

      <div>
        <h3 className="text-lg">Why</h3>
        <ul className="mt-2 flex flex-col gap-3">
          {ranked.map((r) => (
            <li key={r.group} className="grid grid-cols-[1fr_auto] gap-3 border-t border-line pt-3">
              <span className="text-[0.95rem] leading-snug">{r.text}</span>
              {r.delta != null && (
                <span
                  className="tnum self-start rounded-[6px] border border-line px-1.5 py-0.5 text-xs text-muted"
                  title="How much the chance drops if the model is shown this part as quiet"
                >
                  {pts(r.delta)}
                </span>
              )}
            </li>
          ))}
          {context.map((r) => (
            <li key={r.text} className="border-t border-line pt-3 text-[0.95rem] leading-snug text-muted">
              {r.text}
            </li>
          ))}
        </ul>
        <p className="mt-3 text-xs text-faint">
          Points show how far the chance falls when the model sees that part as quiet. They overlap, so they do not add up exactly.
        </p>
      </div>

      <div>
        <h3 className="text-lg">This county, week by week</h3>
        <ol className="mt-3 flex h-20 items-end gap-1" aria-label="Forecast for each of the last weeks, and whether a detection followed">
          {hist.map((h) => (
            <li key={h.week} className="flex h-full flex-1 flex-col items-center justify-end gap-1" title={`${fmtDay(h.week)}: ${pct(h.p)}${h.hit ? ", detection that week" : ""}`}>
              <span className="sr-only">{`${fmtDay(h.week)}: ${pct(h.p)}${h.hit ? ", detection that week" : ""}`}</span>
              <span className="w-full rounded-t-[3px] bg-ember-3" style={{ height: `${Math.max(2, (h.p / maxP) * 64)}px` }} />
              <span className={`size-2 rotate-45 ${h.hit ? "bg-fg" : "bg-transparent"}`} aria-hidden />
            </li>
          ))}
          <li className="flex h-full flex-1 flex-col items-center justify-end gap-1" title={`This week: ${pct(bp)}`}>
            <span className="sr-only">This week: {pct(bp)}</span>
            <span className="w-full rounded-t-[3px] bg-speculum" style={{ height: `${Math.max(2, (bp / maxP) * 64)}px` }} />
            <span className="size-2" aria-hidden />
          </li>
        </ol>
        <p className="mt-2 text-xs text-faint">
          Bars: the forecast each Monday (blue is this week). Diamond: {target === "y_poultry" ? "a flock" : "a detection"} confirmed here that week.
        </p>
      </div>

      <div className="text-sm text-muted">
        <p>
          The chance above blends four models for this county: gradient boosting {pct(tf.gbm[i])}, the self-exciting process {pct(tf.hawkes[i])}, its last month {pct(tf.persistence[i])} and its seasonal record {pct(tf.seasonal[i])}.{" "}
          <a href="/scorecard">How each has scored</a>
        </p>
      </div>
    </section>
  );
}
