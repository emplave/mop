# MOP: Masjid Outreach Platform

A map of 3,380 US masajid for MYNA's outreach team. Click a masjid to see its contact info and outreach history and to log a new interaction. Turn on the camper layers to see where campers come from. It is built to plug into MYNAOS later: all data access goes through one file (`js/data.js`).

**Try it: https://emplave.github.io/mop/**

![MOP map with camper density on](docs/screenshot.png)

The masjid data is real (from Prayers Connect). Outreach history, logged interactions and camper data are placeholder demo data, labeled in the app. See [What is real and what is placeholder](#what-is-real-and-what-is-placeholder).

## Connecting to MYNAOS

Only `js/data.js` knows where data comes from. Each function below returns a Promise, and each CRM function is marked `TODO(MYNAOS)` where it would call the API:

| Function | Today | With MYNAOS |
| --- | --- | --- |
| `getMasajid()` | `data/masajid.js` (Prayers Connect export) | masjid list synced into MYNAOS |
| `getInteractions(id)` | placeholder data | read outreach history for a masjid |
| `logInteraction(id, entry)` | browser localStorage | write an outreach record |
| `getCamperDensity()` | placeholder zip counts | camper totals by zip, computed in MYNAOS |
| `getInternationalCampers()` | placeholder | camper totals by country |

Every record is keyed by `prayersconnect_id`. Camper data must reach MOP as zip-code totals only, never names or addresses.

## Run it locally

1. Convert the data (run once, and again whenever the TSV changes):

   ```
   python3 convert.py
   ```

   This reads `masajid_prayersconnect_US.tsv` from this folder and writes `data/masajid.js`.
   To use a TSV somewhere else: `python3 convert.py /path/to/file.tsv`.

2. Start a local server from this folder:

   ```
   python3 -m http.server 8000
   ```

3. Open http://localhost:8000 in your browser.

Always use the local server; the map needs it to load its tiles and data. You also need an
internet connection: the map engine (MapLibre GL JS), the basemap (OpenFreeMap, no API key),
and the US/Canada outlines load from the web. The browser needs WebGL, which every
current desktop browser has.

## Map

- MapLibre GL JS with the OpenFreeMap "Positron" light basemap (OpenStreetMap data). Scroll and
  pinch zoom are continuous; rotation and tilt are off. Reset to US and the state filter animate
  the map to the right area.
- Masajid (green circles) are clustered up to zoom 9; from zoom 10 every masjid shows on its own.
  Click a cluster to zoom into it, or a masjid to open its details, outreach history and
  log form. State borders and the US/Canada outline are always shown.
- Camper density: one national image below zoom 6. From zoom 6, after the map stops moving, the
  visible area is redrawn in more detail (a narrower kernel as you zoom in), and the legend shows
  "Most campers in view". Drawing happens in the background, so zooming stays smooth.
- Camper origins (red rings): where campers come from, clustered, with a breakdown by regional
  camp when clicked. For privacy, no area with fewer than 3 campers is ever shown on its own;
  smaller areas are merged into their nearest neighbor.

## What is real and what is placeholder

**Real:** the masjid data (names, addresses, coordinates, phone, website, Facebook,
denomination, year established) comes from Prayers Connect, via `data/masajid.js`.
The map, search, state filter (which also zooms to the state) and counter all use this data.

**Placeholder (labeled "Demo data" in the app):**

- **Outreach history.** Made-up interactions for 15 masajid (mostly Bay Area, Houston,
  Chicago and New York). The MYNA people named are not real.
- **Log interaction.** Saves only to this browser's localStorage. Nothing is sent anywhere.
  To clear what you logged, run `localStorage.removeItem("mop_demo_logged_interactions")`
  in the browser console.
- **Camper density and origins.** 2,054 made-up campers, stored as area counts only (no names or
  addresses): US zip codes weighted toward areas with many masajid, plus a few dozen in
  Toronto, Mississauga, Montreal, Vancouver (by postal-code FSA) and San Juan, Puerto Rico.
  Each area also has a made-up breakdown by the regional camp attended (mostly the nearest camp).
  Another 10 made-up campers outside the US, Canada and Puerto Rico are counted by country only.

The placeholder data is in `data/demo_crm.js`. The masjid IDs in it are real
`prayersconnect_id`s, so it attaches to real pins.

## Files

- `convert.py`: TSV to `data/masajid.js` (Python standard library only). It also parses the state from the address.
- `js/data.js`: the only file that knows where the data comes from. It exposes `getMasajid()`,
  `getInteractions(id)`, `logInteraction(id, entry)`, `getCamperDensity()` and `getInternationalCampers()`.
  To switch to MYNAOS later, change this file only. Each CRM function is marked where it will call MYNAOS.
- `data/demo_crm.js`: placeholder CRM data (see above).
- `js/app.js`: the MapLibre map, masjid clusters and popups, search, state filter, Reset to US,
  counter, log form, density legend and layers.
- `js/density.js`: the camper density surface (smoothed grid, log color scale), rendered once
  into an image of the US, Canada and Puerto Rico and shown as a MapLibre image layer under the
  map's place names. Borders are drawn separately as map lines, so they stay sharp at every zoom.
- `js/usmap.js`: loads the US and state outlines (us-atlas) and Canada (world-atlas), used to clip
  the density surface, draw borders and zoom to a state.
- `css/style.css`: styling.
