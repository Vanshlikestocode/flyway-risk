"use client";

// The signature canvas: North America, the four flyways as flowing paths, counties glowing by risk, and the
// week's detections (wild bird = open ring, poultry flock = filled diamond). Two stacked canvases: a base layer
// redrawn when data, selection or view change, and a motion layer for migration particles and landing pulses.

import { geoConicEqualArea, geoContains, geoPath, type GeoProjection } from "d3-geo";
import { feature, mesh } from "topojson-client";
import type { Feature, FeatureCollection, Geometry, LineString, MultiLineString } from "geojson";
import type { GeometryCollection, Topology } from "topojson-specification";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { emberStep, type Counties, type Kind } from "@/lib/data";

export interface Geo {
  counties: FeatureCollection<Geometry, { name: string }>;
  states: MultiLineString;
  context: FeatureCollection;
  flyways: Feature<Geometry, { name: string }>[];
  paths: Feature<LineString, { flyway: string; lane: number }>[];
}

export async function loadGeo(): Promise<Geo> {
  const [us, ctx, fw] = await Promise.all(["counties", "context", "flyways"].map((f) => fetch(`/geo/${f}.json`).then((r) => r.json())));
  const topo = us as Topology<{ counties: GeometryCollection<{ name: string }>; states: GeometryCollection }>;
  const all = fw as FeatureCollection;
  return {
    counties: feature(topo, topo.objects.counties) as FeatureCollection<Geometry, { name: string }>,
    states: mesh(topo, topo.objects.states, (a, b) => a !== b),
    context: ctx as FeatureCollection,
    flyways: all.features.filter((f) => f.geometry.type !== "LineString") as Feature<Geometry, { name: string }>[],
    paths: all.features.filter((f) => f.geometry.type === "LineString") as Feature<LineString, { flyway: string; lane: number }>[],
  };
}

// where each flyway's name sits (inside the lower 48, staggered north/south so neighbours don't collide)
const LABEL_AT: Record<string, [number, number]> = { Pacific: [-119.5, 45.5], Central: [-101, 40.5], Mississippi: [-89.5, 45], Atlantic: [-78.5, 38.5] };

// token values (canvas cannot read CSS variables cheaply every frame)
const C = {
  water: "#0b1216",
  land: "#191a14",
  ctx: "#16170f",
  reed: "201,185,138",
  fg: "#f1ecdf",
  speculum: "#8ea6f5",
  ember: ["#2a1e16", "#5a3220", "#94482a", "#c9683a", "#ee9a5e", "#fbd8b0"],
};

// whole range: Alaska to Newfoundland, the Gulf to the breeding grounds
const NA_BOX: Feature = {
  type: "Feature",
  properties: {},
  geometry: { type: "MultiPoint", coordinates: [[-165, 52], [-150, 68], [-60, 52], [-68, 45], [-118, 23], [-80, 24], [-97, 18]] },
};

interface Props {
  geo: Geo;
  counties: Counties;
  risk: number[] | null; // basis points per county (same order as counties.fips)
  detections: [string, Kind, string][];
  selected: number | null;
  focusState: string | null;
  direction: "fall" | "spring" | "summer";
  onPick: (i: number) => void;
  label: string;
}

