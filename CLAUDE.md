# Purdue Campus 3D

Unofficial, interactive, cartoon-style 3D map of Purdue's West Lafayette campus. A static web app (Vite + TypeScript + three.js) that loads prebuilt binary data from `public/data/`. A Python pipeline in `pipeline/` produces that data from OpenStreetMap, the official Purdue building list, the Purdue campus map PDF, USGS LiDAR and State of Indiana aerial imagery.

The app makes **no outside requests** at runtime; everything ships in `public/data/`. Keep it that way unless a feature explicitly needs a network call, and call that change out.

## Commands

```
npm install
npm run dev        # Vite dev server
npm run build      # tsc --noEmit && vite build -> dist/ (static, base './')
npm run preview
```

There are no tests or linter. `npm run build` (type check) is the check. `playwright` is a dev dependency, used to drive the app in a browser; `window.__app` exposes `{ d, cam, ctl, select, byCode, campus, stats, need, setTime, sel, screen(b), idle() }` for that.

Pipeline (Python venv in `.venv`, see README for the pip list):
```
.venv/bin/python pipeline/fetch_vector.py                          # OSM + building list -> data/raw
.venv/bin/python pipeline/ept_index.py && .venv/bin/python pipeline/lidar.py   # ~3 min
.venv/bin/python pipeline/imagery.py
.venv/bin/python pipeline/build.py && .venv/bin/python pipeline/ground.py && .venv/bin/python pipeline/export.py
.venv/bin/python pipeline/walkgraph.py                             # walking network (needs mesh.pkl from build.py)
```
- Colour change only: `export.py`. Number / footprint change: `build.py` then `export.py`. Ground or lamps: `ground.py` then `export.py`.
- Rerun `walkgraph.py` whenever `build.py` changes building order or footprints: `walk.json` doors are keyed by building index.
- Downloads are cached in `data/raw/`, intermediates in `data/work/` (both git-ignored). Scripts must be run from the repo root.

## Layout

| Path | What it is |
|---|---|
| `index.html` | All DOM: search box, category chips, info panel, view toolbar, time slider, walk UI, credits |
| `src/main.ts` | Boot, renderer, camera + `MapControls`, sun/time of day, selection, hover tooltip, buttons, walk mode, canvas-2D labels, render loop, `#CODE` URL hash |
| `src/data.ts` | Types (`Bld`, `Official`, `Meta`, `Data`), `loadData()`, `groundAt()` terrain lookup |
| `src/scene.ts` | `Campus`: builds buildings, ground polygons, street lamps, trees; tile-based hi/lo chunks; night mode |
| `src/materials.ts` | `Mats`: per-building data texture (wall, trim, floors, state) and toon shaders for walls/roofs/ground |
| `src/picking.ts` | GPU picking: renders building ids to a 1×1 target |
| `src/landmarks.ts` | Hand-modelled thin structures LiDAR misses (Bell Tower, Engineering Fountain, Gateway arch, University Hall spire, Armstrong canopy, Slayter Center) |
| `src/ui.ts` | Info panel, search (number / code / name), category chips (`CATS`), `title()` / `tag()`, `esc()` |
| `src/schedule.ts` | Class schedule model (`Cls`), localStorage persistence, `.ics` parser, typed-line parser, `locator()` (location text -> building), `ALIAS` / `NAMES` for codes and names the building list spells differently |
| `src/planner.ts` | "My classes" panel (`#sched`): Day view (classes in order, walking legs, Show / Walk it) and Edit view (import, type, fix, delete) |
| `src/route.ts` | `Router` (lazy-loads `walk.json`, multi-source Dijkstra door-to-door, drapes the line on terrain) and `RouteLayer` (screen-width-aware ribbon) |
| `pipeline/common.py` | Paths, bbox, coordinate transforms |
| `pipeline/buildings.py`, `match.py`, `georef.py`, `overlay.py` | Official list (PDF) joined to OSM footprints; campus-map PDF labels used as evidence |
| `pipeline/lidar.py`, `ept_index.py`, `heights.py` | USGS EPT LiDAR -> terrain + height grids |
| `pipeline/build.py` | Footprints + heights -> simplified toy buildings (tiers, sloped roofs, dome, stadium bowl) |
| `pipeline/ground.py` | Flat-colour ground polygons from OSM (roads, paths, lawns, water, courts) and street lamp positions |
| `pipeline/export.py` | Writes `public/data/*` (except `walk.json`) |
| `pipeline/walkgraph.py` | Pedestrian graph + doors -> `public/data/walk.json` |
| `pipeline/imagery.py`, `lean.py` | Aerial tiles; roof colour sampling and "building lean" fit |
| `pipeline/overrides.json` | OSM footprint id -> building codes (hand fixes, evidence from the campus map PDF) |
| `pipeline/materials.json` | Code -> wall colour, trim, window style, note, confidence (`photo` / `described` / `typical`) |
| `pipeline/roofs.json` | Roof type / shape fixes |
| `pipeline/heights_override.json`, `lean.json` | Height fixes; lean fit output |
| `data/unmatched.md` | Listed buildings with no footprint (~103, mostly sheds and off-campus sites) |

