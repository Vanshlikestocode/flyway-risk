// Types for the JSON the Python engine exports, and the plain-words reasons built from it.

export type Target = "y_poultry" | "y_any";
export type Kind = "wild" | "poultry";
export type Group = "nearby" | "flyway" | "history" | "season";

export interface Counties {
  fips: string[];
  name: string[];
  state: string[];
  flyway: string[];
  lon: number[];
  lat: number[];
}

export interface TargetForecast {
  p: number[]; // basis points (1/10000)
  rank: number[]; // per mille of counties at or below
  delta: Record<Group, number[]>; // basis points the group adds
  gbm: number[];
  hawkes: number[];
  seasonal: number[];
  persistence: number[];
}

export type Nearest = [km: number, bearing: number, kind: Kind, fips: string, date: string] | null;

export interface Facts {
  r100_wild_4w: number[];
  r100_poultry_4w: number[];
  r300_wild_4w: number[];
  r300_poultry_4w: number[];
  north_wild_2w: number[];
  north_poultry_2w: number[];
  south_wild_2w: number[];
  south_poultry_2w: number[];
  own_wild_52w: number[];
  own_poultry_52w: number[];
  since_wild: number[];
  since_poultry: number[];
  flyway_wild_2w: number[];
  flyway_poultry_2w: number[];
  tmean: number[];
  flyway_north_tmin: number[];
  state_dairy_8w: number[];
  poultry_usd: number[]; // USD millions, -1 when withheld
  nearest: Nearest[];
}

export interface Forecast {
  week: string;
  until: string;
  data_through: string;
  generated: string;
  targets: Record<Target, string>;
  forecast: Record<Target, TargetForecast>;
  facts: Facts;
  flyway_season: Record<Target, Record<string, number | null>>;
}

export interface Week {
  week: string;
  detections: [fips: string, kind: Kind, date: string][];
  y_poultry: number[];
  y_any: number[];
}

export const TARGET_LABEL: Record<Target, string> = {
  y_poultry: "Poultry flock",
  y_any: "Any detection",
};

export const STATE_NAME: Record<string, string> = {
  AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado", CT: "Connecticut",
  DE: "Delaware", DC: "District of Columbia", FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho", IL: "Illinois",
  IN: "Indiana", IA: "Iowa", KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland",
  MA: "Massachusetts", MI: "Michigan", MN: "Minnesota", MS: "Mississippi", MO: "Missouri", MT: "Montana",
  NE: "Nebraska", NV: "Nevada", NH: "New Hampshire", NJ: "New Jersey", NM: "New Mexico", NY: "New York",
  NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma", OR: "Oregon", PA: "Pennsylvania",
  RI: "Rhode Island", SC: "South Carolina", SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah",
  VT: "Vermont", VA: "Virginia", WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming",
};

/** "7.4%" / "0.3%" / "<0.1%" from basis points. */
export function pct(bp: number): string {
  if (bp < 10) return "<0.1%";
  return `${(bp / 100).toFixed(bp < 1000 ? 1 : 0)}%`;
}

/** Signed percentage points from basis points, e.g. "+2.1 pts". */
export function pts(bp: number): string {
  const v = bp / 100;
  return `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(Math.abs(v) < 1 ? 2 : 1)} pts`;
}

