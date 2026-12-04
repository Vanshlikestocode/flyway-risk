// node --experimental-strip-types --test src/lib/data.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { compass, emberStep, pct, pts, reasons, season, type Counties, type Forecast } from "./data.ts";

test("formatting", () => {
  assert.equal(pct(5), "<0.1%");
  assert.equal(pct(742), "7.4%");
  assert.equal(pct(2500), "25%");
  assert.equal(pts(-30), "−0.30 pts");
  assert.equal(pts(210), "+2.1 pts");
  assert.equal(compass(0), "north");
  assert.equal(compass(350), "north");
  assert.equal(compass(135), "southeast");
});

test("ember steps are fixed thresholds", () => {
  assert.deepEqual([0, 49, 50, 149, 400, 999, 1000, 2500, 9000].map(emberStep), [0, 0, 1, 1, 3, 3, 4, 5, 5]);
});

test("migration direction by month", () => {
  assert.equal(season("2026-11-30"), "fall");
  assert.equal(season("2026-03-02"), "spring");
  assert.equal(season("2026-07-06"), "summer");
});

const c: Counties = { fips: ["27001", "27003"], name: ["Aitkin", "Anoka"], state: ["MN", "MN"], flyway: ["Mississippi", "Mississippi"], lon: [-93.4, -93.2], lat: [46.6, 45.3] };
const z = [0, 0];
const f: Forecast = {
  week: "2026-11-30",
  until: "2026-12-27",
  data_through: "2026-11-30",
  generated: "",
  targets: { y_poultry: "", y_any: "" },
  forecast: {
    y_poultry: { p: [800, 20], rank: [990, 10], delta: { nearby: [400, 0], flyway: [150, 0], history: [-20, 0], season: [90, 0] }, gbm: z, hawkes: z, seasonal: z, persistence: z },
    y_any: { p: z, rank: z, delta: { nearby: z, flyway: z, history: z, season: z }, gbm: z, hawkes: z, seasonal: z, persistence: z },
  },
  facts: {
    r100_wild_4w: [3, 0], r100_poultry_4w: [1, 0], r300_wild_4w: [0, 0], r300_poultry_4w: [0, 0],
    north_wild_2w: [5, 0], north_poultry_2w: [0, 0], south_wild_2w: z, south_poultry_2w: z,
    own_wild_52w: [2, 0], own_poultry_52w: [1, 0], since_wild: [3, 260], since_poultry: [10, 260],
    flyway_wild_2w: z, flyway_poultry_2w: z, tmean: z, flyway_north_tmin: [-12, -12], state_dairy_8w: [0, 0],
    poultry_usd: [120, -1], nearest: [[180, 0, "poultry", "27003", "2026-11-24"], null],
  },
  flyway_season: { y_poultry: { Mississippi: 0.012 }, y_any: { Mississippi: 0.05 } },
};

test("reasons are ordered by the model's attribution and read in plain words", () => {
  const r = reasons(f, c, 0, "y_poultry");
  assert.deepEqual(r.filter((x) => x.group !== "context").map((x) => x.group), ["nearby", "flyway", "season", "history"]);
  assert.match(r[0].text, /3 wild-bird detections and 1 poultry flock within 100 km/);
  assert.match(r[0].text, /180 km to the north \(Anoka, MN\)/);
  assert.match(r[1].text, /5 detections 300 to 900 km north along the Mississippi Flyway/);
  assert.ok(r.some((x) => /\$120 million/.test(x.text)));
  assert.ok(r.some((x) => /−12°C/.test(x.text) || /-12°C/.test(x.text)));
});

test("a quiet county says so", () => {
  const r = reasons(f, c, 1, "y_poultry");
  assert.match(r.find((x) => x.group === "nearby")!.text, /^No detections within 300 km/);
  assert.match(r.find((x) => x.group === "history")!.text, /since 2022/);
});
