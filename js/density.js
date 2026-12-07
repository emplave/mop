// Camper density as a smooth, continuous color surface (like a weather
// temperature map) over the US, Canada and Puerto Rico.
//
// 1. computeGrid() spreads each zip's camper count over a lat/lng grid with a
//    Gaussian kernel. Defaults: the national grid (70-mile kernel, 0.2° steps).
//    The map also asks for small local grids with a narrower kernel when zoomed in.
// 2. renderImage() draws a grid into a canvas in Web Mercator (the map's
//    projection): sampled bilinearly, colored on a log scale, smoothed and
//    clipped to the coverage area. It works in short time slices, and encodes
//    the PNG in a background worker, so it never blocks the map. Borders are
//    NOT baked in; the map draws them as lines.
// 3. The map shows each image as an image source, so zooming and panning only
//    scale and move a picture; the GPU smooths it when scaled up.
(function () {
  "use strict";

  var STEP = 0.2;          // national grid spacing in degrees
  var SIGMA_MILES = 70;    // national kernel width; color blends over roughly 100 to 150 miles
  var MILES_PER_DEG = 69;

  // National image area: Hawaii, Puerto Rico and the US through northern Canada.
  var IMAGE = { south: 15, north: 75, west: -180, east: -50 };
  var IMAGE_WIDTH = 2048;  // px; the map smooths it further when zoomed in
  var SAMPLE_PX = 2;       // sample the grid every 2 image pixels, then smooth up
  var SLICE_MS = 8;        // longest stretch of work before yielding to the map

  // White for 0, through yellow and orange, to dark red at the densest area.
  var STOPS = [
    [0.0, [255, 255, 255]],
    [0.15, [255, 255, 178]],
    [0.35, [254, 204, 92]],
    [0.55, [253, 141, 60]],
    [0.75, [227, 26, 28]],
    [1.0, [128, 0, 38]]
  ];

  var LUT = (function () {
    var lut = new Uint8ClampedArray(256 * 3);
    for (var i = 0; i < 256; i++) {
      var t = i / 255, k = 1;
      while (k < STOPS.length - 1 && STOPS[k][0] < t) k++;
      var a = STOPS[k - 1], b = STOPS[k], f = (t - a[0]) / (b[0] - a[0]);
      for (var c = 0; c < 3; c++) lut[i * 3 + c] = a[1][c] + (b[1][c] - a[1][c]) * f;
    }
    return lut;
  })();

  // 0..1 position on the color scale for a density value. Log scale: with
  // square root, New York (about 14x Chicago) left other metros pale yellow.
  function scale(value, max) {
    return max > 0 ? Math.min(Math.log1p(value) / Math.log1p(max), 1) : 0;
  }

  // opts (all optional): sigmaMiles, step (degrees), bounds {south, north, west, east}
  // to build a grid for just that area (only points that reach it are used).
  function computeGrid(points, opts) {
    opts = opts || {};
    var sigma = opts.sigmaMiles || SIGMA_MILES;
    var step = opts.step || STEP;
    var reach = 3 * sigma / MILES_PER_DEG; // degrees of latitude
    var lat0, lat1, lng0, lng1;
    if (opts.bounds) {
      lat0 = opts.bounds.south; lat1 = opts.bounds.north;
      lng0 = opts.bounds.west; lng1 = opts.bounds.east;
    } else {
      lat0 = Infinity; lat1 = -Infinity; lng0 = Infinity; lng1 = -Infinity;
      points.forEach(function (p) {
        lat0 = Math.min(lat0, p.lat); lat1 = Math.max(lat1, p.lat);
        lng0 = Math.min(lng0, p.lng); lng1 = Math.max(lng1, p.lng);
      });
    }
    lat0 -= reach; lat1 += reach;
    lng0 -= reach * 1.6; lng1 += reach * 1.6; // longitude degrees are shorter
    var rows = Math.ceil((lat1 - lat0) / step) + 1;
    var cols = Math.ceil((lng1 - lng0) / step) + 1;
    var values = new Float32Array(rows * cols);
    var twoSigma2 = 2 * sigma * sigma;

    points.forEach(function (p) {
      if (p.lat < lat0 || p.lat > lat1 || p.lng < lng0 || p.lng > lng1) return;
      var cosLat = Math.cos(p.lat * Math.PI / 180);
      var reachLng = reach / Math.max(cosLat, 0.2);
      var r0 = Math.max(0, Math.floor((p.lat - reach - lat0) / step));
      var r1 = Math.min(rows - 1, Math.ceil((p.lat + reach - lat0) / step));
      var c0 = Math.max(0, Math.floor((p.lng - reachLng - lng0) / step));
      var c1 = Math.min(cols - 1, Math.ceil((p.lng + reachLng - lng0) / step));
      for (var r = r0; r <= r1; r++) {
        var dy = (lat0 + r * step - p.lat) * MILES_PER_DEG;
        for (var c = c0; c <= c1; c++) {
          var dx = (lng0 + c * step - p.lng) * MILES_PER_DEG * cosLat;
          var d2 = dx * dx + dy * dy;
          if (d2 < 9 * sigma * sigma) values[r * cols + c] += p.count * Math.exp(-d2 / twoSigma2);
        }
      }
    });

    var max = 0;
    for (var i = 0; i < values.length; i++) if (values[i] > max) max = values[i];

    // Bilinear sample: kernel-weighted campers near a point.
    function sample(lat, lng) {
      var y = (lat - lat0) / step, x = (lng - lng0) / step;
      if (y < 0 || x < 0 || y >= rows - 1 || x >= cols - 1) return 0;
      var r = Math.floor(y), c = Math.floor(x), fy = y - r, fx = x - c, i = r * cols + c;
      return values[i] * (1 - fx) * (1 - fy) + values[i + 1] * fx * (1 - fy) +
        values[i + cols] * (1 - fx) * fy + values[i + cols + 1] * fx * fy;
    }

    // Highest value inside an area {south, north, west, east}.
    function maxIn(b) {
      var r0 = Math.max(0, Math.floor((b.south - lat0) / step)), r1 = Math.min(rows - 1, Math.ceil((b.north - lat0) / step));
      var c0 = Math.max(0, Math.floor((b.west - lng0) / step)), c1 = Math.min(cols - 1, Math.ceil((b.east - lng0) / step));
      var m = 0;
      for (var r = r0; r <= r1; r++) for (var c = c0; c <= c1; c++) if (values[r * cols + c] > m) m = values[r * cols + c];
      return m;
    }

    return { max: max, sample: sample, maxIn: maxIn, sigmaMiles: sigma };
  }

  // ---- Web Mercator image math ---------------------------------------------------

  function mercY(lat) {
    return Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360));
  }

  // Cut a ring [[lng, lat], ...] down to a rectangle (Sutherland-Hodgman), so a
  // small image traces only the stretch of coastline that crosses it.
  function clipRingToRect(ring, r) {
    var edges = [
      function (p) { return p[0] >= r.west; }, function (p) { return p[0] <= r.east; },
      function (p) { return p[1] >= r.south; }, function (p) { return p[1] <= r.north; }
    ];
    var cuts = [
      function (a, b) { var t = (r.west - a[0]) / (b[0] - a[0]); return [r.west, a[1] + t * (b[1] - a[1])]; },
      function (a, b) { var t = (r.east - a[0]) / (b[0] - a[0]); return [r.east, a[1] + t * (b[1] - a[1])]; },
      function (a, b) { var t = (r.south - a[1]) / (b[1] - a[1]); return [a[0] + t * (b[0] - a[0]), r.south]; },
      function (a, b) { var t = (r.north - a[1]) / (b[1] - a[1]); return [a[0] + t * (b[0] - a[0]), r.north]; }
    ];
    var out = ring;
    for (var e = 0; e < 4 && out.length; e++) {
      var input = out, inside = edges[e], cut = cuts[e];
      out = [];
      for (var i = 0; i < input.length; i++) {
        var cur = input[i], prev = input[(i + input.length - 1) % input.length];
        if (inside(cur)) {
          if (!inside(prev)) out.push(cut(prev, cur));
          out.push(cur);
        } else if (inside(prev)) {
          out.push(cut(prev, cur));
        }
      }
    }
    return out;
  }

  // Bounding boxes of polygon rings, cached, so a small image skips rings that
  // don't touch it.
  var ringBoxes = new WeakMap();
  function boxedRings(geometry) {
    if (!ringBoxes.has(geometry)) {
      var polys = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates, out = [];
      polys.forEach(function (poly) {
        poly.forEach(function (ring) {
          var w = Infinity, e = -Infinity, s = Infinity, n = -Infinity;
          ring.forEach(function (pt) { w = Math.min(w, pt[0]); e = Math.max(e, pt[0]); s = Math.min(s, pt[1]); n = Math.max(n, pt[1]); });
          out.push({ ring: ring, w: w, e: e, s: s, n: n });
        });
      });
      ringBoxes.set(geometry, out);
    }
    return ringBoxes.get(geometry);
  }

  // Resolve after giving the browser a chance to draw the map.
  function yieldToMap() {
    return new Promise(function (resolve) { setTimeout(resolve, 0); });
  }

  function cancelledError() {
    var err = new Error("cancelled");
    err.cancelled = true;
    return err;
  }

  // Encode a canvas as a PNG blob URL in a background worker (OffscreenCanvas),
  // so the main thread stays free. Falls back to canvas.toBlob where unsupported.
  var encoder = null;
  var WORKER_SRC =
    "onmessage = function (e) {" +
    "  var b = e.data.bitmap, c = new OffscreenCanvas(b.width, b.height);" +
    "  c.getContext('2d').drawImage(b, 0, 0); b.close();" +
    "  c.convertToBlob({ type: 'image/png' }).then(" +
    "    function (blob) { postMessage({ id: e.data.id, blob: blob }); }," +
    "    function (err) { postMessage({ id: e.data.id, error: String(err) }); });" +
    "};";

  function encodeHere(canvas) {
    return new Promise(function (resolve, reject) {
      canvas.toBlob(function (blob) {
        if (blob) resolve(blob); else reject(new Error("Could not encode the density image"));
      }, "image/png");
    });
  }

  function encodePng(canvas) {
    if (typeof OffscreenCanvas === "undefined" || typeof Worker === "undefined" || !window.createImageBitmap) {
      return encodeHere(canvas);
    }
    if (!encoder) {
      try {
        encoder = { worker: new Worker(URL.createObjectURL(new Blob([WORKER_SRC], { type: "text/javascript" }))), next: 0, waiting: {} };
        encoder.worker.onmessage = function (e) {
          var job = encoder.waiting[e.data.id];
          delete encoder.waiting[e.data.id];
          if (job) { if (e.data.blob) job.resolve(e.data.blob); else job.reject(new Error(e.data.error)); }
        };
      } catch (err) {
        encoder = false;
      }
    }
    if (!encoder) return encodeHere(canvas);
    return createImageBitmap(canvas).then(function (bitmap) {
      return new Promise(function (resolve, reject) {
        var id = ++encoder.next;
        encoder.waiting[id] = { resolve: resolve, reject: reject };
        encoder.worker.postMessage({ id: id, bitmap: bitmap }, [bitmap]);
      });
    });
  }

  // Render a grid into an image. opts (all optional):
  //   area {south, north, west, east} (default: the national area), width in px
  //   (default 2048), samplePx (default 2), max (the value shown as darkest red;
  //   default grid.max), isCancelled() to abandon a render that is no longer needed.
  // coverage = { areas: [geometry], ... } or null (then the image is unclipped).
  // Promise of { url, coordinates }, where url is a PNG blob URL and coordinates
  // are the four corners (top-left, top-right, bottom-right, bottom-left) as
  // [lng, lat] for a MapLibre image source. Rejects with err.cancelled if
  // isCancelled() becomes true.
  function renderImage(grid, coverage, opts) {
    opts = opts || {};
    var area = opts.area || IMAGE;
    var width = Math.round(opts.width || IMAGE_WIDTH);
    var samplePx = opts.samplePx || SAMPLE_PX;
    var max = opts.max || grid.max;
    var isCancelled = opts.isCancelled || function () { return false; };

    var mNorth = mercY(area.north), mSouth = mercY(area.south), lngSpan = area.east - area.west;
    var height = Math.max(1, Math.round(width * (mNorth - mSouth) / (lngSpan * Math.PI / 180)));
    function toPx(lng, lat) {
      return [(lng - area.west) / lngSpan * width, (mNorth - mercY(lat)) / (mNorth - mSouth) * height];
    }

    // 1. Sample the grid at low resolution, a few rows at a time.
    var sw = Math.ceil(width / samplePx), sh = Math.ceil(height / samplePx);
    var small = document.createElement("canvas");
    small.width = sw;
    small.height = sh;
    var sctx = small.getContext("2d");
    var img = sctx.createImageData(sw, sh), px = img.data;
    var lngs = new Float64Array(sw), lats = new Float64Array(sh), x, y;
    for (x = 0; x < sw; x++) lngs[x] = area.west + (x + 0.5) * samplePx / width * lngSpan;
    for (y = 0; y < sh; y++) {
      var m = mNorth - (y + 0.5) * samplePx / height * (mNorth - mSouth);
      lats[y] = Math.atan(Math.sinh(m)) * 180 / Math.PI;
    }

    var row = 0;
    function sampleRows() {
      if (isCancelled()) return Promise.reject(cancelledError());
      var start = performance.now();
      while (row < sh && performance.now() - start < SLICE_MS) {
        for (var xx = 0; xx < sw; xx++) {
          var k = Math.round(255 * scale(grid.sample(lats[row], lngs[xx]), max)) * 3;
          var i = (row * sw + xx) * 4;
          px[i] = LUT[k]; px[i + 1] = LUT[k + 1]; px[i + 2] = LUT[k + 2]; px[i + 3] = 255;
        }
        row++;
      }
      return row < sh ? yieldToMap().then(sampleRows) : Promise.resolve();
    }

    return sampleRows().then(yieldToMap).then(function () {
      if (isCancelled()) throw cancelledError();
      sctx.putImageData(img, 0, 0);

      // 2. Scale up smoothly, clipped to the coverage area.
      var canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      var ctx = canvas.getContext("2d");
      ctx.save();
      if (coverage) {
        // A rectangle just larger than the image, so cut edges fall outside it.
        var padX = lngSpan * 0.01, padY = (area.north - area.south) * 0.01;
        var rect = { west: area.west - padX, east: area.east + padX, south: area.south - padY, north: area.north + padY };
        ctx.beginPath();
        coverage.areas.forEach(function (g) {
          boxedRings(g).forEach(function (r) {
            if (r.e < rect.west || r.w > rect.east || r.n < rect.south || r.s > rect.north) return;
            var inside = r.w >= rect.west && r.e <= rect.east && r.s >= rect.south && r.n <= rect.north;
            var ring = inside ? r.ring : clipRingToRect(r.ring, rect);
            ring.forEach(function (pt, i) {
              var p = toPx(pt[0], pt[1]);
              if (i) ctx.lineTo(p[0], p[1]); else ctx.moveTo(p[0], p[1]);
            });
            if (ring.length) ctx.closePath();
          });
        });
        ctx.clip();
      }
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(small, 0, 0, sw * samplePx, sh * samplePx);
      ctx.restore();

      return encodePng(canvas).then(function (blob) {
        if (isCancelled()) throw cancelledError();
        return {
          url: URL.createObjectURL(blob),
          coordinates: [
            [area.west, area.north], [area.east, area.north],
            [area.east, area.south], [area.west, area.south]
          ]
        };
      });
    });
  }

  window.MOPDensity = {
    computeGrid: computeGrid,
    renderImage: renderImage,
    // CSS gradient matching the color scale, for the legend.
    legendGradient: function () {
      return "linear-gradient(to right," + STOPS.map(function (s) {
        return "rgb(" + s[1].join(",") + ") " + Math.round(s[0] * 100) + "%";
      }).join(",") + ")";
    }
  };
})();
