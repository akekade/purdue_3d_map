# Purdue Campus 3D

Interactive cartoon-style 3D model of Purdue's West Lafayette campus. Unofficial.

## Run
```
npm install        # first time only
npm run dev        # then open the printed address
```
Live at **https://akekade.github.io/purdue_3d_map/**. Every push to `main` rebuilds and redeploys it through GitHub Actions (`.github/workflows/deploy.yml`); the repo's Pages source is set to "GitHub Actions". It also runs on any other static host: `npm run build`, then upload `dist/`. All model data ships in `public/data`, so nothing else is needed and the app makes no outside requests.

On a phone, open the link in Safari or Chrome. *Share → Add to Home Screen* (iPhone) or *Install app* (Android) gives it an icon and full screen.

## Use
- Drag to move, right-drag to rotate, scroll to zoom. Click a building for its number; double-click to fly to it.
- On a phone: one finger moves, two fingers pinch to zoom and twist to rotate. Tap a building for its number; double-tap to fly to it.
- Press `/` to search by number (1154), code (POTR) or name. Links like `#POTR` open straight to a building.
- **Walk** drops you to street level.
- **My classes**: import a calendar file (.ics) or type classes like `CS 18000 WALC 1055 MWF 9:30-10:20`. Pick a day to see your classes in order, numbered on the map, with the walking time between each pair. **Show** draws the route; **Walk it** starts street-level walking at the route's start. Your schedule is saved in your browser only and never sent anywhere.

## What is measured and what is assumed
| Thing | Source |
|---|---|
| Number, code, name | Purdue West Lafayette building list, March 2025 (archived copy) |
| Which footprint is which | OpenStreetMap names, plus label positions on Purdue's July 2025 campus map PDF |
| Heights, trees | USGS LiDAR flown 2017, simplified to flat tiers, sloped roofs, a dome and a stadium bowl. Newer buildings are marked "estimated" |
| Roof colours | Typical colour of each roof in the State of Indiana 2023 aerial photo, snapped to a small palette |
| Roads, paths, lawns, courts, water | Drawn as flat shapes from OpenStreetMap |
| Street lamps | Decorative: spaced along roads and main paths, not surveyed |
| Walking routes | OpenStreetMap footways, paths, steps and streets; doors from OSM entrances, or the outline point nearest a path where none are mapped. Times assume 1.35 m/s and ignore indoor shortcuts, stairs inside buildings and traffic lights |
| Wall colours | `pipeline/materials.json`. Each building's panel says whether it was checked against a photo, described in print, or assumed |
| Windows | Drawn procedurally; counts and positions are not real |

103 of the 343 listed buildings (mostly sheds, well houses and off-map sites) have no identifiable footprint: see `data/unmatched.md`.

## Fix a colour or a number
Roof type or shape: `pipeline/roofs.json`. Edit `pipeline/materials.json` (code: wall colour, trim colour, window style, note) or `pipeline/overrides.json` (footprint id to codes), then rebuild data:
```
python3 -m venv .venv && .venv/bin/pip install numpy "laspy[lazrs]" pyproj shapely pillow pypdf scipy mapbox_earcut pypdfium2
.venv/bin/python pipeline/fetch_vector.py     # OSM + building list
.venv/bin/python pipeline/ept_index.py && .venv/bin/python pipeline/lidar.py   # ~3 min
.venv/bin/python pipeline/imagery.py
.venv/bin/python pipeline/build.py && .venv/bin/python pipeline/ground.py && .venv/bin/python pipeline/export.py
.venv/bin/python pipeline/walkgraph.py       # walking network, after build.py
```
Raw downloads are cached in `data/raw`; for a colour change only, `export.py` alone is enough (for a number, `build.py` then `export.py`).

Map data © OpenStreetMap contributors (ODbL). LiDAR: USGS 3DEP. Imagery: Indiana Geographic Information Office.