const DIRS = ["north", "northeast", "east", "southeast", "south", "southwest", "west", "northwest"];
export function compass(deg: number): string {
  return DIRS[Math.round(((deg % 360) + 360) % 360 / 45) % 8];
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

function date(iso: string): string {
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

/** Migration direction for a Monday: fall/winter birds move south, spring north, summer neither. */
export function season(isoWeek: string): "fall" | "spring" | "summer" {
  const m = new Date(`${isoWeek}T12:00:00Z`).getUTCMonth() + 1;
  if (m >= 8 || m <= 1) return "fall";
  if (m >= 2 && m <= 5) return "spring";
  return "summer";
}

export interface Reason {
  group: Group | "context";
  text: string;
  delta?: number; // basis points the model attributes to this group
}

/** Plain-words reasons for county i, ordered by how much each part moves the model's chance. */
export function reasons(f: Forecast, c: Counties, i: number, target: Target): Reason[] {
  const x = f.facts;
  const d = f.forecast[target].delta;
  const fw = c.flyway[i];
  const out: Reason[] = [];

  // nearby
  const w100 = x.r100_wild_4w[i], p100 = x.r100_poultry_4w[i], w300 = x.r300_wild_4w[i], p300 = x.r300_poultry_4w[i];
  const parts: string[] = [];
  if (w100 + p100 > 0) parts.push(`${list(w100, p100)} within 100 km in the past 4 weeks`);
  if (w300 + p300 > 0) parts.push(`${list(w300, p300)} 100 to 300 km away`);
  let nearby = parts.length ? cap(parts.join("; ")) + "." : "No detections within 300 km in the past 4 weeks.";
  const n = x.nearest[i];
  if (n && n[0] <= 600) {
    const where = n[3] === c.fips[i] ? "in this county" : `${n[0]} km to the ${compass(n[1])} (${countyLabel(c, n[3])})`;
    nearby += ` The closest was a ${n[2] === "wild" ? "wild bird" : "poultry flock"} ${where}, confirmed ${date(n[4])}.`;
  }
  out.push({ group: "nearby", text: nearby, delta: d.nearby[i] });

  // upstream along the flyway
  const s = season(f.week);
  if (s !== "summer") {
    const up = s === "fall" ? x.north_wild_2w[i] + x.north_poultry_2w[i] : x.south_wild_2w[i] + x.south_poultry_2w[i];
    const dir = s === "fall" ? "north" : "south";
    out.push({
      group: "flyway",
      delta: d.flyway[i],
      text:
        up > 0
          ? `${plural(up, "detection")} 300 to 900 km ${dir} along the ${fw} Flyway in the past 2 weeks: that is where birds arriving now are coming from.`
          : `No detections 300 to 900 km ${dir} along the ${fw} Flyway in the past 2 weeks, where birds arriving now are coming from.`,
    });
  }

  // the county's own record
  const own = x.own_wild_52w[i] + x.own_poultry_52w[i];
  const since = Math.min(x.since_wild[i], x.since_poultry[i]);
  out.push({
    group: "history",
    delta: d.history[i],
    text:
      own > 0
        ? `This county had ${plural(own, "detection")} in the past year (${plural(x.own_poultry_52w[i], "flock")}); the last was ${since <= 1 ? "last week" : `${since} weeks ago`}.`
        : since < 260
          ? `No detections here in the past year; the last was ${Math.round(since / 52)} years ago.`
          : "No detections recorded in this county since 2022.",
  });

  // season
  const rate = f.flyway_season[target][fw];
  if (rate != null) {
    out.push({
      group: "season",
      delta: d.season[i],
      text: `In earlier years, ${(rate * 100).toFixed(1)}% of ${fw} Flyway counties had ${target === "y_poultry" ? "a flock detection" : "a detection"} in these same four weeks.`,
    });
  }
  out.sort((a, b) => (b.delta ?? 0) - (a.delta ?? 0));

  // context the model also uses (not ranked)
  const usd = x.poultry_usd[i];
  if (usd >= 25) out.push({ group: "context", text: `A large poultry county: about $${Math.round(usd)} million of poultry and egg sales (2022 census).` });
  if (s === "fall" && x.flyway_north_tmin[i] > -90 && x.flyway_north_tmin[i] < 0)
    out.push({ group: "context", text: `Nights reached ${Math.round(x.flyway_north_tmin[i])}°C in the flyway's northern states last week; freezing water pushes waterfowl south.` });
  if (x.state_dairy_8w[i] > 0)
    out.push({ group: "context", text: `${plural(x.state_dairy_8w[i], "dairy herd")} confirmed in ${STATE_NAME[c.state[i]] ?? c.state[i]} in the past 8 weeks (reported by state only).` });
  return out;
}

function list(wild: number, flocks: number): string {
  const a = [];
  if (wild) a.push(plural(wild, "wild-bird detection"));
  if (flocks) a.push(plural(flocks, "poultry flock"));
  return a.join(" and ");
}

function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function countyLabel(c: Counties, fips: string): string {
  const i = c.fips.indexOf(fips);
  return i < 0 ? fips : `${c.name[i]}, ${c.state[i]}`;
}

/** Index of the ember step (0-5) for a chance in basis points; thresholds are fixed so colours mean the same every week. */
export const EMBER_STOPS = [50, 150, 400, 1000, 2500]; // 0.5%, 1.5%, 4%, 10%, 25%
export function emberStep(bp: number): number {
  let k = 0;
  while (k < EMBER_STOPS.length && bp >= EMBER_STOPS[k]) k++;
  return k;
}
