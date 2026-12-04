# Flyway Risk design

Process: `~/.claude/design-ops/DESIGN_RULEBOOK.md` (Gates 1-4), skill `product-art-direction`.
Assumptions are marked (A).

## Brief: the 10 questions

1. **What is it?** A weekly forecast of the chance that H5N1 bird flu is confirmed in a US county in
   the next four weeks, with the reasons in plain words ("12 wild-bird detections within 100 km in the
   last four weeks", "the flyway north of you froze last week"). It is a risk-awareness tool, never a
   confirmed case and never official guidance.
2. **Who uses it?**
   - Poultry farmers deciding when to tighten biosecurity: once a week, often on a phone, in a barn
     office or truck (A). They need one number for their county and why it changed.
   - State veterinarians and surveillance staff planning where to sample: at a desk, comparing counties
     across a state or flyway, wanting to know how much to trust the numbers.
   - Wildlife rehabilitators deciding how careful to be with incoming waterfowl and raptors.
3. **Industry?** Animal health surveillance and waterfowl biology. That world trusts USGS and NOAA maps,
   field guides, the Waterfowl Population Status reports, duck-stamp and banding-station material, and
   plain tables. It distrusts alarmist outbreak maps (all red, no denominator) and anything that looks
   like a government notice but isn't one.
4. **Personality?** Watchful, plain-spoken, honest about uncertainty. Must **not** feel like a red
   "outbreak!" news map, a crypto dashboard, or an official USDA page (we are not USDA).
5. **Colour system?** "Marsh at dusk": the light in a winter marsh when waterfowl move, and the plumage
   of the birds that carry the virus.
   - Peat and slate for land and water (dark, so a risk glow can be seen as light).
   - Reed straw for the flyway streams and the map's linework.
   - Risk is an **ember** scale: one hue family from umber through copper to pale apricot, rising
     steadily in lightness, so it reads by brightness alone (safe for red-green colour blindness and in
     greyscale). No red-versus-green meaning anywhere.
   - The one accent is **speculum blue**, the iridescent wing patch of a mallard: "your county / selected".
     It never means risk.
   - Detections are shapes as well as colour: wild bird = open ring, poultry flock = filled diamond.
6. **Typography?** Source Serif 4 for headlines and the plain-words explanations (the voice of a field
   guide or a refuge report). Atkinson Hyperlegible Next for interface, numbers and labels: designed by the
   Braille Institute for low-vision readers, which suits phones in a barn. Tabular figures in tables.
7. **References?**
   - USGS / NOAA reference maps and Albers equal-area projections: honest geography, restrained linework.
   - Bird-migration flow maps (Cornell BirdCast's nightly radar maps, the classic USFWS flyway maps):
     migration drawn as flowing paths, not as borders.
   - Sibley-style field guides: small labelled diagrams, a serif voice, shape before colour.
   - Federal duck-stamp art and refuge signage: the palette of marsh, reeds and plumage.
   - NWS weather discussions: forecasts explained in plain sentences with a confidence statement.
8. **Components?**
   - The map canvas (signature): North America, flyway streams, county risk field, detection marks,
     the selected county.
   - County finder: state + county search, click on the map, keyboard reachable list.
   - Forecast panel: the chance (poultry flock / any detection), its rank among counties, the reasons,
     the county's last 12 weeks (forecast vs what happened), and links to report real cases.
   - Mechanism strip: a week scrubber that replays the last weeks: detections land, spread along the
     flyway, and become this week's odds; the model's inputs for the selected county change beside it.
   - Scorecard: model comparison table, calibration chart, capture-rate bars, season table, live weeks.
   - States: loading (map draws first, numbers count in), no county selected, county with no history,
     data stale (refresh missed), error.
9. **How is information organised?** One page leads with the map and the county finder; the forecast
   panel opens beside the map (below it on phones). Then the mechanism, then a short "how good is it"
   summary that links to the full scorecard page. About / limits / where to report real cases close the page.
10. **What makes it different?** Migration drawn as flowing light along the four flyways, with risk
    glowing where the birds are headed, and a scrubber that shows last weeks' detections travelling down
    the flyway into this week's odds. Every number links to how often it has been right.

## Mode per surface

| Surface | Mode | Why |
|---|---|---|
| Home (map + county) | Experience, then Operate | The map is the product; picking a county is a tool |
| Mechanism | Experience | Show the model working, step by step, on real weeks |
| Scorecard | Read | Trust is earned by reading the evidence |

## Directions considered

| | Direction | Verdict |
|---|---|---|
| A | **Marsh at dusk**: peat/slate dark map, reed-straw flyway streams, ember risk scale, speculum-blue selection; serif + hyperlegible sans | **Chosen.** Glow needs a dark ground; every colour is from the marsh or the bird; unlike the paper sites (Stintcast, 07, 10) and unlike 08's blue-black polar night with aurora green |
| B | Nautical survey chart: buff land, pale water tints, magenta hazards | Beautiful, but a light paper base again (three siblings already), and risk cannot glow |
| C | Night radar (BirdCast-like): black with reflectivity rainbow | Rainbow scales fail colour-blind users and read as weather; too close to 08's dark sky |

## Signature

The flyway streams: thin reed-straw paths flowing north to south (south to north in spring) across
North America, drawn from the four USFWS administrative flyways, with particles moving along them at the
season's migration direction. Counties glow ember where the forecast is high. Everything else (panels,
tables, type) stays quiet.

## Tokens (validated with intelligent-design-system/scripts/contrast.py; results below)

| Role | Hex | Use |
|---|---|---|
| `bg` peat | #12130F | page, land on the map |
| `water` | #0B1216 | oceans and lakes on the map |
| `surface` | #1B1C17 | panels |
| `raised` | #25261F | inputs, hover rows |
| `line` | #3A3B31 | decorative 1px rules |
| `edge` | #6E6C5C | control borders (>= 3:1 on surface) |
| `fg` | #F1ECDF | text |
| `muted` | #C2BBA6 | secondary text |
| `faint` | #9C9681 | captions, axis labels |
| `reed` | #C9B98A | flyway streams, map linework, wild-bird rings |
| `speculum` (accent) | #8EA6F5 | selected county, focus ring, links |
| `ember-0..5` | #2A1E16 #5A3220 #94482A #C9683A #EE9A5E #FBD8B0 | risk scale, low to high |
| `alert` | #F0B35A | stale data, warnings (with an icon and words) |

Radii: 6 px controls, 12 px panels. Spacing: 4/8 scale. Motion: 160 ms ui, 420 ms reveal, ease-out
`cubic-bezier(.16,1,.3,1)`; flyway particles stop under `prefers-reduced-motion`.

## Screens

**Home** (Experience, then Operate)
```
+--------------------------------------------------------------+
| Flyway Risk   Week of 30 Nov    Map  How it works  Scorecard |
|                                                              |
|   [ North America canvas: flyway streams, ember counties,    |
|     detection rings/diamonds, selected county outline ]      |
|                                                 +----------+ |
|  "Where H5N1 is likely to turn up next"         | County   | |
|   state [__] county [________]                  | 7.4%     | |
|                                                 | reasons  | |
|  legend: ember scale + ring / diamond           | history  | |
+--------------------------------------------------------------+
| How last weeks' detections become this week's odds          |
|  [week scrubber -5 .. now]   [map frame]   [model inputs]    |
+--------------------------------------------------------------+
| How good is it: one paragraph, three numbers, link           |
| Not official guidance. Report sick birds: USDA / state vet   |
+--------------------------------------------------------------+
```
First: the map and the county box. Second: the selected county's chance and why. Third: the mechanism.

**Scorecard** (Read): claim in one sentence, model table (Brier, log loss, top-5% capture, skill vs both
baselines) for each target, calibration chart, by-season table, live weekly scores, method and limits.

## Motion

Advanced-motion-design rules: every move has a job.
- Flyway particles: show the direction of migration this season (the mechanism the model uses). Paused
  under reduced motion; a static arrowhead shows direction instead.
- Risk field fades in after the map draws (attention once). Numbers in the forecast panel count up when a
  county is picked (shows a change of state).
- Scrubber: detections land as rings that expand once, then the risk field cross-fades to the next week.

Contrast (contrast.py, 3 Dec 2026): fg 15.8 on bg, 14.5 on surface; muted 8.9 / 8.0 on raised; faint 5.8 on
surface, 5.2 on raised; edge 3.2 (ui); speculum 7.3 as text on surface, 7.9 as ui on bg; reed 9.6 (ui);
alert 9.2; ink on ember-4 8.4, on ember-5 13.8. The two lowest ember steps sit below 3:1 on purpose: low risk
recedes into the ground. The ember scale is never the only carrier of meaning (every county's number is
in the panel and in the keyboard list).