## Data model

- `public/data/buildings.json`: array of `Bld`, one per footprint (~4000; ~240 Purdue codes). Index = building id used everywhere (picking, material texture).
  - `off?: {n, c, t}[]` official number / code / title. Several codes can share one footprint, and one code can span several footprints (`byCode` in `main.ts` keeps the biggest).
  - `cat`: `academic | residence | dining | student | athletics | parking | facilities | airport | town`.
  - `h` height m, `hs` source (`lidar` / `estimated` / `custom`), `hn` note, `fl` floors, `fe` floors estimated, `area` m², `x, y` centroid, `z` ground, `wall`, `wn` wall name, `wc` wall confidence.
- `meta.json`: extent, tile size, byte ranges (`sec`) of each section in `geo.bin.gz` (rp/rb/rc roofs, wp/wu/wb walls, ep outlines, gv/gi ground, lp lamps, tz terrain), terrain grid size.
- `geo.bin.gz`: gzipped; quantised Uint16 (value/10 + origin). The loader handles servers that already decompress it.
- `mats.bin`, `trees.bin`: per-building material texels, tree positions.
- `walk.json` (~650 KB, loaded only when a route is first needed): `n` node x,y and `p` edge interior points (decimetres from x0/y0), `e` edges `[a, b, cost dm, length dm, first point, point count]`, `d` building index -> door nodes. Cost = length × factor (footway 1, streets 1.1–1.35, door connectors 1.3). Only the largest connected piece is kept. ~230 of 240 coded buildings are routable (airport hangars are not).

## Class schedule feature

- Data stays in the browser: `localStorage['pc3d.schedule.v1']`; `save()` also calls `navigator.storage.persist()` once per load (after a user action) so the browser does not evict it under storage pressure. Safari can still erase it after 7 days without a visit unless the site is added to the Home Screen. The value is an array of `Cls` `{ id, title, loc, days (bitmask, bit 0 = Sunday), start/end (minutes), from/until, dates?, ex?, src }`. The location is kept as text and resolved to a building each time, so alias fixes apply to saved schedules.
- `.ics`: weekly / daily RRULEs (BYDAY, UNTIL, COUNT, EXDATE); separate single events with the same title, place and time fold into one entry with a `dates` list. All-day events, events without a location and non-weekly rules are skipped. TZID times are read as wall-clock times; `Z` times convert to the browser's time zone.
- Typed lines: course, building + room, days (Purdue letters: R = Thursday, U = Sunday; also TTh, Mon…), time (`9:30-10:20`, `1:30-2:45pm`; without am/pm 7–11 is morning, 12–6 afternoon).
- Location matching order: building code token (a code followed by a five-digit course number loses to one followed by a room, since subjects like PHYS or ME are also building codes) -> exact full name -> rare-word match (a surname like "Lawson" decides it). Unmatched classes stay listed with an input to fix the building.
- Map: day's buildings use material state 3 (blue tint); numbered blue pins drawn on the label canvas; route ribbons are in `RouteLayer.group`. `fitPts` in `main.ts` frames a route and offsets for the panel on wide screens. `walkAlong` starts walk mode at a route's start facing along it.
- Walking speed 1.35 m/s (`WALK_SPEED`); a leg is flagged when its walk takes longer than the gap between classes.

