/* The map: basemap, area outline, school pins and Rowan Gate's sites. */
(function () {
  "use strict";

  const RG = window.RG;
  const { h } = RG;
  const STYLE_URL = "https://tiles.openfreemap.org/styles/positron";
  const PLAIN_STYLE = {
    version: 8,
    sources: {},
    layers: [{ id: "background", type: "background", paint: { "background-color": "#f6efe9" } }],
  };

  let map;
  let popup;
  let onSelect = () => {};
  const pins = new Map();

  const ring = window.AREA_BOUNDARY.features[0].geometry;
  const outlines = ring.type === "Polygon" ? [ring.coordinates[0]] : ring.coordinates.map((p) => p[0]);

  function areaBounds() {
    const bounds = new maplibregl.LngLatBounds();
    outlines.forEach((line) => line.forEach((c) => bounds.extend(c)));
    return bounds;
  }

  async function basemap() {
    try {
      const response = await fetch(STYLE_URL, { signal: AbortSignal.timeout(8000) });
      if (!response.ok) throw new Error(response.status);
      return await response.json();
    } catch (err) {
      const notice = document.getElementById("map-notice");
      notice.textContent = "The street map couldn't load (are you offline?). Pins, search and details still work.";
      notice.hidden = false;
      return PLAIN_STYLE;
    }
  }

  /** Warm the grey basemap towards the school's palette. */
  function tint() {
    map.getStyle().layers.forEach((layer) => {
      const id = layer.id;
      try {
        if (layer.type === "background") map.setPaintProperty(id, "background-color", "#f9f4ef");
        else if (layer.type === "fill" && /water/i.test(id)) map.setPaintProperty(id, "fill-color", "#c3dbe0");
        else if (layer.type === "fill" && /park|wood|grass|forest|landcover/i.test(id)) {
          map.setPaintProperty(id, "fill-color", "#dbe6d0");
          map.setPaintProperty(id, "fill-opacity", 0.75);
        }
      } catch (err) { /* a layer without that property: leave it alone */ }
    });
  }

  function addArea() {
    const world = [[-180, -85], [180, -85], [180, 85], [-180, 85], [-180, -85]];
    map.addSource("mask", {
      type: "geojson",
      data: { type: "Feature", geometry: { type: "Polygon", coordinates: [world, ...outlines] } },
    });
    map.addLayer({ id: "mask", type: "fill", source: "mask", paint: { "fill-color": "#ece2da", "fill-opacity": 0.6 } });
    map.addSource("area", { type: "geojson", data: window.AREA_BOUNDARY });
    map.addLayer({
      id: "area-line", type: "line", source: "area",
      paint: { "line-color": "#1e4636", "line-width": 1.8, "line-opacity": 0.75 },
    });
  }

  function tooltip(lngLat, title, lines) {
    popup.setLngLat(lngLat)
      .setDOMContent(h("div", { class: "tip" }, h("strong", null, title), lines.map((l) => h("span", null, l))))
      .addTo(map);
  }

  function hoverable(element, lngLat, content) {
    const show = () => tooltip(lngLat, ...content());
    const hide = () => popup.remove();
    element.addEventListener("mouseenter", show);
    element.addEventListener("mouseleave", hide);
    element.addEventListener("focus", show);
    element.addEventListener("blur", hide);
  }

  function addPins() {
    // Infant and junior schools often share a site; fan those out so both can be clicked.
    const placed = [];
    // Pins drop in as a quick sweep from north to south.
    const lats = RG.data.schools.map((s) => s.lat);
    const north = Math.max(...lats);
    const span = north - Math.min(...lats);
    RG.data.schools.forEach((school) => {
      const twins = placed.filter((p) => RG.miles(p, school) < 0.06).length;
      placed.push(school);
      const offset = twins ? [twins % 2 ? 17 * Math.ceil(twins / 2) : -17 * (twins / 2), 0] : [0, 0];

      const element = h("button", {
        type: "button", class: "pin", "aria-label": school.name,
        onclick: (event) => { event.stopPropagation(); popup.remove(); onSelect(school.urn); },
      }, h("span"));
      element.style.setProperty("--delay", `${Math.round(((north - school.lat) / span) * 450)}ms`);
      const lngLat = [school.lon, school.lat];
      hoverable(element, lngLat, () => {
        const teacher = RG.details(school.urn).teacher;
        return [school.name, [`${school.pupils} pupils · ${school.place}`, teacher ? `Outreach: ${teacher}` : "No outreach teacher yet"]];
      });
      new maplibregl.Marker({ element, offset }).setLngLat(lngLat).addTo(map);
      pins.set(school.urn, element);
    });

    RG.data.sites.forEach((site) => {
      const element = h("button", { type: "button", class: "site-pin", "aria-label": `Rowan Gate, ${site.name}` },
        h("img", { src: "brand/app-site.svg", alt: "" }));
      element.style.setProperty("--delay", "520ms");
      const lngLat = [site.lon, site.lat];
      hoverable(element, lngLat, () => [`Rowan Gate · ${site.name}`, [site.postcode, site.phone]]);
      new maplibregl.Marker({ element }).setLngLat(lngLat).addTo(map);
    });
  }

  /** Drop the pins in. */
  function sweep() {
    if (!map) return;
    const box = map.getContainer();
    box.classList.remove("pins-in");
    void box.offsetWidth; // restart the animation
    box.classList.add("pins-in");
    setTimeout(() => box.classList.remove("pins-in"), 1500);
  }

  /** Recolour pins and hide the ones the filters exclude. */
  function update(visible, selected) {
    pins.forEach((element, urn) => {
      const teacher = RG.details(urn).teacher;
      element.classList.toggle("allocated", Boolean(teacher));
      element.classList.toggle("selected", urn === selected);
      element.classList.toggle("filtered", !visible.has(urn) && urn !== selected);
      element.tabIndex = visible.has(urn) ? 0 : -1;
      if (teacher) element.style.setProperty("--teacher", RG.teacherColour(teacher));
      else element.style.removeProperty("--teacher");
      element.firstChild.textContent = teacher ? RG.initials(teacher) : "";
    });
  }

  function focus(urn) {
    if (!map) return;
    const school = RG.byUrn.get(urn);
    const panel = window.innerWidth > 820 ? 420 : 0;
    map.easeTo({
      center: [school.lon, school.lat],
      zoom: Math.max(map.getZoom(), 12.6),
      padding: { top: 0, bottom: 0, left: 0, right: panel },
      duration: 700,
    });
  }

  function reset() {
    if (!map) return;
    map.setPadding({ top: 0, bottom: 0, left: 0, right: 0 });
    map.fitBounds(areaBounds(), { padding: 40, duration: 700 });
  }

  async function init(select) {
    onSelect = select;
    try {
      map = new maplibregl.Map({
        container: "map",
        style: await basemap(),
        bounds: areaBounds(),
        fitBoundsOptions: { padding: 40 },
        minZoom: 8,
        maxZoom: 17,
        dragRotate: false,
        attributionControl: false,
      });
    } catch (err) {
      console.error(err);
      const notice = document.getElementById("map-notice");
      notice.textContent = "This browser can't draw the map. Use the Table view; everything else works.";
      notice.hidden = false;
      return;
    }
    map.touchZoomRotate.disableRotation();
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-right");
    map.addControl(new maplibregl.AttributionControl({ compact: true, customAttribution: "Schools: DfE · Boundary: ONS" }), "bottom-right");
    // The library shows the credits opened out; start them folded behind the (i).
    const credits = map.getContainer().querySelector(".maplibregl-ctrl-attrib");
    credits.classList.remove("maplibregl-compact-show");
    credits.removeAttribute("open");
    popup = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 18, maxWidth: "260px" });

    const zoomClass = () => map.getContainer().classList.toggle("zoomed", map.getZoom() >= 11);
    map.on("zoom", zoomClass);
    zoomClass();
    addPins();
    sweep();
    map.on("load", () => {
      tint();
      addArea();
    });
  }

  RG.map = { init, update, focus, reset, sweep, resize: () => map && map.resize() };
})();
