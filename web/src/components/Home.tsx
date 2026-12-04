"use client";

import { Pause, Play } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import FlywayMap, { loadGeo, type Geo } from "./FlywayMap";
import ForecastPanel from "./ForecastPanel";
import { FluidTabs } from "./watermelon/fluid-tabs";
import { EMBER_STOPS, STATE_NAME, pct, season, type Counties, type Forecast, type Target, type Week } from "@/lib/data";

const EMBER = ["bg-ember-0", "bg-ember-1", "bg-ember-2", "bg-ember-3", "bg-ember-4", "bg-ember-5"];
const REPORT_PDF = "https://www.aphis.usda.gov/sites/default/files/pos-hpai-report-sick-birds.508.pdf";
const APHIS_AI = "https://www.aphis.usda.gov/livestock-poultry-disease/avian/avian-influenza";

function fmtDay(iso: string) {
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

const WEEK_MS = 1400; // replay speed: time the slider takes to cross one week

export default function Home() {
  const [geo, setGeo] = useState<Geo | null>(null);
  const [c, setC] = useState<Counties | null>(null);
  const [f, setF] = useState<Forecast | null>(null);
  const [weeks, setWeeks] = useState<Week[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [target, setTarget] = useState<Target>("y_poultry");
  const [sel, setSel] = useState<number | null>(null);
  const [state, setState] = useState<string>("");
  const [frame, setFrame] = useState<number | null>(null); // replay week index; null = this week
  const [playing, setPlaying] = useState(false);
  const [pos, setPos] = useState<number | null>(null); // slider position in weeks while replaying (fractional, so it glides)
  const [stale, setStale] = useState(false);

  useEffect(() => {
    const j = (u: string) => fetch(u).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`${u}: ${r.status}`))));
    Promise.all([loadGeo(), j("/data/counties.json"), j("/data/forecast.json"), j("/data/weeks.json")])
      .then(([g, cc, ff, ww]) => {
        setGeo(g);
        setC(cc);
        setF(ff);
        setWeeks(ww);
        setStale((Date.now() - new Date(`${(ff as Forecast).week}T00:00:00Z`).getTime()) / 864e5 > 10);
        const fips = new URLSearchParams(window.location.search).get("county");
        const i = fips ? (cc as Counties).fips.indexOf(fips) : -1;
        if (i >= 0) {
          setSel(i);
          setState((cc as Counties).state[i]);
        }
      })
      .catch((e) => setErr(String(e)));
  }, []);

  // replay: the slider glides through the stored weeks (the map changes as it crosses each week), then returns to this week
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      const p = (now - t0) / WEEK_MS;
      if (p >= weeks.length) {
        setPlaying(false);
        setPos(null);
        setFrame(null);
        return;
      }
      setPos(p);
      setFrame(Math.floor(p)); // same value is a no-op, so the map redraws once per week
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, weeks.length]);

  const pick = (i: number | null) => {
    setSel(i);
    if (i != null && c) setState(c.state[i]);
    const u = new URL(window.location.href);
    if (i != null && c) u.searchParams.set("county", c.fips[i]);
    else u.searchParams.delete("county");
    window.history.replaceState(null, "", u);
  };

  const states = useMemo(() => (c ? [...new Set(c.state)].sort((a, b) => (STATE_NAME[a] ?? a).localeCompare(STATE_NAME[b] ?? b)) : []), [c]);
  const inState = useMemo(
    () => (c && state ? c.fips.map((_, i) => i).filter((i) => c.state[i] === state).sort((a, b) => c.name[a].localeCompare(c.name[b])) : []),
    [c, state],
  );
  const top = useMemo(() => {
    if (!f || !c) return [];
    const p = f.forecast[target].p;
    return p.map((_, i) => i).sort((a, b) => p[b] - p[a]).slice(0, 8);
  }, [f, c, target]);

  if (err) return <p className="p-6 text-alert">The forecast could not be loaded ({err}). Try again in a minute.</p>;

  const wk = frame != null ? weeks[frame] : null;
  const risk = f ? (wk ? wk[target] : f.forecast[target].p) : null;
  const shownWeek = wk?.week ?? f?.week ?? "";
  const dets = wk ? wk.detections : weeks.length ? weeks[weeks.length - 1].detections : [];

  return (
    <div className="mx-auto flex max-w-[1500px] flex-col">
      <header className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 md:px-6">
        <Link href="/" className="font-serif text-xl font-semibold text-fg no-underline">Flyway Risk</Link>
        <nav aria-label="Main" className="flex items-center gap-4 text-sm">
          <a href="#how">How it works</a>
          <Link href="/scorecard">Scorecard</Link>
          <a href="#report">Report sick birds</a>
        </nav>
      </header>

      <main className="grid gap-0 lg:grid-cols-[minmax(0,1fr)_400px]">
        <section aria-label="Map" className="relative flex flex-col">
          <div className="px-4 pb-3 md:px-6">
            <h1 className="max-w-3xl text-3xl leading-tight md:text-4xl">Where H5N1 bird flu is likely to turn up next</h1>
            <p className="mt-2 max-w-3xl text-muted">
              The chance of a new confirmed detection in each US county over the next four weeks, from where the virus was found
              recently, which way the birds are flying, the season, weather and poultry. A risk-awareness tool: not a confirmed case,
              and not official guidance.
            </p>
          </div>
          <div className="relative h-[58vh] min-h-[340px] border-y border-line lg:h-[min(72vh,760px)] lg:rounded-r-[12px] lg:border-r">
            {geo && c ? (
              <FlywayMap
                geo={geo}
                counties={c}
                risk={risk}
                detections={dets}
                selected={sel}
                focusState={sel != null ? c.state[sel] : state || null}
                direction={season(shownWeek || "2026-12-01")}
                onPick={pick}
                label={`Map of the chance of a new H5N1 ${target === "y_poultry" ? "poultry flock" : ""} detection by county, week of ${fmtDay(shownWeek || "2026-12-01")}`}
              />
            ) : (
              <div className="grid h-full place-items-center text-faint">Drawing the flyways…</div>
            )}
            {/* legend */}
            <div className="pointer-events-none absolute bottom-3 left-3 rounded-[10px] border border-line bg-surface/95 p-3 text-xs md:left-4">
              <p className="mb-1.5 font-semibold text-muted">Chance in the next 4 weeks</p>
              <div className="flex items-center gap-0.5">
                {EMBER.map((cls, k) => (
                  <span key={cls} className="flex flex-col items-center gap-1">
                    <span className={`h-2.5 w-8 ${cls} ${k === 0 ? "border border-line" : ""}`} />
                    <span className="tnum text-faint">{k === 0 ? "0" : pct(EMBER_STOPS[k - 1])}</span>
                  </span>
                ))}
              </div>
              <p className="mt-2 flex items-center gap-3 text-faint">
                <span className="flex items-center gap-1.5"><span className="inline-block size-2.5 rounded-full border-[1.5px] border-reed" />wild bird</span>
                <span className="flex items-center gap-1.5"><span className="inline-block size-2 rotate-45 bg-fg" />poultry flock</span>
                <span>confirmed {wk ? "that week" : "last week"}</span>
              </p>
            </div>
          </div>

          <p className="px-4 pt-3 text-sm text-faint sm:hidden">Dashed lines split the flyways, west to east: Pacific, Central, Mississippi, Atlantic.</p>

          {/* replay strip: last weeks' detections becoming this week's odds */}
          <div className="flex flex-wrap items-center gap-3 px-4 py-3 md:px-6">
            <button
              className="btn flex items-center gap-2"
              onClick={() => {
                if (playing) {
                  setPlaying(false);
                  setPos(null);
                } else {
                  setFrame(0);
                  setPlaying(true);
                }
              }}
              aria-pressed={playing}
              disabled={!weeks.length}
            >
              {playing ? <Pause size={16} aria-hidden /> : <Play size={16} aria-hidden />}
              {playing ? "Pause" : `Replay the last ${weeks.length} weeks`}
            </button>
            <label className="flex min-w-[220px] flex-1 items-center gap-3 text-sm text-muted">
              <span className="sr-only">Week shown on the map</span>
              <input
                type="range"
                min={0}
                max={weeks.length}
                step={playing ? "any" : 1}
                value={pos ?? frame ?? weeks.length}
                onChange={(e) => {
                  setPlaying(false);
                  setPos(null);
                  const v = Number(e.target.value);
                  setFrame(v >= weeks.length ? null : v);
                }}
                className="w-full accent-[#8ea6f5]"
                aria-valuetext={`Week of ${fmtDay(shownWeek || "2026-12-01")}`}
              />
              <span className="tnum whitespace-nowrap text-fg">
                {wk ? `Week of ${fmtDay(wk.week)}` : f ? `This week, ${fmtDay(f.week)}` : ""}
              </span>
            </label>
          </div>
        </section>

        <aside className="flex flex-col gap-5 border-line px-4 py-4 md:px-6 lg:border-l" aria-label="County forecast">
          {stale && f && (
            <p role="status" className="rounded-[8px] border border-alert/60 p-3 text-sm text-alert">
              This forecast is for the week of {fmtDay(f.week)} and the weekly update has not run since. Treat it as out of date.
            </p>
          )}
          <FluidTabs
            label="What to forecast"
            tabs={[{ id: "y_poultry", label: "Poultry flocks" }, { id: "y_any", label: "Any detection" }]}
            value={target}
            onChange={(v) => setTarget(v as Target)}
          />
          <div className="grid grid-cols-2 gap-2">
            <label className="flex flex-col gap-1 text-sm text-muted">
              State
              <select
                className="field"
                value={state}
                onChange={(e) => {
                  setState(e.target.value);
                  pick(null);
                }}
              >
                <option value="">All states</option>
                {states.map((s) => (
                  <option key={s} value={s}>{STATE_NAME[s] ?? s}</option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-sm text-muted">
              County
              <select
                className="field"
                value={sel ?? ""}
                disabled={!state}
                onChange={(e) => pick(e.target.value === "" ? null : Number(e.target.value))}
              >
                <option value="">{state ? "Choose a county" : "Pick a state first"}</option>
                {inState.map((i) => (
                  <option key={i} value={i}>{c!.name[i]}</option>
                ))}
              </select>
            </label>
          </div>

          {f && c && sel != null ? (
            <ForecastPanel f={f} c={c} i={sel} target={target} weeks={weeks} />
          ) : f && c ? (
            <section aria-labelledby="top-h">
              <h2 id="top-h" className="text-2xl">Highest chances this week</h2>
              <p className="mt-1 text-sm text-muted">
                {target === "y_poultry" ? "A poultry flock confirmed" : "Any confirmed detection"} between {fmtDay(f.week)} and {fmtDay(f.until)}. Pick a county on the map or above to see why.
              </p>
              <ol className="mt-3 flex flex-col">
                {top.map((i, k) => (
                  <li key={i}>
                    <button
                      className="grid w-full grid-cols-[1.5rem_1fr_auto] items-baseline gap-2 border-t border-line py-2.5 text-left hover:bg-raised focus-visible:bg-raised"
                      onClick={() => pick(i)}
                    >
                      <span className="tnum text-faint">{k + 1}</span>
                      <span>{c.name[i]}, {c.state[i]}</span>
                      <span className="tnum font-semibold">{pct(f.forecast[target].p[i])}</span>
                    </button>
                  </li>
                ))}
              </ol>
              <p className="mt-3 text-xs text-faint">Data through {fmtDay(f.data_through)} (USDA APHIS). Updated every Monday.</p>
            </section>
          ) : (
            <p className="text-faint">Loading this week&apos;s forecast…</p>
          )}
        </aside>
      </main>

      <How f={f} />

      <footer id="report" className="mt-8 border-t border-line px-4 py-8 md:px-6">
        <div className="grid max-w-5xl gap-6 md:grid-cols-2">
          <div>
            <h2 className="text-xl">Seen sick or dead birds?</h2>
            <p className="mt-2 text-muted">
              This site cannot take reports, gives no health or safety advice, and its numbers are forecasts, never confirmed cases.
              To report sick or dead birds, see USDA&apos;s <a href={REPORT_PDF}>Report Sick Birds</a> page or contact your state animal
              health official or state wildlife agency. Confirmed cases are published by <a href={APHIS_AI}>USDA APHIS</a>.
            </p>
          </div>
          <div className="text-sm text-faint">
            <p>
              Not affiliated with USDA or any state agency. Detections: USDA APHIS public tables (wild birds, poultry flocks, livestock).
              Poultry: 2022 Census of Agriculture. Weather: Open-Meteo. Counties: US Census via us-atlas. Flyways: USFWS administrative
              flyways; flow paths are drawn schematically within them.
            </p>
            <p className="mt-2">Open source. Forecasts are scored every week on the <a href="/scorecard">scorecard</a>.</p>
          </div>
        </div>
      </footer>
    </div>
  );
}

function How({ f }: { f: Forecast | null }) {
  return (
    <section id="how" className="border-t border-line px-4 py-10 md:px-6">
      <h2 className="text-3xl">How a forecast is made</h2>
      <ol className="mt-6 grid max-w-6xl gap-6 md:grid-cols-4">
        {[
          ["Detections", "Every wild bird, poultry flock and dairy herd APHIS has confirmed since January 2022, placed in its county and dated by the day it was confirmed."],
          ["Along the flyway", "For each county: detections within 100 and 300 km, and 300 to 900 km up or down its flyway, in the last weeks; the same weeks in earlier years; temperature in the flyway's north."],
          ["Models, then a blend", "Gradient boosting learns how those signals turned into detections in the following four weeks. A self-exciting process, where each detection raises the odds nearby for a while, gives a second view. The two are blended with plain baselines (the county's last month and its seasonal record), with weights learned only from earlier weeks."],
          ["Scored honestly", "Every Monday since 2023 was replayed using only what was known that day. Both models are compared with 'same as last month' and the seasonal record, and live weeks are added as they finish."],
        ].map(([h, t], k) => (
          <li key={h} className="border-t border-reed/50 pt-3">
            <p className="tnum text-sm text-faint">Step {k + 1}</p>
            <h3 className="mt-1 text-lg">{h}</h3>
            <p className="mt-1.5 text-[0.95rem] text-muted">{t}</p>
          </li>
        ))}
      </ol>
      {f && (
        <p className="mt-6 max-w-3xl text-muted">
          Press <span className="text-fg">Replay</span> under the map to watch the last weeks play out: detections land as rings and diamonds, and
          the glow moves with them down the flyways into this week&apos;s odds.
        </p>
      )}
    </section>
  );
}