## Testing in a browser

`window.__app` also exposes `plan` and `router`. Headless Chromium needs `--use-gl=angle --use-angle=swiftshader --enable-unsafe-swiftshader` for WebGL. Use `page.clock.install` to pin "today" when testing the Day view.

## Coordinates (easy to get wrong)

- Pipeline local frame: UTM zone 16N (EPSG:26916) metres minus origin `OX=506500, OY=4475000`; `x` = east, `y` = north. Extent x −3000..2500, y −2500..2500.
- Three.js scene: `X = x`, `Y = up` (metres above `meta.z0`), `Z = -y`. So a building is at `(b.x, groundAt(d, b.x, -b.y), -b.y)`.
- Lat/lon -> local: `common.ll(lon, lat)`; back: `common.lonlat(x, y)`. The frontend has no lat/lon conversion yet; add one (e.g. a small UTM formula or a precomputed affine fit) if GPS or outside data is needed.

## Conventions

- Code style is deliberately dense: short names, many statements per line. Match it in existing files; don't reformat.
- Render on demand: call `need()` after anything that changes the picture; the loop renders only while `dirty > 0`. Shadows recompute only when `shadowKey` changes.
- Building highlight goes through `campus.mats.setState(id, 0|1|2|3)` + `flush()` (0 normal, 1 filtered, 2 selected, 3 today's class), all set in `states()` in `main.ts`, and the `uHov` / `uDim` uniforms, not new materials.
- Escape any data shown as HTML with `esc()` in `ui.ts`.
- Respect `prefers-reduced-motion` (`flyTo` jumps instead of animating).
- Honesty about data: the panel says where each height and colour came from. New data should carry a source / confidence the same way; README's "What is measured and what is assumed" table should stay accurate.
- Credits: OSM (ODbL), USGS 3DEP, Indiana Geographic Information Office. Keep the footer and README credits.

## Known gaps

- Some timetable building codes are not in the March 2025 building list (`EE` -> `BHEE`, `COREC` -> `CREC`, …); add them to `ALIAS` in `schedule.ts`. Heavilon Hall (HEAV) and the Recitation Building (REC) are in neither the building list nor OSM, so they have no footprint; don't alias `REC` to the CoRec (`CREC`).
- Windows are procedural; street lamps are decorative; newer buildings have estimated heights.
- Routes are door-to-door outdoors only: no indoor corridors or tunnels between buildings, no traffic lights, no accessibility (step-free) option yet. Buildings without mapped OSM entrances get up to three synthetic doors at the outline points nearest a path.

## Ideas not built yet

- Look up rooms automatically from course numbers through the unofficial purdue.io API. This would be the first runtime network request; check that the API still works and handles CORS before building it.
- Phone GPS "you are here" (needs a lat/lon -> local metres conversion in the browser).
- Step-free routing (avoid `highway=steps`) and indoor connections.

## Hosting and phones

- Live at https://akekade.github.io/purdue_3d_map/ (GitHub Pages). `.github/workflows/deploy.yml` builds and deploys on every push to `main`; Pages source is "GitHub Actions". `vite.config.js` uses `base: './'` so the sub-path works; keep asset URLs relative (`import.meta.env.BASE_URL`, `./manifest.webmanifest`).
- GitHub Pages serves `geo.bin.gz` without `Content-Encoding`, so the loader unzips it itself; the loader also accepts hosts that do set it.
- Phone support: `@media(max-width:720px)` turns the panels into bottom sheets; `env(safe-area-inset-*)` keeps controls clear of notches and home bars; touch double-tap is detected in the `pointerup` handler in `main.ts`, since phones rarely send `dblclick`. Home-screen install: `public/manifest.webmanifest` + `public/icon-*.png` (made from the favicon shapes). No service worker, so there is no offline mode.
- Headless phone testing (Playwright `devices['iPhone 13']`) runs WebGL in software, so taps take about a second; test tap timing by dispatching `PointerEvent`s in the page instead.

## Workflow

- After each significant feature: `npm run build` passes, then commit and push to `origin/main`.
