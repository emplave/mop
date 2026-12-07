// US, state and Canada shapes from us-atlas and world-atlas (loaded once from the CDN).
// Used to clip the camper density surface, draw borders and zoom to a state.
(function () {
  "use strict";

  var ATLAS_URL = "https://cdn.jsdelivr.net/npm/us-atlas@3.0.1/states-10m.json";
  var WORLD_URL = "https://cdn.jsdelivr.net/npm/world-atlas@2.0.2/countries-50m.json";
  var CANADA_ID = "124";
  var loading = null;
  var loadingCoverage = null;

  function fetchJson(url) {
    return fetch(url).then(function (res) {
      if (!res.ok) throw new Error(url + " HTTP " + res.status);
      return res.json();
    });
  }

  // Alaska's western islands sit past 180°; shift them next to Alaska.
  function fixLng(lng) {
    return lng > 0 ? lng - 360 : lng;
  }

  function fixCoords(c) {
    if (typeof c[0] === "number") return [fixLng(c[0]), c[1]];
    return c.map(fixCoords);
  }

  function fixGeometry(g) {
    return { type: g.type, coordinates: fixCoords(g.coordinates) };
  }

  window.MOPUSMap = {
    // Promise of { nation: geometry, borders: MultiLineString, states: [{ name, geometry }] }
    load: function () {
      loading = loading || fetchJson(ATLAS_URL).then(function (us) {
        return {
          nation: fixGeometry(topojson.feature(us, us.objects.nation).features[0].geometry),
          borders: fixGeometry(topojson.mesh(us, us.objects.states, function (a, b) { return a !== b; })),
          states: topojson.feature(us, us.objects.states).features.map(function (f) {
            return { name: f.properties.name, geometry: fixGeometry(f.geometry) };
          })
        };
      });
      return loading;
    },

    // The area the camper density covers: the US (with Puerto Rico, which
    // us-atlas includes) plus Canada from world-atlas. Promise of
    // { areas: [geometry], stateBorders: MultiLineString }
    loadCoverage: function () {
      loadingCoverage = loadingCoverage || Promise.all([this.load(), fetchJson(WORLD_URL)]).then(function (res) {
        var world = res[1];
        var canada = topojson.feature(world, world.objects.countries).features.filter(function (f) {
          return String(f.id) === CANADA_ID;
        })[0];
        if (!canada) throw new Error("Canada not found in world-atlas");
        return { areas: [res[0].nation, fixGeometry(canada.geometry)], stateBorders: res[0].borders };
      });
      return loadingCoverage;
    },

    // [[west, south], [east, north]] of a GeoJSON geometry, for map.fitBounds.
    bounds: function (geometry) {
      var w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
      (function walk(c) {
        if (typeof c[0] === "number") {
          w = Math.min(w, c[0]); e = Math.max(e, c[0]);
          s = Math.min(s, c[1]); n = Math.max(n, c[1]);
        } else {
          c.forEach(walk);
        }
      })(geometry.coordinates);
      return [[w, s], [e, n]];
    }
  };
})();
