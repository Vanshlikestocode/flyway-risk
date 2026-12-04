// Builds the map's static geometry from public geodata (run once; output is committed):
//   public/geo/counties.json  us-atlas county topology (Census cartographic boundaries), unchanged
//   public/geo/context.json   neighbouring countries from world-atlas (Natural Earth 1:50m), small islands dropped
//   public/geo/flyways.json   the four USFWS administrative flyways, merged from their counties, + flow paths
// Inputs: ../data/raw/{counties-10m,countries-50m}.json and public/data/counties.json (fips -> flyway, from Python).
//   node scripts/geo.mjs

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { feature, merge } from "topojson-client";
import { geoArea } from "d3-geo";

const raw = (f) => JSON.parse(readFileSync(new URL(`../../data/raw/${f}`, import.meta.url)));
const out = (f, v) => writeFileSync(new URL(`../public/geo/${f}`, import.meta.url), JSON.stringify(v));
mkdirSync(new URL("../public/geo", import.meta.url), { recursive: true });

const r2 = (x) => Math.round(x * 100) / 100;
const roundRing = (ring) => ring.map(([x, y]) => [r2(x), r2(y)]).filter((p, i, a) => i === 0 || p[0] !== a[i - 1][0] || p[1] !== a[i - 1][1]);
const roundGeom = (g) =>
  g.type === "Polygon"
    ? { type: "Polygon", coordinates: g.coordinates.map(roundRing) }
    : { type: "MultiPolygon", coordinates: g.coordinates.map((p) => p.map(roundRing)) };
const dropSmall = (g, minSr) => {
  if (g.type !== "MultiPolygon") return g;
  const keep = g.coordinates.filter((p) => geoArea({ type: "Polygon", coordinates: p }) > minSr);
  return { type: "MultiPolygon", coordinates: keep };
};

// counties: copied as-is (the browser decodes topology)
const us = raw("counties-10m.json");
out("counties.json", us);

// context countries
const NA = new Set(["124", "484", "304", "192", "044", "320", "084", "340", "222", "558", "188", "591"]);
const world = raw("countries-50m.json");
const ctx = feature(world, { type: "GeometryCollection", geometries: world.objects.countries.geometries.filter((g) => NA.has(g.id)) });
ctx.features = ctx.features.map((f) => ({ type: "Feature", id: f.id, properties: { name: f.properties.name }, geometry: roundGeom(dropSmall(f.geometry, 2e-5)) }));
out("context.json", ctx);

// flyways: merge counties by flyway
const counties = JSON.parse(readFileSync(new URL("../public/data/counties.json", import.meta.url)));
const fwOf = new Map(counties.fips.map((f, i) => [f, counties.flyway[i]]));
const NAMES = ["Pacific", "Central", "Mississippi", "Atlantic"];
const flyways = NAMES.map((name) => {
  const geoms = us.objects.counties.geometries.filter((g) => fwOf.get(g.id) === name && !g.id.startsWith("02") && !g.id.startsWith("15"));
  return { type: "Feature", properties: { name }, geometry: roundGeom(dropSmall(merge(us, geoms), 2e-5)) };
});

// Flow paths: schematic, inside each flyway's lower-48 extent, continued north to its breeding grounds and
// south to its wintering coast. Each flyway gets 5 paths at fixed fractions of its east-west width.
const lower = counties.fips.map((f, i) => ({ lon: counties.lon[i], lat: counties.lat[i], fw: counties.flyway[i], f })).filter((c) => !c.f.startsWith("02") && !c.f.startsWith("15"));
const ENDS = {
  // [north anchors (breeding grounds), south anchors (wintering grounds)] as [lon, lat]; one pair per path is interpolated
  Pacific: { north: [[-163, 61.5], [-150, 61], [-135, 59.5], [-127, 55], [-122, 54]], south: [[-117.2, 32.6], [-115.4, 31], [-112.5, 29.5], [-110.8, 27.5], [-109.5, 25.5]] },
  Central: { north: [[-122, 62], [-116, 60], [-111, 57], [-106, 54], [-101, 52.5]], south: [[-106.5, 25.5], [-103, 24], [-100, 23], [-98, 24.5], [-97.3, 26.5]] },
  Mississippi: { north: [[-100, 58], [-96, 57], [-91, 55.5], [-86, 55], [-82, 53.5]], south: [[-93.5, 29.7], [-92, 29.6], [-90.5, 29.2], [-89.3, 29.4], [-88, 30.3]] },
  Atlantic: { north: [[-80, 58], [-76, 56], [-72, 53.5], [-67, 52], [-62, 50]], south: [[-82.5, 27.5], [-81.4, 26.3], [-80.6, 25.6], [-80.2, 27.5], [-79.3, 32.8]] },
};
const FR = [0.12, 0.31, 0.5, 0.69, 0.88];
const smooth = (a, k = 3) => a.map((_, i) => {
  const s = a.slice(Math.max(0, i - k), i + k + 1);
  return s.reduce((x, y) => x + y, 0) / s.length;
});
const paths = [];
for (const name of NAMES) {
  const cs = lower.filter((c) => c.fw === name);
  const lats = [];
  for (let lat = 49; lat >= 25; lat -= 0.5) lats.push(lat);
  const rows = lats.map((lat) => {
    const band = cs.filter((c) => Math.abs(c.lat - lat) < 0.9).map((c) => c.lon).sort((a, b) => a - b);
    if (band.length < 3) return null;
    // 5th-95th percentile so a stray county doesn't bend the stream
    return { lat, w: band[Math.floor(band.length * 0.05)], e: band[Math.ceil(band.length * 0.95) - 1] };
  }).filter(Boolean);
  const W = smooth(rows.map((r) => r.w)), E = smooth(rows.map((r) => r.e));
  FR.forEach((fr, i) => {
    const mid = rows.map((r, j) => [r2(W[j] + fr * (E[j] - W[j])), r.lat]);
    const coords = [ENDS[name].north[i], ...mid, ENDS[name].south[i]];
    paths.push({ type: "Feature", properties: { flyway: name, lane: i }, geometry: { type: "LineString", coordinates: coords } });
  });
}
out("flyways.json", { type: "FeatureCollection", features: [...flyways, ...paths] });
console.log("geo written:", ctx.features.length, "countries,", flyways.length, "flyways,", paths.length, "paths");