export default function FlywayMap({ geo, counties, risk, detections, selected, focusState, direction, onPick, label }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const base = useRef<HTMLCanvasElement>(null);
  const motion = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [hover, setHover] = useState<{ i: number; x: number; y: number } | null>(null);
  const reduced = useRef(false);

  const index = useMemo(() => new Map(counties.fips.map((f, i) => [f, i])), [counties]);
  // county features in counties.json order (us-atlas has 3231 incl. territories)
  const shapes = useMemo(() => {
    const byId = new Map(geo.counties.features.map((f) => [String(f.id), f]));
    return counties.fips.map((f) => byId.get(f) ?? null);
  }, [geo, counties]);

  useEffect(() => {
    reduced.current = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setSize({ w: Math.round(e.contentRect.width), h: Math.round(e.contentRect.height) }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // projection target: the continent, or the chosen state with its neighbourhood
  const target = useMemo(() => {
    if (!size.w) return null;
    const p = geoConicEqualArea().parallels([30, 60]).rotate([100, 0]);
    let fitTo: Feature | FeatureCollection = NA_BOX;
    if (focusState) {
      const feats = counties.state.flatMap((s, i) => (s === focusState && shapes[i] ? [shapes[i]!] : []));
      if (feats.length) fitTo = { type: "FeatureCollection", features: feats };
    }
    const pad = focusState ? Math.min(size.w, size.h) * 0.18 : 8;
    p.fitExtent([[pad, pad], [size.w - pad, size.h - pad]], fitTo);
    return { scale: p.scale(), tx: p.translate()[0], ty: p.translate()[1] };
  }, [size, focusState, counties, shapes]);

  const view = useRef<{ scale: number; tx: number; ty: number } | null>(null);
  const projRef = useRef<GeoProjection | null>(null);
  const outlines = useRef<{ key: string; shapes: unknown; paths: (Path2D | null)[] } | null>(null);

  const drawBase = useCallback(() => {
    const cv = base.current;
    const v = view.current;
    if (!cv || !v || !size.w) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (cv.width !== size.w * dpr) {
      cv.width = size.w * dpr;
      cv.height = size.h * dpr;
    }
    const ctx = cv.getContext("2d")!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const proj = geoConicEqualArea().parallels([30, 60]).rotate([100, 0]).scale(v.scale).translate([v.tx, v.ty]);
    projRef.current = proj;
    const path = geoPath(proj, ctx);
    ctx.fillStyle = C.water;
    ctx.fillRect(0, 0, size.w, size.h);
    ctx.fillStyle = C.ctx;
    for (const f of geo.context.features) {
      ctx.beginPath();
      path(f);
      ctx.fill();
    }
    // counties by ember step; projected outlines are cached per view, so a replay week only refills them
    const key = `${v.scale}|${v.tx}|${v.ty}`;
    if (outlines.current?.key !== key || outlines.current.shapes !== shapes) {
      const svg = geoPath(proj);
      outlines.current = { key, shapes, paths: shapes.map((s) => (s ? new Path2D(svg(s) ?? "") : null)) };
    }
    const op = outlines.current.paths;
    const buckets = Array.from({ length: 6 }, () => new Path2D());
    op.forEach((p, i) => p && buckets[risk ? emberStep(risk[i]) : 0].addPath(p));
    buckets.forEach((b, k) => {
      ctx.fillStyle = k === 0 ? C.land : C.ember[k];
      ctx.fill(b);
    });
    // glow: the brightest steps again, blurred and added as light
    if (risk) {
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.filter = `blur(${Math.max(4, v.scale / 120)}px)`;
      for (const k of [3, 4, 5]) {
        ctx.globalAlpha = 0.18 + 0.1 * (k - 3);
        ctx.fillStyle = C.ember[k];
        ctx.fill(buckets[k]);
      }
      ctx.restore();
    }
    // linework
    ctx.lineWidth = 0.6;
    ctx.strokeStyle = `rgba(${C.reed},0.22)`;
    ctx.beginPath();
    path(geo.states);
    ctx.stroke();
    ctx.lineWidth = 1.2;
    ctx.setLineDash([5, 4]);
    ctx.strokeStyle = `rgba(${C.reed},0.45)`;
    for (const f of geo.flyways) {
      ctx.beginPath();
      path(f);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    // flow paths (static strokes; particles ride on the motion layer)
    ctx.lineWidth = 1;
    ctx.strokeStyle = `rgba(${C.reed},0.16)`;
    for (const f of geo.paths) {
      ctx.beginPath();
      path(f);
      ctx.stroke();
    }
    // detections
    for (const [fips, kind] of detections) {
      const i = index.get(fips);
      if (i == null) continue;
      const pt = proj([counties.lon[i], counties.lat[i]]);
      if (!pt) continue;
      if (kind === "wild") {
        ctx.strokeStyle = `rgba(${C.reed},0.95)`;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(pt[0], pt[1], 3.4, 0, Math.PI * 2);
        ctx.stroke();
      } else {
        ctx.fillStyle = C.fg;
        ctx.beginPath();
        ctx.moveTo(pt[0], pt[1] - 4.6);
        ctx.lineTo(pt[0] + 4.6, pt[1]);
        ctx.lineTo(pt[0], pt[1] + 4.6);
        ctx.lineTo(pt[0] - 4.6, pt[1]);
        ctx.closePath();
        ctx.fill();
      }
    }
    // flyway names
    ctx.font = `600 ${Math.max(11, Math.min(14, v.scale / 70))}px var(--font-atkinson), sans-serif`;
    ctx.fillStyle = `rgba(${C.reed},0.95)`;
    ctx.textAlign = "center";
    const placed: [number, number, number, number][] = []; // label boxes, so names never sit on each other
    for (const [name, at] of Object.entries(LABEL_AT)) {
      if (size.w < 640) break; // too narrow for readable names: a caption under the map lists the flyways instead
      const pt = proj(at);
      if (!pt) continue;
      const text = `${name} Flyway`.toUpperCase();
      const half = ctx.measureText(text).width / 2 + 6;
      const box: [number, number, number, number] = [pt[0] - half, pt[1] - 16, pt[0] + half, pt[1] + 4];
      if (placed.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1])) continue;
      placed.push(box);
      ctx.lineWidth = 3.5;
      ctx.lineJoin = "round";
      ctx.strokeStyle = "rgba(18,19,15,0.85)"; // dark halo keeps names legible over bright counties
      ctx.strokeText(text, pt[0], pt[1]);
      ctx.fillText(text, pt[0], pt[1]);
    }
    // selection
    if (selected != null && shapes[selected]) {
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = C.speculum;
      ctx.beginPath();
      path(shapes[selected]!);
      ctx.stroke();
    }
  }, [geo, shapes, risk, detections, selected, size, index, counties]);

  // glide the view to the target, redrawing the base each frame
  useEffect(() => {
    if (!target) return;
    const from = view.current;
    if (!from || reduced.current) {
      view.current = target;
      drawBase();
      return;
    }
    const t0 = performance.now();
    let raf = 0;
    const ease = (t: number) => 1 - Math.pow(1 - t, 3);
    const tick = (now: number) => {
      const t = Math.min(1, (now - t0) / 650);
      const e = ease(t);
      const ls = Math.log(from.scale) + (Math.log(target.scale) - Math.log(from.scale)) * e;
      view.current = { scale: Math.exp(ls), tx: from.tx + (target.tx - from.tx) * e, ty: from.ty + (target.ty - from.ty) * e };
      drawBase();
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target]);

  useEffect(() => {
    drawBase();
  }, [drawBase]);

  // motion layer: particles along the flow paths in the season's direction, and a pulse for each new detection
  useEffect(() => {
    const cv = motion.current;
    if (!cv || !size.w) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    cv.width = size.w * dpr;
    cv.height = size.h * dpr;
    const ctx = cv.getContext("2d")!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const lines = geo.paths.map((f) => f.geometry.coordinates as [number, number][]);
    const N = 9; // particles per path
    const sign = direction === "spring" ? -1 : 1;
    const t0 = performance.now();
    const pulses = detections.slice(0, 400).map(([fips], k) => ({ i: index.get(fips), delay: (k % 40) * 35 }));
    let raf = 0;
    const frame = (now: number) => {
      const proj = projRef.current;
      ctx.clearRect(0, 0, size.w, size.h);
      if (proj && direction !== "summer") {
        ctx.fillStyle = `rgba(${C.reed},0.85)`;
        for (let l = 0; l < lines.length; l++) {
          const pts = lines[l];
          for (let n = 0; n < N; n++) {
            let u = (((now - t0) / 26000) * sign + n / N + l * 0.137) % 1;
            if (u < 0) u += 1;
            const x = u * (pts.length - 1);
            const a = pts[Math.floor(x)], b = pts[Math.min(pts.length - 1, Math.floor(x) + 1)];
            const f = x - Math.floor(x);
            const p = proj([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]);
            if (!p) continue;
            const fade = Math.sin(Math.PI * u); // particles fade in at the breeding grounds and out at the coast
            ctx.globalAlpha = 0.25 + 0.6 * fade;
            ctx.beginPath();
            ctx.arc(p[0], p[1], 1.5, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        ctx.globalAlpha = 1;
      }
      // landing pulses: each detection's ring expands once
      if (proj) {
        const el = now - t0;
        for (const pu of pulses) {
          if (pu.i == null) continue;
          const t = (el - pu.delay) / 900;
          if (t < 0 || t > 1) continue;
          const pt = proj([counties.lon[pu.i], counties.lat[pu.i]]);
          if (!pt) continue;
          ctx.strokeStyle = `rgba(${C.reed},${(1 - t) * 0.8})`;
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.arc(pt[0], pt[1], 4 + t * 18, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
      if (!reduced.current) raf = requestAnimationFrame(frame);
    };
    if (reduced.current) {
      // static: one arrowhead per flyway's middle path shows the direction instead of moving particles
      const proj = projRef.current;
      if (proj && direction !== "summer") {
        ctx.fillStyle = `rgba(${C.reed},0.9)`;
        for (const f of geo.paths.filter((p) => p.properties.lane === 2)) {
          const c = f.geometry.coordinates;
          const k = Math.floor(c.length * 0.5);
          const a = proj(c[k] as [number, number]), b = proj(c[k + (direction === "spring" ? -2 : 2)] as [number, number]);
          if (!a || !b) continue;
          const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
          ctx.save();
          ctx.translate(b[0], b[1]);
          ctx.rotate(ang);
          ctx.beginPath();
          ctx.moveTo(6, 0);
          ctx.lineTo(-5, -5);
          ctx.lineTo(-5, 5);
          ctx.closePath();
          ctx.fill();
          ctx.restore();
        }
      }
    } else raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [geo, size, direction, detections, index, counties, target]);

  const locate = (clientX: number, clientY: number) => {
    const cv = base.current, proj = projRef.current;
    if (!cv || !proj?.invert) return null;
    const r = cv.getBoundingClientRect();
    const ll = proj.invert([clientX - r.left, clientY - r.top]);
    if (!ll) return null;
    // cheap prefilter by centroid distance, then exact containment
    const cand = counties.fips
      .map((_, i) => i)
      .filter((i) => Math.abs(counties.lon[i] - ll[0]) < 3 && Math.abs(counties.lat[i] - ll[1]) < 2);
    return cand.find((i) => shapes[i] && geoContains(shapes[i]!, ll)) ?? null;
  };

  return (
    <div ref={wrap} className="relative h-full w-full overflow-hidden" style={{ background: C.water }}>
      <canvas ref={base} className="absolute inset-0 h-full w-full" role="img" aria-label={label} />
      <canvas
        ref={motion}
        className="absolute inset-0 h-full w-full cursor-crosshair"
        aria-hidden
        onClick={(e) => {
          const i = locate(e.clientX, e.clientY);
          if (i != null) onPick(i);
        }}
        onPointerMove={(e) => {
          if (e.pointerType !== "mouse") return;
          const i = locate(e.clientX, e.clientY);
          const r = e.currentTarget.getBoundingClientRect();
          setHover(i == null ? null : { i, x: e.clientX - r.left, y: e.clientY - r.top });
        }}
        onPointerLeave={() => setHover(null)}
      />
      {hover && (
        <div
          className="pointer-events-none absolute z-10 rounded-[6px] border border-line bg-surface px-2.5 py-1.5 text-sm shadow-lg"
          style={{ left: Math.min(hover.x + 14, size.w - 200), top: Math.max(hover.y - 44, 4) }}
        >
          <span className="font-semibold">{counties.name[hover.i]}, {counties.state[hover.i]}</span>
          {risk && <span className="tnum ml-2 text-muted">{(risk[hover.i] / 100).toFixed(1)}%</span>}
        </div>
      )}
    </div>
  );
}
