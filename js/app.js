// MOP map UI (MapLibre GL JS). Gets data only through the functions in js/data.js:
// getMasajid, getInteractions, logInteraction, getCamperDensity,
// getInternationalCampers.
(function () {
  "use strict";

  var MAX_LIST_ITEMS = 300; // keep the sidebar list fast
  var NO_STATE = "__none__";
  var PLACEHOLDER = '<span class="placeholder">Placeholder data</span>';

  // Colors: main, neutrals, and the density accent (used only for density and a chart's best option).
  var MAIN = "#0f5c4d";
  var MAIN_DARK = "#08372e";
  var GRAY = "#4b5250";
  var RING = "#a50f15";                    // camper rings: dark red from the density accent scale
  var RING_FILL = "rgba(227, 26, 28, 0.10)";
  var MIN_AREA_CAMPERS = 3;                // privacy: never show an area with fewer campers on its own

  var STYLE_URL = "https://tiles.openfreemap.org/styles/positron";
  var US_BOUNDS = [[-124.8, 24.4], [-66.9, 49.4]]; // lower 48, [west, south], [east, north]
  var MOVE_MS = 800;
  var STATE_NAMES = {
    AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado",
    CT: "Connecticut", DE: "Delaware", DC: "District of Columbia", FL: "Florida", GA: "Georgia",
    HI: "Hawaii", ID: "Idaho", IL: "Illinois", IN: "Indiana", IA: "Iowa", KS: "Kansas", KY: "Kentucky",
    LA: "Louisiana", ME: "Maine", MD: "Maryland", MA: "Massachusetts", MI: "Michigan", MN: "Minnesota",
    MS: "Mississippi", MO: "Missouri", MT: "Montana", NE: "Nebraska", NV: "Nevada", NH: "New Hampshire",
    NJ: "New Jersey", NM: "New Mexico", NY: "New York", NC: "North Carolina", ND: "North Dakota",
    OH: "Ohio", OK: "Oklahoma", OR: "Oregon", PA: "Pennsylvania", RI: "Rhode Island",
    SC: "South Carolina", SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah", VT: "Vermont",
    VA: "Virginia", WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming",
    PR: "Puerto Rico"
  };

  // ---- Map --------------------------------------------------------------------

  // Default MapLibre scroll and pinch zoom (continuous, with momentum); no rotation or pitch.
  var map = new maplibregl.Map({
    container: "map",
    style: STYLE_URL,
    bounds: US_BOUNDS,
    fitBoundsOptions: { padding: 20 },
    maxZoom: 18,
    maxPitch: 0,
    dragRotate: false,
    pitchWithRotate: false,
    touchPitch: false
  });
  map.touchZoomRotate.disableRotation();
  map.keyboard.disableRotation();
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-left");

  var mapReady = new Promise(function (resolve) { map.on("load", resolve); });

  function resetToUS() {
    map.fitBounds(US_BOUNDS, { padding: 20, duration: MOVE_MS });
  }

  map.addControl({
    onAdd: function () {
      var group = document.createElement("div");
      group.className = "maplibregl-ctrl maplibregl-ctrl-group";
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "reset-us";
      btn.textContent = "Reset to US";
      btn.title = "Zoom back out to the whole US";
      btn.addEventListener("click", resetToUS);
      group.appendChild(btn);
      return group;
    },
    onRemove: function () {}
  }, "top-left");

  // Zoom to a state's outline when one is picked in the state filter.
  function zoomToState(code) {
    if (!code) return resetToUS();
    if (code === NO_STATE) return;
    MOPUSMap.load().then(function (us) {
      var shape = us.states.filter(function (st) { return st.name === STATE_NAMES[code]; })[0];
      if (!shape) throw new Error("No outline for " + code);
      map.fitBounds(MOPUSMap.bounds(shape.geometry), { padding: 30, duration: MOVE_MS });
    }).catch(function (err) {
      // Fall back to the masajid in that state.
      console.warn("State outline unavailable:", err);
      var pts = all.filter(function (m) { return m.state === code; });
      if (!pts.length) return;
      var b = new maplibregl.LngLatBounds();
      pts.forEach(function (m) { b.extend([m.lng, m.lat]); });
      map.fitBounds(b, { padding: 40, maxZoom: 9, duration: MOVE_MS });
    });
  }

  var searchEl = document.getElementById("search");
  var stateEl = document.getElementById("state-filter");
  var counterEl = document.getElementById("counter");
  var resultsEl = document.getElementById("results");

  var all = [];         // masjid records
  var byId = {};        // id -> masjid record
  var filtered = [];    // records passing current filters

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function withProtocol(url) {
    return /^https?:\/\//i.test(url) ? url : "https://" + url;
  }

  function todayIso() {
    var d = new Date();
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }

  // ---- Masajid layers -------------------------------------------------------------

  // GeoJSON feature ids must be numbers for feature-state; prayersconnect_ids are digits.
  function toGeoJSON(list) {
    return {
      type: "FeatureCollection",
      features: list.map(function (m) {
        return { type: "Feature", id: Number(m.id), geometry: { type: "Point", coordinates: [m.lng, m.lat] }, properties: { id: m.id } };
      })
    };
  }

  var OPEN = ["boolean", ["feature-state", "open"], false];

  function addMasajidLayers() {
    map.addSource("masajid", {
      type: "geojson",
      data: toGeoJSON(filtered),
      cluster: true,
      clusterRadius: 50,
      clusterMaxZoom: 9 // every masjid shows on its own from zoom 10
    });
    map.addLayer({
      id: "clusters",
      type: "circle",
      source: "masajid",
      filter: ["has", "point_count"],
      paint: {
        "circle-color": MAIN,
        "circle-opacity": 0.85,
        "circle-radius": ["step", ["get", "point_count"], 14, 25, 18, 100, 24],
        "circle-stroke-color": "#ffffff",
        "circle-stroke-width": 2
      }
    });
    map.addLayer({
      id: "cluster-count",
      type: "symbol",
      source: "masajid",
      filter: ["has", "point_count"],
      layout: {
        "text-field": ["get", "point_count_abbreviated"],
        "text-font": ["Noto Sans Bold"],
        "text-size": 12,
        "text-allow-overlap": true
      },
      paint: { "text-color": "#ffffff" }
    });
    // A soft dark halo under each masjid so it stands out from the basemap's city dots.
    map.addLayer({
      id: "masjid-halo",
      type: "circle",
      source: "masajid",
      filter: ["!", ["has", "point_count"]],
      paint: {
        "circle-color": MAIN_DARK,
        "circle-opacity": 0.3,
        "circle-radius": ["case", OPEN, 14, 11],
        "circle-blur": 0.6
      }
    }, "clusters");
    map.addLayer({
      id: "masjid-points",
      type: "circle",
      source: "masajid",
      filter: ["!", ["has", "point_count"]],
      paint: {
        "circle-color": MAIN,
        "circle-radius": ["case", OPEN, 8, 6],
        "circle-stroke-color": ["case", OPEN, MAIN_DARK, "#ffffff"],
        "circle-stroke-width": ["case", OPEN, 2.5, 2]
      }
    });

    map.on("click", "clusters", function (e) {
      var f = e.features[0];
      map.getSource("masajid").getClusterExpansionZoom(f.properties.cluster_id).then(function (zoom) {
        map.easeTo({ center: f.geometry.coordinates, zoom: zoom, duration: MOVE_MS });
      });
    });
    map.on("click", "masjid-points", function (e) {
      var m = byId[e.features[0].properties.id];
      if (m) openPopup(m);
    });
    ["clusters", "masjid-points"].forEach(function (id) {
      map.on("mouseenter", id, function () { map.getCanvas().style.cursor = "pointer"; });
      map.on("mouseleave", id, function () { map.getCanvas().style.cursor = ""; });
    });
  }

  // ---- Popup ----------------------------------------------------------------

  // closeOnClick is off: MapLibre's version also fires on the click that opens the
  // next popup and closes it again. A click on empty map closes popups instead.
  var popup = new maplibregl.Popup({ maxWidth: "320px", offset: 10, focusAfterOpen: false, closeOnClick: false });
  var openId = null;

  function setOpen(id) {
    var ready = !!map.getSource("masajid");
    if (openId && ready) map.setFeatureState({ source: "masajid", id: Number(openId) }, { open: false });
    openId = id;
    if (id && ready) map.setFeatureState({ source: "masajid", id: Number(id) }, { open: true });
  }
  popup.on("close", function () { setOpen(null); });

  // MapLibre popups don't auto-pan; nudge the map so the whole popup is visible
  // (it grows when the log form opens). Waits for any fly-to to finish first.
  function keepPopupInView() {
    if (!popup.isOpen()) return;
    if (map.isMoving()) return map.once("moveend", keepPopupInView);
    var r = popup.getElement().getBoundingClientRect();
    var m = map.getContainer().getBoundingClientRect();
    var pad = 12, dx = 0, dy = 0;
    if (r.top < m.top + pad) dy = r.top - (m.top + pad);
    else if (r.bottom > m.bottom - pad) dy = r.bottom - (m.bottom - pad);
    if (r.left < m.left + pad) dx = r.left - (m.left + pad);
    else if (r.right > m.right - pad) dx = r.right - (m.right - pad);
    if (dx || dy) map.panBy([dx, dy], { duration: 300 });
  }

  function infoHtml(m) {
    var h = "";
    if (m.image) {
      h += '<img src="' + esc(m.image) + '" alt="" onerror="this.remove()">';
    }
    h += "<h3>" + esc(m.name || "Unnamed masjid") + "</h3>";
    if (m.address) h += '<div class="row">' + esc(m.address) + "</div>";
    if (m.phone) {
      h += '<div class="row"><span class="label">Phone</span> <a href="tel:' +
        esc(m.phone.replace(/[^\d+]/g, "")) + '">' + esc(m.phone) + "</a></div>";
    }
    if (m.website) {
      h += '<div class="row"><span class="label">Website</span> <a href="' + esc(withProtocol(m.website)) +
        '" target="_blank" rel="noopener noreferrer">' + esc(m.website.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "")) + "</a></div>";
    }
    if (m.facebook) {
      h += '<div class="row"><span class="label">Facebook</span> <a href="' + esc(withProtocol(m.facebook)) +
        '" target="_blank" rel="noopener noreferrer">Open page</a></div>';
    }
    if (m.denomination) h += '<div class="row"><span class="label">Denomination</span> ' + esc(m.denomination) + "</div>";
    if (m.established) h += '<div class="row"><span class="label">Established</span> ' + esc(m.established) + "</div>";
    return h;
  }

  function historyHtml(entries) {
    var h = '<div class="section"><div class="section-head">Outreach history ' + PLACEHOLDER + "</div>";
    if (!entries.length) return h + '<div class="empty">No outreach logged yet.</div></div>';
    h += '<ul class="history">';
    entries.forEach(function (e) {
      h += "<li>" +
        '<div class="h-top"><strong>' + esc(e.date) + "</strong> · " + esc(e.method) + " · " + esc(e.person) + "</div>" +
        (e.notes ? '<div class="h-notes">' + esc(e.notes) + "</div>" : "") +
        (e.nextStep ? '<div class="h-next">Next: ' + esc(e.nextStep) + "</div>" : "") +
        "</li>";
    });
    return h + "</ul></div>";
  }

  function formHtml() {
    return '<details class="log-form"><summary>Log interaction ' + PLACEHOLDER + "</summary>" +
      '<form>' +
      '<p class="note">Note: Saved in this browser only, not in MYNAOS.</p>' +
      '<div class="form-row"><label>Date<input name="date" type="date" required value="' + todayIso() + '"></label>' +
      '<label>Method<select name="method" required>' +
      '<option value="call">Call</option><option value="email">Email</option>' +
      '<option value="visit">Visit</option><option value="event">Event</option></select></label></div>' +
      '<label>MYNA person<input name="person" type="text" required placeholder="Your name"></label>' +
      '<label>Notes<textarea name="notes" rows="2"></textarea></label>' +
      '<label>Next step<input name="nextStep" type="text"></label>' +
      '<div class="form-actions"><button type="submit">Save</button><span class="form-msg"></span></div>' +
      "</form></details>";
  }

  // Fill the CRM part of an open popup. Called again after a save.
  function renderCrm(m, crmEl, message) {
    getInteractions(m.id).then(function (entries) {
      crmEl.innerHTML = historyHtml(entries) + formHtml();
      var details = crmEl.querySelector("details");
      var form = crmEl.querySelector("form");
      var msg = crmEl.querySelector(".form-msg");
      if (message) {
        var saved = document.createElement("div");
        saved.className = "saved-msg";
        saved.textContent = message;
        crmEl.insertBefore(saved, details);
      }
      details.addEventListener("toggle", keepPopupInView);
      keepPopupInView();
      // Keep typing in the form from reaching the map's keyboard shortcuts.
      form.addEventListener("keydown", function (e) { e.stopPropagation(); });
      form.addEventListener("submit", function (e) {
        e.preventDefault();
        var data = new FormData(form);
        logInteraction(m.id, {
          date: data.get("date"),
          person: data.get("person"),
          method: data.get("method"),
          notes: data.get("notes"),
          nextStep: data.get("nextStep")
        }).then(function () {
          renderCrm(m, crmEl, "Interaction saved.");
        }).catch(function (err) {
          msg.textContent = err.message;
        });
      });
    }).catch(function (err) {
      crmEl.textContent = "Could not load outreach data: " + err.message;
    });
  }

  function openPopup(m) {
    var el = document.createElement("div");
    el.className = "mop-popup";
    el.innerHTML = infoHtml(m);
    var crmEl = document.createElement("div");
    el.appendChild(crmEl);
    // addTo() closes the previous popup (which clears its highlight), so highlight after.
    camperPopup.remove();
    popup.setLngLat([m.lng, m.lat]).setDOMContent(el).addTo(map);
    setOpen(m.id);
    renderCrm(m, crmEl);
  }

  // ---- Masajid list, search and filters --------------------------------------

  function fillSelect(select, values, labelFor) {
    values.forEach(function (v) {
      var opt = document.createElement("option");
      opt.value = v;
      opt.textContent = labelFor(v);
      select.appendChild(opt);
    });
  }

  function uniqueSorted(list) {
    return Array.from(new Set(list)).sort();
  }

  function matches(m, q, state) {
    if (state) {
      if (state === NO_STATE ? m.state : m.state !== state) return false;
    }
    if (q) {
      return m.name.toLowerCase().indexOf(q) !== -1 || m.city.toLowerCase().indexOf(q) !== -1;
    }
    return true;
  }

  function applyFilters() {
    var q = searchEl.value.trim().toLowerCase();
    var state = stateEl.value;

    filtered = all.filter(function (m) { return matches(m, q, state); });

    var source = map.getSource("masajid");
    if (source) source.setData(toGeoJSON(filtered));

    renderList();
    updateCounter();
  }

  function renderList() {
    var frag = document.createDocumentFragment();
    filtered.slice(0, MAX_LIST_ITEMS).forEach(function (m) {
      var li = document.createElement("li");
      li.dataset.id = m.id;
      var loc = [m.city, m.state].filter(Boolean).join(", ");
      li.innerHTML = '<div class="r-name">' + esc(m.name || "Unnamed masjid") + "</div>" +
        (loc ? '<div class="r-loc">' + esc(loc) + "</div>" : "");
      frag.appendChild(li);
    });
    if (filtered.length > MAX_LIST_ITEMS) {
      var more = document.createElement("li");
      more.className = "more";
      more.textContent = "Showing first " + MAX_LIST_ITEMS + ". Search or filter to narrow down.";
      frag.appendChild(more);
    }
    if (!filtered.length) {
      var none = document.createElement("li");
      none.className = "more";
      none.textContent = "No masajid match.";
      frag.appendChild(none);
    }
    resultsEl.innerHTML = "";
    resultsEl.appendChild(frag);
    resultsEl.scrollTop = 0;
  }

  function updateCounter() {
    var bounds = map.getBounds();
    var inView = 0;
    filtered.forEach(function (m) {
      if (bounds.contains([m.lng, m.lat])) inView++;
    });
    counterEl.innerHTML = "<strong>" + inView.toLocaleString() + "</strong> masajid visible on map &middot; " +
      filtered.length.toLocaleString() + " of " + all.length.toLocaleString() + " match filters";
  }

  function focusMasjid(id) {
    var m = byId[id];
    if (!m) return;
    if (filtered.indexOf(m) === -1) {
      // Hidden by the current search or filters: clear them so the masjid is on the map.
      searchEl.value = "";
      stateEl.value = "";
      applyFilters();
    }
    // Zoom 13 is past clusterMaxZoom, so the masjid shows on its own.
    map.flyTo({ center: [m.lng, m.lat], zoom: Math.max(map.getZoom(), 13), duration: MOVE_MS });
    openPopup(m);
  }

  resultsEl.addEventListener("click", function (e) {
    var li = e.target.closest("li[data-id]");
    if (li) focusMasjid(li.dataset.id);
  });

  var searchTimer;
  searchEl.addEventListener("input", function () {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(applyFilters, 150);
  });
  stateEl.addEventListener("change", function () {
    applyFilters();
    zoomToState(stateEl.value);
  });
  map.on("moveend", updateCounter);

  // ---- Borders ------------------------------------------------------------------

  // Id of the basemap's first label layer: borders and density go under it, so
  // city names sit on top.
  function firstLabelLayer() {
    var layers = map.getStyle().layers;
    for (var i = 0; i < layers.length; i++) if (layers[i].type === "symbol") return layers[i].id;
    return undefined;
  }

  // US state borders and the US/Canada outline: always shown, subtle; a bit
  // stronger while camper density is on.
  var coverageReady = mapReady.then(function () { return MOPUSMap.loadCoverage(); });
  coverageReady.then(function (coverage) {
    var before = firstLabelLayer();
    map.addSource("borders-states", { type: "geojson", data: { type: "Feature", properties: {}, geometry: coverage.stateBorders } });
    map.addLayer({
      id: "borders-states",
      type: "line",
      source: "borders-states",
      paint: { "line-color": GRAY, "line-width": ["interpolate", ["linear"], ["zoom"], 3, 0.5, 8, 1.1] }
    }, before);
    map.addSource("borders-outline", {
      type: "geojson",
      data: { type: "FeatureCollection", features: coverage.areas.map(function (g) { return { type: "Feature", properties: {}, geometry: g }; }) }
    });
    map.addLayer({
      id: "borders-outline",
      type: "line",
      source: "borders-outline",
      paint: { "line-color": GRAY, "line-width": ["interpolate", ["linear"], ["zoom"], 3, 0.8, 8, 1.5] }
    }, before);
    setBordersStrong(densityOn);
  }).catch(function (err) {
    console.error("Borders unavailable:", err);
  });

  function setBordersStrong(on) {
    if (!map.getLayer("borders-states")) return;
    map.setPaintProperty("borders-states", "line-opacity", on ? 0.5 : 0.25);
    map.setPaintProperty("borders-outline", "line-opacity", on ? 0.75 : 0.4);
  }

  // Density images go under the borders (or under the labels if borders aren't loaded).
  function beforeBorders() {
    return map.getLayer("borders-states") ? "borders-states" : firstLabelLayer();
  }

  // ---- Camper density -------------------------------------------------------------

  // Rough distance in miles between two { lat, lng } points (fine at these scales).
  function miles(a, b) {
    var dy = (a.lat - b.lat) * 69, dx = (a.lng - b.lng) * 69 * Math.cos(a.lat * Math.PI / 180);
    return Math.sqrt(dx * dx + dy * dy);
  }

  // Camper density surface (js/density.js), clipped to the US, Canada and Puerto
  // Rico (js/usmap.js).
  var densityPoints = getCamperDensity();
  var densityGrid = densityPoints.then(function (points) { return MOPDensity.computeGrid(points); });
  // Privacy-safe areas: every area has at least MIN_AREA_CAMPERS campers. Used for
  // the camper rings and for the detailed (zoomed-in) density.
  var safeAreas = densityPoints.then(mergeSmallAreas);
  var densityOn = false;
  var DENSITY_OPACITY = 0.75;

  // Merge every area under MIN_AREA_CAMPERS into its nearest neighbor, smallest
  // first, until none is left. The merged area keeps the larger area's location.
  function mergeSmallAreas(points) {
    var areas = points.map(function (p) {
      return { zip: p.zip, country: p.country, lat: p.lat, lng: p.lng, count: p.count, byCamp: Object.assign({}, p.byCamp), zips: 1 };
    });
    for (;;) {
      var small = null;
      areas.forEach(function (a) { if (a.count < MIN_AREA_CAMPERS && (!small || a.count < small.count)) small = a; });
      if (!small) break;
      areas.splice(areas.indexOf(small), 1);
      var nearest = null, best = Infinity;
      areas.forEach(function (a) { var d = miles(small, a); if (d < best) { best = d; nearest = a; } });
      if (!nearest) break; // nothing left to merge into: the area is dropped
      nearest.count += small.count;
      nearest.zips += small.zips;
      Object.keys(small.byCamp).forEach(function (k) { nearest.byCamp[k] += small.byCamp[k]; });
    }
    return areas;
  }

  // ---- National image (zoom below 6) and detailed images (zoom 6 and above)

  var DETAIL_MIN_ZOOM = 6;
  var DETAIL_DEBOUNCE_MS = 300;
  var DETAIL_MARGIN = 0.2;      // render 20% beyond each edge of the view
  var DETAIL_CACHE_SIZE = 5;
  var DETAIL_MAX_WIDTH = 2000;  // px
  var DETAIL_PX_PER_SAMPLE = 1.5; // about one sample per 1.5 screen pixels; the GPU smooths the rest
  var FADE_MS = 400;
  // shown: the cache entry on screen; layerId: its map layer. Each detailed render
  // gets its own image source and layer, so the old one stays until the new one fades in.
  var detail = { timer: null, token: 0, cache: [], shown: null, layerId: null, seq: 0 };
  var nationalHidden = false;
  var nationalMax = 0;
  var drawingNational = null;
  var maxLabel = null;          // legend element, set when the legend is created

  // Kernel width for the detailed view: about 70 miles at zoom 5 down to 5 miles at zoom 10+.
  function sigmaForZoom(z) {
    var t = Math.min(Math.max((z - 5) / 5, 0), 1);
    return Math.max(5, 70 * Math.pow(5 / 70, t));
  }

  function setLegend(most, inView) {
    if (maxLabel) maxLabel.textContent = (inView ? "Most campers in view (" : "Most campers (") + Math.round(most) + ")";
  }

  function addNationalLayer() {
    drawingNational = drawingNational || Promise.all([densityGrid, coverageReady.catch(function (err) {
      console.error("Coverage outline unavailable, drawing density unclipped:", err);
      return null;
    })]).then(function (res) {
      return MOPDensity.renderImage(res[0], res[1]);
    }).then(function (image) {
      map.addSource("density", { type: "image", url: image.url, coordinates: image.coordinates });
      map.addLayer({
        id: "density",
        type: "raster",
        source: "density",
        paint: {
          "raster-opacity": DENSITY_OPACITY,
          "raster-opacity-transition": { duration: 200, delay: 0 },
          "raster-fade-duration": 0,
          "raster-resampling": "linear"
        }
      }, beforeBorders());
    });
    return drawingNational;
  }

  // The view plus a margin, snapped outward to a quarter of the view's size so
  // small pans land on the same area and reuse a cached render.
  function detailArea(view) {
    var w = view.west, e = view.east, s = view.south, n = view.north;
    var ux = (e - w) / 4, uy = (n - s) / 4, dx = (e - w) * DETAIL_MARGIN, dy = (n - s) * DETAIL_MARGIN;
    return {
      west: Math.floor((w - dx) / ux) * ux,
      east: Math.ceil((e + dx) / ux) * ux,
      south: Math.max(-84, Math.floor((s - dy) / uy) * uy),
      north: Math.min(84, Math.ceil((n + dy) / uy) * uy)
    };
  }

  function currentView() {
    var b = map.getBounds();
    return { west: b.getWest(), east: b.getEast(), south: b.getSouth(), north: b.getNorth() };
  }

  function rememberDetail(entry) {
    detail.cache.unshift(entry);
    while (detail.cache.length > DETAIL_CACHE_SIZE) {
      var old = detail.cache.pop();
      if (old !== detail.shown) URL.revokeObjectURL(old.url);
    }
  }

  // Render the visible area with a narrower kernel, in time slices, after the
  // map has stopped moving. A newer move cancels it.
  function renderDetail() {
    if (!densityOn || map.getZoom() < DETAIL_MIN_ZOOM) return;
    var zq = Math.round(map.getZoom() * 2) / 2;
    var sigma = sigmaForZoom(zq);
    var view = currentView();
    var area = detailArea(view);
    var key = [zq, area.west, area.south, area.east, area.north].map(function (v) { return v.toFixed(4); }).join(",");
    var hit = detail.cache.filter(function (c) { return c.key === key; })[0];
    if (hit) {
      detail.cache.splice(detail.cache.indexOf(hit), 1);
      detail.cache.unshift(hit);
      return showDetail(hit);
    }
    var token = ++detail.token;
    function cancelled() { return token !== detail.token || !densityOn; }
    Promise.all([safeAreas, coverageReady.catch(function () { return null; })]).then(function (res) {
      if (cancelled()) return;
      var grid = MOPDensity.computeGrid(res[0], { sigmaMiles: sigma, step: Math.max(0.01, sigma / 3 / 69), bounds: area });
      var most = grid.maxIn(view);
      var width = Math.min(DETAIL_MAX_WIDTH,
        (area.east - area.west) / (view.east - view.west) * map.getContainer().clientWidth / DETAIL_PX_PER_SAMPLE);
      return MOPDensity.renderImage(grid, res[1], { area: area, width: width, samplePx: 1, max: most || grid.max || 1, isCancelled: cancelled })
        .then(function (image) {
          var entry = { key: key, url: image.url, coordinates: image.coordinates, area: area, most: most, sigma: sigma };
          rememberDetail(entry);
          if (!cancelled()) showDetail(entry);
        });
    }).catch(function (err) {
      if (!err.cancelled) console.error("Detailed camper density failed:", err);
    });
  }

  // Fade a detailed layer out, then remove it and its source.
  function retireDetailLayer(id) {
    if (!id || !map.getLayer(id)) return;
    map.setPaintProperty(id, "raster-opacity", 0);
    setTimeout(function () {
      if (id === detail.layerId) return; // shown again in the meantime
      if (map.getLayer(id)) map.removeLayer(id);
      if (map.getSource(id)) map.removeSource(id);
    }, FADE_MS + 100);
  }

  // Fade the new detailed image in over the previous one.
  function showDetail(entry) {
    if (detail.shown === entry && detail.layerId && map.getLayer(detail.layerId)) {
      setLegend(entry.most, true);
      return updateNationalVisibility();
    }
    if (!densityOn || map.getZoom() < DETAIL_MIN_ZOOM) return;
    var id = "density-detail-" + (++detail.seq);
    map.addSource(id, { type: "image", url: entry.url, coordinates: entry.coordinates });
    map.addLayer({
      id: id,
      type: "raster",
      source: id,
      paint: {
        "raster-opacity": 0,
        "raster-opacity-transition": { duration: FADE_MS, delay: 0 },
        "raster-fade-duration": 0,
        "raster-resampling": "linear"
      }
    }, beforeBorders());
    map.setPaintProperty(id, "raster-opacity", DENSITY_OPACITY);
    var previous = detail.layerId;
    detail.layerId = id;
    detail.shown = entry;
    retireDetailLayer(previous);
    setLegend(entry.most, true);
    updateNationalVisibility();
  }

  function hideDetail() {
    clearTimeout(detail.timer);
    detail.token++;
    var previous = detail.layerId;
    detail.layerId = null;
    detail.shown = null;
    retireDetailLayer(previous);
    setLegend(nationalMax, false);
    updateNationalVisibility();
  }

  // The national image is hidden while a detailed image covers the whole view,
  // so the two don't stack; it comes back as soon as the view leaves that area.
  function updateNationalVisibility() {
    if (!map.getLayer("density")) return;
    var hide = false;
    if (densityOn && detail.shown && map.getZoom() >= DETAIL_MIN_ZOOM) {
      var v = currentView(), a = detail.shown.area;
      hide = v.west >= a.west && v.east <= a.east && v.south >= a.south && v.north <= a.north;
    }
    if (hide !== nationalHidden) {
      nationalHidden = hide;
      map.setPaintProperty("density", "raster-opacity", hide ? 0 : DENSITY_OPACITY);
    }
  }

  map.on("movestart", function () {
    clearTimeout(detail.timer);
    detail.token++; // abandon any render in progress
  });
  map.on("move", function () {
    if (detail.shown && map.getZoom() < DETAIL_MIN_ZOOM) hideDetail();
    else updateNationalVisibility();
  });
  map.on("moveend", function () {
    clearTimeout(detail.timer);
    if (!densityOn) return;
    if (map.getZoom() < DETAIL_MIN_ZOOM) return hideDetail();
    detail.timer = setTimeout(renderDetail, DETAIL_DEBOUNCE_MS);
  });

  function setDensity(on, status) {
    densityOn = on;
    setBordersStrong(on);
    if (!on) {
      hideDetail();
      if (map.getLayer("density")) map.setLayoutProperty("density", "visibility", "none");
      return;
    }
    status.hidden = false;
    addNationalLayer().then(function () {
      status.hidden = true;
      if (!densityOn) return;
      map.setLayoutProperty("density", "visibility", "visible");
      updateNationalVisibility();
      if (map.getZoom() >= DETAIL_MIN_ZOOM) renderDetail();
      else setLegend(nationalMax, false);
    }).catch(function (err) {
      status.textContent = "Could not draw camper density: " + err.message;
    });
  }

  // ---- Camper origins (rings) --------------------------------------------------------

  var camperPopup = new maplibregl.Popup({ maxWidth: "280px", offset: 6, closeOnClick: false });

  // Clicking empty map (no masjid, cluster or camper ring) closes any open popup.
  map.on("click", function (e) {
    var layers = ["clusters", "masjid-points", "camper-rings"].filter(function (id) {
      return map.getLayer(id) && map.getLayoutProperty(id, "visibility") !== "none";
    });
    if (!map.queryRenderedFeatures(e.point, { layers: layers }).length) {
      popup.remove();
      camperPopup.remove();
    }
  });
  var campRegions = [];
  var addingCampers = null;

  // A readable name for an area: the nearest masjid's city, plus the zip or postal code.
  function areaLabel(a) {
    var more = a.zips > 1 ? " + " + (a.zips - 1) + " nearby" : "";
    if (a.country === "CA") return "Postal area " + a.zip + more + ", Canada";
    var nearest = null, best = 40;
    all.forEach(function (m) { var d = miles(a, m); if (d < best) { best = d; nearest = m; } });
    var code = "zip " + a.zip + more;
    if (nearest && nearest.city) return "Near " + nearest.city + (nearest.state ? ", " + nearest.state : "") + " (" + code + ")";
    return "Area around " + code + (a.country === "PR" ? ", Puerto Rico" : "");
  }

  function addCamperLayers(areas) {
    campRegions = Object.keys(areas[0].byCamp);
    var clusterProperties = { count: ["+", ["get", "count"]], zips: ["+", ["get", "zips"]] };
    campRegions.forEach(function (r, i) { clusterProperties["c" + i] = ["+", ["get", "c" + i]]; });
    map.addSource("campers", {
      type: "geojson",
      data: {
        type: "FeatureCollection",
        features: areas.map(function (a) {
          var props = { count: a.count, zips: a.zips, label: areaLabel(a) };
          campRegions.forEach(function (r, i) { props["c" + i] = a.byCamp[r]; });
          return { type: "Feature", geometry: { type: "Point", coordinates: [a.lng, a.lat] }, properties: props };
        })
      },
      cluster: true,
      clusterRadius: 45,
      clusterMaxZoom: 11,
      clusterProperties: clusterProperties
    });
    // Under the masajid, so solid green circles stay on top and clickable.
    var before = map.getLayer("masjid-halo") ? "masjid-halo" : undefined;
    map.addLayer({
      id: "camper-rings",
      type: "circle",
      source: "campers",
      paint: {
        "circle-color": RING_FILL,
        "circle-stroke-color": RING,
        "circle-stroke-width": 2,
        "circle-radius": ["interpolate", ["linear"], ["sqrt", ["get", "count"]], 1.7, 9, 5, 15, 12, 26, 35, 44]
      }
    }, before);
    map.addLayer({
      id: "camper-count",
      type: "symbol",
      source: "campers",
      layout: {
        "text-field": ["to-string", ["get", "count"]],
        "text-font": ["Noto Sans Bold"],
        "text-size": 11,
        "text-allow-overlap": true
      },
      paint: { "text-color": RING, "text-halo-color": "#ffffff", "text-halo-width": 1 }
    }, before);

    map.on("click", "camper-rings", function (e) {
      // A masjid under the click wins; its own popup opens instead.
      if (map.queryRenderedFeatures(e.point, { layers: ["masjid-points", "clusters"] }).length) return;
      var p = e.features[0].properties;
      var title = p.cluster ? Number(p.zips).toLocaleString() + " areas" : p.label;
      var rows = campRegions.map(function (r, i) { return { region: r, n: Number(p["c" + i]) || 0, i: i }; })
        .sort(function (a, b) { return b.n - a.n || a.i - b.i; });
      popup.remove();
      camperPopup.setLngLat(e.features[0].geometry.coordinates).setHTML(
        '<div class="mop-popup camper-popup"><h3>' + esc(title) + "</h3>" +
        '<div class="row">' + Number(p.count).toLocaleString() + " campers</div>" +
        '<div class="section"><div class="section-head">By camp region ' + PLACEHOLDER + "</div>" +
        '<table class="camp-table">' + rows.map(function (r) {
          return '<tr class="' + (r.n ? "" : "zero") + '"><td>' + esc(r.region) + '</td><td class="num">' + r.n + "</td></tr>";
        }).join("") + "</table></div></div>"
      ).addTo(map);
    });
    ["camper-rings"].forEach(function (id) {
      map.on("mouseenter", id, function () { map.getCanvas().style.cursor = "pointer"; });
      map.on("mouseleave", id, function () { map.getCanvas().style.cursor = ""; });
    });
  }

  function setCamperOrigins(on) {
    if (!on) {
      camperPopup.remove();
      ["camper-rings", "camper-count"].forEach(function (id) {
        if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", "none");
      });
      return;
    }
    addingCampers = addingCampers || Promise.all([mapReady, safeAreas, masajidLoaded]).then(function (res) {
      addCamperLayers(res[1]);
    });
    addingCampers.then(function () {
      if (!document.getElementById("origins-toggle").checked) return;
      ["camper-rings", "camper-count"].forEach(function (id) { map.setLayoutProperty(id, "visibility", "visible"); });
    }).catch(function (err) {
      console.error("Camper origins unavailable:", err);
    });
  }

  // ---- Legend ------------------------------------------------------------------

  function addDensityControl(points, grid, international) {
    var total = points.reduce(function (s, p) { return s + p.count; }, 0);
    var outside = international.reduce(function (s, c) { return s + c.count; }, 0);
    nationalMax = grid.max;

    map.addControl({
      onAdd: function () {
        var div = document.createElement("div");
        div.className = "maplibregl-ctrl density-control";
        div.innerHTML =
          '<label class="toggle"><input type="checkbox" id="density-toggle"> Show camper density ' + PLACEHOLDER + "</label>" +
          '<div class="density-body" hidden>' +
          '<div class="legend-bar" style="background:' + MOPDensity.legendGradient() + '"></div>' +
          '<div class="legend-labels"><span>0</span><span id="density-max-label"></span></div>' +
          '<div class="density-outside" id="density-outside">Plus ' + outside.toLocaleString() + " campers outside US/Canada/PR</div>" +
          '<div class="density-status" id="density-status" hidden>Drawing map…</div>' +
          '<p class="note">Campers nearby, weighted by distance, on a log scale; sharper as you zoom in. ' +
          total.toLocaleString() + " campers, counted by zip or postal area only.</p>" +
          "</div>" +
          '<label class="toggle"><input type="checkbox" id="origins-toggle"> Show camper origins</label>' +
          '<p class="note key">Green circles: masajid. Red rings: where campers come from.</p>';

        maxLabel = div.querySelector("#density-max-label");
        setLegend(nationalMax, false);
        var body = div.querySelector(".density-body");
        var status = div.querySelector("#density-status");
        div.querySelector("#density-toggle").addEventListener("change", function (e) {
          body.hidden = !e.target.checked;
          setDensity(e.target.checked, status);
        });
        div.querySelector("#origins-toggle").addEventListener("change", function (e) {
          setCamperOrigins(e.target.checked);
        });
        return div;
      },
      onRemove: function () {}
    }, "top-right");
  }

  // ---- Start ------------------------------------------------------------------

  var masajidLoaded = getMasajid().then(function (list) {
    all = list.sort(function (a, b) { return a.name.localeCompare(b.name); });
    all.forEach(function (m) { byId[m.id] = m; });

    var states = uniqueSorted(all.map(function (m) { return m.state; }).filter(Boolean));
    fillSelect(stateEl, states, function (s) { return s; });
    if (all.some(function (m) { return !m.state; })) fillSelect(stateEl, [NO_STATE], function () { return "Unknown"; });

    applyFilters();
  }).catch(function (err) {
    counterEl.textContent = "Could not load data: " + err.message;
    console.error(err);
  });

  Promise.all([mapReady, masajidLoaded]).then(function () {
    addMasajidLayers();
    updateCounter();
  });

  Promise.all([densityPoints, densityGrid, getInternationalCampers()]).then(function (res) {
    addDensityControl(res[0], res[1], res[2]);
  }).catch(function (err) {
    console.error("Camper density unavailable:", err);
  });
})();
