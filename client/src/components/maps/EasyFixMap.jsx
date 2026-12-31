// The one shared EasyFIX map:
// - Leaflet with OpenStreetMap (Normal Map) and Sentinel-2 satellite imagery (Satellite View)
// - Street View with real street-level photos from open sources (StreetView.jsx), laid over the map so its state is kept
// - Optional Google Map Tiles only when VITE_MAP_PROVIDER=google and VITE_GOOGLE_MAPS_API_KEY are configured
// - Marker clustering, address search and reverse lookup through the EasyFIX server
// - Road routes and navigation from the EasyFIX routing service (useRoute.js, RoutePanel.jsx), never fabricated
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { MarkerClusterGroup } from "leaflet.markercluster";
import "leaflet.markercluster/dist/MarkerCluster.Default.css";
import { useTranslation } from "react-i18next";
import { Crosshair, LocateFixed, Map as MapIcon, Maximize2, Minimize2, Minus, PersonStanding, Plus, Satellite, Search, X } from "lucide-react";
import { api } from "../../services/api";
import { getTileSession, invalidateTileSession, tileUrl, viewportCopyright } from "./googleTiles";
import {
  DEFAULT_CENTER,
  MARKER,
  OSM_ATTRIBUTION,
  OSM_TILE_URL,
  PALETTE,
  SATELLITE_ATTRIBUTION,
  SATELLITE_MAX_ZOOM,
  SATELLITE_TILE_URL,
  USE_GOOGLE,
  escapeHtml,
  toLatLng,
  validCoord,
} from "./mapConfig";
import RoutePanel, { routeText } from "./RoutePanel";
import StreetView from "./StreetView";
import { useMarker } from "../site/useMarker";
import { useRoute } from "./useRoute";
import "./opsmap.css";

const VIEWS = [
  ["normal", "Normal Map", MapIcon],
  ["satellite", "Satellite View", Satellite],
  ["street", "Street View", PersonStanding],
];
const TILE_RETRIES = [1000, 4000];
const CLUSTER_FROM = 4; // fewer locations are always shown one by one
// Journeys being navigated in this tab, so that leaving the map's tab and coming back does not stop them.
const navigating = new Set();

// Guard Leaflet's pane position helper when a map unmounts during a zoom/pan animation.
if (!L.Map.prototype._efSafePane) {
  const pos = L.Map.prototype._getMapPanePos;
  L.Map.prototype._getMapPanePos = function () {
    return this._mapPane ? pos.call(this) : new L.Point(0, 0);
  };
  L.Map.prototype._efSafePane = true;
}

function markerSvg(color, shape = "dot", selected = false) {
  const ring = selected
    ? `<circle cx="14" cy="14" r="13" fill="none" stroke="${PALETTE.ink}" stroke-width="2"/>`
    : "";
  if (shape === "pin") {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="28" height="36" viewBox="0 0 28 36" aria-hidden="true"><path d="M14 35s12-11.3 12-21A12 12 0 0 0 2 14c0 9.7 12 21 12 21z" fill="${color}" stroke="#ffffff" stroke-width="2"/><circle cx="14" cy="14" r="4.5" fill="#ffffff"/>${
      selected
        ? `<path d="M14 35s12-11.3 12-21A12 12 0 0 0 2 14c0 9.7 12 21 12 21z" fill="none" stroke="${PALETTE.ink}" stroke-width="1.5"/>`
        : ""
    }</svg>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 28 28" aria-hidden="true"><circle cx="14" cy="14" r="10" fill="${color}" stroke="#ffffff" stroke-width="2.5"/>${ring}</svg>`;
}

function leafletIcon(color, shape = "dot", selected = false) {
  return L.divIcon({
    className: "",
    html: markerSvg(color, shape, selected),
    iconSize: shape === "pin" ? [28, 36] : [28, 28],
    iconAnchor: shape === "pin" ? [14, 35] : [14, 14],
    popupAnchor: shape === "pin" ? [0, -32] : [0, -14],
    tooltipAnchor: shape === "pin" ? [0, -30] : [0, -12],
  });
}

// The traveller's own position. The arrow points the way they are moving, when the device knows it.
function meIcon(heading) {
  const arrow = Number.isFinite(heading) ? `<path transform="rotate(${Math.round(heading)} 14 14)" d="M14 6.5l5 12-5-3-5 3z" fill="#ffffff"/>` : "";
  return L.divIcon({
    className: "",
    html: `<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 28 28" aria-hidden="true"><circle cx="14" cy="14" r="12" fill="${MARKER.travelling}" stroke="#ffffff" stroke-width="2.5"/>${arrow}</svg>`,
    iconSize: [28, 28],
    iconAnchor: [14, 14],
    popupAnchor: [0, -14],
  });
}

function popupHtml(p) {
  const title = escapeHtml(p.title || p.label || "Location");
  const sub = p.subtitle || p.details ? `<div class="ef-popup-sub">${escapeHtml(p.subtitle || p.details)}</div>` : "";
  const coords = validCoord(p.location)
    ? `<div class="ef-popup-coords">${Number(p.location[1]).toFixed(5)}, ${Number(p.location[0]).toFixed(5)}</div>`
    : "";
  return `<div class="ef-popup"><div class="ef-popup-title">${title}</div>${sub}${coords}</div>`;
}

export default function EasyFixMap({
  center,
  points = [],
  pick,
  route,
  routeOrigin,
  routeOwn,
  routeStamp,
  routeStatus,
  routeAccuracy,
  navigate,
  centerLabel = "Service",
  height = 500,
  legend = [],
  outlines,
  selectedId,
  onSelect,
  renderSelected,
  emptyText = "",
  label = "Interactive map",
  cluster = true,
  simple = false,
  showSearch,
  searchPlaceholder = "Search address or landmark",
}) {
  const wrapRef = useRef(null);
  const canvasRef = useRef(null);
  const leafletRef = useRef(null);
  const centerLayerRef = useRef(null);
  const clusterLayerRef = useRef(null);
  const routeLayerRef = useRef(null);
  const meLayerRef = useRef(null);
  const fewLayerRef = useRef(null);
  const cameraRef = useRef(null);
  const fittedKeyRef = useRef("");
  const pickRef = useRef(pick);
  pickRef.current = pick;
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;

  const { t, i18n } = useTranslation();
  const lang = i18n.language === "te" ? "te" : "en";

  const [view, setView] = useState("normal");
  const [labels, setLabels] = useState(true);
  const [leafletMap, setLeafletMap] = useState(null);
  const [failure, setFailure] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [full, setFull] = useState(false);
  const [credit, setCredit] = useState("");
  const [shown, setShown] = useState(0);
  const viewsRef = useRef(null);
  const marker = useMarker(viewsRef, [view, lang, full]);
  const oldLayer = useRef(null);
  const [note, setNote] = useState("");
  const [spot, setMe] = useState(null);
  const [loading, setLoading] = useState(true);
  const [nav, setNav] = useState(() => navigating.has(route));
  const [following, setFollowing] = useState(true);
  const routeState = useRoute({ route, own: routeOwn, origin: routeOrigin, stamp: routeStamp, live: nav });
  const me = routeState.at || spot || null;

  const pts = useMemo(
    () =>
      (points || [])
        .filter((p) => validCoord(p.location))
        .map((p, idx) => ({
          ...p,
          id: p.id || `pt-${idx}`,
          title: p.title || p.label || "Location",
        })),
    [points],
  );
  const centerValid = validCoord(center);
  const canSearch = showSearch ?? Boolean(pick);
  const ptsSig = JSON.stringify(pts.map((p) => [p.id, p.location, p.color, p.shape, p.title, p.subtitle]));
  const centerSig = centerValid ? `${Number(center[0])},${Number(center[1])}` : "";

  // Reverse geocoding when the user picks or drags a pin.
  const selectPoint = useCallback(async (lat, lng, presetAddress) => {
    if (!pickRef.current) return;
    const flat = Number(Number(lat).toFixed(6));
    const flng = Number(Number(lng).toFixed(6));
    let addr = presetAddress;
    if (!addr) {
      setNote("Looking up address…");
      try {
        const res = await api.get("/maps/reverse", { params: { lat: flat, lng: flng } });
        addr = res?.address || "";
        setNote(addr ? "Address selected from OpenStreetMap." : "Address unavailable. Enter it manually.");
      } catch {
        setNote("Address unavailable. Enter it manually.");
      }
    } else {
      setNote("");
    }
    pickRef.current?.(flng, flat, addr || undefined);
  }, []);

  // The Leaflet map is created once and lives as long as the component. Views only change what it shows.
  useEffect(() => {
    const container = canvasRef.current;
    if (!container) return;
    const cam = cameraRef.current;
    const initCenter = cam
      ? [cam.lat, cam.lng]
      : centerValid
      ? toLatLng(center)
      : pts.length
        ? toLatLng(pts[0].location)
        : toLatLng(DEFAULT_CENTER);
    const m = L.map(container, {
      center: initCenter,
      zoom: cam ? Math.round(cam.zoom) : centerValid ? 15 : 12,
      minZoom: 3,
      maxZoom: 19,
      zoomControl: false,
      attributionControl: false,
      worldCopyJump: true,
    });
    centerLayerRef.current = L.layerGroup().addTo(m);
    routeLayerRef.current = L.layerGroup().addTo(m);
    fewLayerRef.current = L.layerGroup().addTo(m);
    meLayerRef.current = L.layerGroup().addTo(m);
    clusterLayerRef.current = cluster
      ? new MarkerClusterGroup({
          maxClusterRadius: 44,
          showCoverageOnHover: false,
          spiderfyOnMaxZoom: true,
          zoomToBoundsOnClick: true,
          iconCreateFunction: (c) =>
            L.divIcon({
              className: "",
              html: `<div class="ef-cluster" aria-hidden="true">${c.getChildCount()}</div>`,
              iconSize: [36, 36],
              iconAnchor: [18, 18],
            }),
        }).addTo(m)
      : L.layerGroup().addTo(m);

    // Covers opened windows and tabs, a collapsed sidebar, fullscreen and every other change of size.
    let empty = !container.clientWidth;
    const resize = new ResizeObserver(() => {
      if (!container.clientWidth) return void (empty = true);
      m.invalidateSize({ debounceMoveend: true });
      if (empty) setShown((n) => n + 1);
      empty = false;
    });
    resize.observe(container);
    m.on("dragstart", () => setFollowing(false));
    m.on("moveend", () => {
      const c = m.getCenter();
      cameraRef.current = { lng: c.lng, lat: c.lat, zoom: m.getZoom() };
    });
    leafletRef.current = m;
    setLeafletMap(m);
    return () => {
      resize.disconnect();
      m.stop();
      m.remove();
      leafletRef.current = null;
      centerLayerRef.current = null;
      clusterLayerRef.current = null;
      routeLayerRef.current = null;
      meLayerRef.current = null;
      fewLayerRef.current = null;
      setLeafletMap(null);
    };
  }, [cluster]);

  // Map imagery. Street View keeps the normal map underneath.
  const isSat = !simple && view === "satellite";
  useEffect(() => {
    if (!leafletMap) return;
    setFailure("");

    if (USE_GOOGLE) {
      const gView = isSat ? (labels ? "hybrid" : "satellite") : "roadmap";
      let tiles = null, timer = null, attrTimer = null, session = null, cancelled = false, errors = 0, renewed = false;
      const setAttr = (t) => setCredit(t ? escapeHtml(t) : "");
      const refreshAttr = () => {
        clearTimeout(attrTimer);
        attrTimer = setTimeout(
          () => session && viewportCopyright(session, leafletMap.getZoom(), leafletMap.getBounds()).then((t) => !cancelled && setAttr(t)).catch(() => {}),
          250,
        );
      };
      const apply = async (force) => {
        try {
          const s = await getTileSession(lang, { force, view: gView });
          if (cancelled) return;
          session = s.session;
          if (tiles) tiles.setUrl(tileUrl(session));
          else {
            tiles = L.tileLayer(tileUrl(session), { tileSize: 256, maxZoom: 20, maxNativeZoom: 20 });
            tiles.on("tileload", () => (errors = 0));
            tiles.on("tileerror", () => {
              errors += 1;
              if (errors < 4) return;
              if (!renewed) {
                renewed = true;
                errors = 0;
                invalidateTileSession(lang, gView);
                apply(true);
                return;
              }
              setFailure("Google map tiles could not be loaded.");
            });
            tiles.addTo(leafletMap);
            tiles.bringToBack();
          }
          clearTimeout(timer);
          timer = setTimeout(() => apply(true), Math.min(Math.max(60000, s.expiresAt - Date.now() - 1800000), 2 ** 31 - 1));
          refreshAttr();
        } catch (e) {
          if (!cancelled) setFailure(e.message || "Google Maps unavailable.");
        }
      };
      apply(false);
      leafletMap.on("moveend", refreshAttr);
      return () => {
        cancelled = true;
        clearTimeout(timer);
        clearTimeout(attrTimer);
        leafletMap.off("moveend", refreshAttr);
        setAttr("");
        if (tiles) leafletMap.removeLayer(tiles);
      };
    }

    // Free tile provider: OpenStreetMap (Normal) or EOX Sentinel-2 Cloudless (Satellite)
    if (isSat && (!SATELLITE_TILE_URL || SATELLITE_TILE_URL === "none")) {
      setFailure("Satellite imagery is unavailable without a configured tile provider. Switch to Normal Map.");
      return;
    }
    const url = isSat ? SATELLITE_TILE_URL : OSM_TILE_URL;
    setCredit(isSat ? SATELLITE_ATTRIBUTION : OSM_ATTRIBUTION);
    let failed = 0;
    let stopped = false;
    const timers = new Set();
    const layer = L.tileLayer(url, {
      tileSize: 256,
      maxZoom: 19,
      maxNativeZoom: isSat ? SATELLITE_MAX_ZOOM : 19,
      crossOrigin: true,
    });
    layer.on("loading", () => {
      failed = 0;
      setLoading(true);
    });
    layer.on("load", () => setLoading(false));
    layer.on("tileload", () => {
      setLoading(false);
      if (!failed) setFailure("");
    });
    // One lost image is asked for again quietly. The person is told only when images stay missing.
    layer.on("tileerror", ({ tile }) => {
      const src = tile.src;
      const again = (n) => {
        if (stopped || !tile.isConnected) return;
        if (n >= TILE_RETRIES.length) {
          failed += 1;
          if (failed >= 2) {
            setLoading(false);
            setFailure(isSat ? "Satellite imagery could not be loaded. Retry, or switch to Normal Map." : "The map could not be loaded completely. Check your network connection, then retry.");
          }
          return;
        }
        const timer = setTimeout(() => {
          timers.delete(timer);
          const probe = new Image();
          probe.crossOrigin = "";
          probe.onload = () => {
            tile.src = src;
            tile.style.opacity = 1;
            tile.classList.add("leaflet-tile-loaded");
          };
          probe.onerror = () => again(n + 1);
          probe.src = src;
        }, TILE_RETRIES[n]);
        timers.add(timer);
      };
      again(0);
    });
    // Satellite imagery is not enlarged beyond what can still be recognised. The earlier zoom comes back afterwards.
    const zoom = leafletMap.getZoom();
    if (isSat) leafletMap.setMaxZoom(SATELLITE_MAX_ZOOM + 1);
    layer.addTo(leafletMap);
    // The earlier imagery stays underneath until the new one has arrived, so the map is never blank in between.
    const before = oldLayer.current;
    oldLayer.current = null;
    const clear = () => before?._map && before.remove();
    layer.once("load", () => setTimeout(clear, 250));
    const clearLater = setTimeout(clear, 4000);
    return () => {
      if (isSat) {
        leafletMap.setMaxZoom(19);
        if (zoom > leafletMap.getZoom() && leafletMap.getZoom() === SATELLITE_MAX_ZOOM + 1) leafletMap.setZoom(zoom);
      }
      stopped = true;
      timers.forEach(clearTimeout);
      clearTimeout(clearLater);
      clear();
      layer.off();
      oldLayer.current = layer;
    };
  }, [leafletMap, isSat, labels, lang, attempt]);

  // Click to pick a place
  useEffect(() => {
    if (!pick || !leafletMap) return;
    const onClick = (e) => selectPoint(e.latlng.lat, e.latlng.lng);
    leafletMap.on("click", onClick);
    return () => leafletMap.off("click", onClick);
  }, [leafletMap, !!pick, selectPoint]);

  // Fit bounds helper
  const fitAll = useCallback(() => {
    const allLatLngs = [];
    if (centerValid) allLatLngs.push(toLatLng(center));
    for (const p of pts) allLatLngs.push(toLatLng(p.location));
    if (me) allLatLngs.push(toLatLng(me));
    // A drawn area counts with everything it covers.
    for (const o of outlines || []) {
      const b = L.geoJSON(o.shape).getBounds();
      allLatLngs.push(b.getSouthWest(), b.getNorthEast());
    }

    if (leafletMap) {
      if (allLatLngs.length === 1) {
        leafletMap.setView(allLatLngs[0], Math.max(leafletMap.getZoom(), 15));
      } else if (allLatLngs.length > 1) {
        leafletMap.fitBounds(L.latLngBounds(allLatLngs), { padding: [48, 48], maxZoom: 16 });
      }
    }
  }, [leafletMap, centerValid, centerSig, ptsSig, me, outlines]);

  // Auto-fit when center or point IDs change
  const fitKey = `${centerSig}|${pts.map((p) => p.id).sort().join(",")}`;
  useEffect(() => {
    if (!leafletMap) return;
    if (fittedKeyRef.current === fitKey && cameraRef.current) return;
    fittedKeyRef.current = fitKey;
    if (centerValid || pts.length) fitAll();
  }, [leafletMap, fitKey]);

  // Published boundaries, such as those of a PIN code.
  useEffect(() => {
    if (!leafletMap || !outlines?.length) return;
    const layer = L.geoJSON(outlines.map((o) => ({ type: "Feature", properties: { name: o.name }, geometry: o.shape })), {
      interactive: false,
      style: { color: PALETTE.purple, weight: 2, opacity: 0.9, fillColor: PALETTE.lavender, fillOpacity: 0.12 },
    }).addTo(leafletMap);
    leafletMap.fitBounds(layer.getBounds(), { padding: [20, 20], animate: false });
    return () => layer.remove();
  }, [leafletMap, outlines]);

  // Markers: the main place and the listed locations. The traveller's own marker below replaces their listed one.
  const hideSelf = Boolean(routeOwn && routeState.at);
  useEffect(() => {
    if (!leafletMap) return;
    const cGroup = centerLayerRef.current;
    const shown = pts.filter((p) => !(hideSelf && p.self));
    const pGroup = shown.length < CLUSTER_FROM ? fewLayerRef.current : clusterLayerRef.current;
    if (!cGroup || !pGroup) return;

    cGroup.clearLayers();
    fewLayerRef.current.clearLayers();
    clusterLayerRef.current.clearLayers();

    if (centerValid && centerLabel !== null) {
      const m = L.marker(toLatLng(center), {
        icon: leafletIcon(PALETTE.purple, "pin", false),
        draggable: Boolean(pick),
        keyboard: Boolean(pick),
        title: centerLabel && t(centerLabel),
        alt: t(centerLabel),
      }).bindTooltip(escapeHtml(t(centerLabel)));
      if (!renderSelected) {
        m.bindPopup(popupHtml({ title: t(centerLabel), location: center }));
      }
      if (pick) {
        m.on("dragend", () => {
          const pos = m.getLatLng();
          selectPoint(pos.lat, pos.lng);
        });
      }
      m.addTo(cGroup);
    }

    const batch = [];
    for (const p of shown) {
      const m = L.marker(toLatLng(p.location), {
        icon: leafletIcon(p.color || PALETTE.ink, p.shape || "dot", p.id === selectedId),
        title: p.title,
        alt: p.title,
        keyboard: true,
        riseOnHover: true,
      });
      if (p.title) m.bindTooltip(escapeHtml(p.title));
      if (!renderSelected) m.bindPopup(popupHtml(p));
      m.on("click", () => onSelectRef.current?.(p));
      batch.push(m);
    }
    if (batch.length) {
      if (typeof pGroup.addLayers === "function") pGroup.addLayers(batch);
      else batch.forEach((m) => m.addTo(pGroup));
    }
  }, [leafletMap, centerSig, t, centerLabel, ptsSig, selectedId, hideSelf, !!pick, !!renderSelected, selectPoint]);

  // The person's own position is moved, not drawn again, so nothing else on the map is touched.
  const meRef = useRef(null);
  const meSig = me ? me.join() : "";
  useEffect(() => {
    const group = meLayerRef.current;
    if (!leafletMap || !group) return;
    if (!me) {
      group.clearLayers();
      meRef.current = null;
      return;
    }
    if (!meRef.current || !group.hasLayer(meRef.current)) {
      const name = t("Your current location");
      meRef.current = L.marker(toLatLng(me), { icon: meIcon(routeState.heading), title: name, alt: name, zIndexOffset: 500 }).bindPopup(popupHtml({ title: name })).addTo(group);
    } else meRef.current.setLatLng(toLatLng(me)).setIcon(meIcon(routeState.heading));
  }, [leafletMap, meSig, routeState.heading]);

  // The road route: the whole route in lavender, what is left of it in purple on top. Lines are updated in place.
  const routeData = routeState.data;
  const routePath = routeData?.path;
  const linesRef = useRef(null);
  useEffect(() => {
    if (!leafletMap || !routeLayerRef.current) return;
    if (!routePath?.length) {
      routeLayerRef.current.clearLayers();
      linesRef.current = null;
      return;
    }
    const whole = routeData.full || routePath;
    if (linesRef.current?.map !== leafletMap) {
      linesRef.current = {
        map: leafletMap,
        whole: L.polyline(whole, { color: PALETTE.lavender, weight: 6, opacity: 0.9, interactive: false }).addTo(routeLayerRef.current),
        left: L.polyline(routePath, { color: PALETTE.purple, weight: 5, opacity: 0.95 }).addTo(routeLayerRef.current),
      };
      return;
    }
    linesRef.current.whole.setLatLngs(whole);
    linesRef.current.left.setLatLngs(routePath);
  }, [leafletMap, routePath, routeData?.full]);

  const fitRoute = useCallback(() => {
    if (!routePath?.length) return fitAll();
    // Leave room for the details card on wide maps, the view buttons, the controls and the summary.
    const left = selectedId && renderSelected && canvasRef.current?.clientWidth > 620 ? 360 : 44;
    leafletMap?.fitBounds(L.latLngBounds(routeData.full || routePath), { paddingTopLeft: [left, 40], paddingBottomRight: [64, 102], maxZoom: 17 });
  }, [routePath, routeData?.full, fitAll, leafletMap, selectedId, !renderSelected]);
  // A map that was created out of sight is brought into place when it appears.
  useEffect(() => {
    if (!shown || nav) return;
    if (route) fitRoute();
    else if (centerValid || pts.length || outlines?.length) fitAll();
  }, [shown]);
  // The whole route is brought into view once; later position updates leave the person's own zoom alone.
  const fittedRouteRef = useRef("");
  useEffect(() => {
    if (!route) fittedRouteRef.current = "";
    if (!routePath?.length || fittedRouteRef.current === route || !leafletMap) return;
    fittedRouteRef.current = route;
    if (!nav) fitRoute();
  }, [route, routePath, fitRoute, leafletMap, nav]);

  // Navigation. Starting it changes nothing in the booking. The map follows the person until they move it themselves.
  const startNav = useCallback(() => {
    if (!route) return;
    navigating.add(route);
    setFollowing(true);
    setView((v) => (v === "street" ? "normal" : v));
    setNav(true);
  }, [route]);
  const stopNav = () => {
    navigating.delete(route);
    setNav(false);
    fitRoute();
  };
  const routeRef = useRef(route);
  useEffect(() => {
    if (routeRef.current === route) return;
    // The journey ended, was cancelled or was replaced: its navigation ends with it.
    navigating.delete(routeRef.current);
    routeRef.current = route;
    setNav(navigating.has(route));
  }, [route]);
  useEffect(() => {
    if (navigate && routeOwn) startNav();
  }, [navigate, routeOwn, startNav]);
  const here = routeOwn ? routeState.from : null;
  const hereSig = here ? here.join() : "";
  const centred = useRef(false);
  useEffect(() => {
    if (!nav || !following) {
      centred.current = false;
      return;
    }
    if (!leafletMap || !here) return;
    const go = () => leafletMap.setView(toLatLng(here), Math.max(leafletMap.getZoom(), 17), { animate: false });
    if (centred.current) leafletMap.panTo(toLatLng(here));
    // A zoom still under way would end at its own target and undo this one, so it is allowed to finish first.
    else if (leafletMap._animatingZoom) leafletMap.once("zoomend", go);
    else go();
    centred.current = true;
  }, [leafletMap, nav, following, hereSig]);
  const recenter = () => {
    if (!route) return fitAll();
    if (nav) return setFollowing(true);
    const at = here || (routePath?.length ? [routePath[0][1], routePath[0][0]] : null);
    if (at) leafletMap?.setView(toLatLng(at), Math.max(leafletMap.getZoom(), 16));
    else fitAll();
  };

  // Fullscreen management
  useEffect(() => {
    const onFs = () => setFull(document.fullscreenElement === wrapRef.current);
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);

  useEffect(() => {
    leafletMap?.invalidateSize();
    if (!full || document.fullscreenElement) return;
    // Capture phase so Escape leaves the map's own fullscreen without also closing a dialog behind it.
    const onEsc = (e) => {
      if (e.key !== "Escape") return;
      e.stopImmediatePropagation();
      setFull(false);
    };
    document.addEventListener("keydown", onEsc, true);
    return () => document.removeEventListener("keydown", onEsc, true);
  }, [full, leafletMap]);

  const toggleFull = () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else if (wrapRef.current?.requestFullscreen) {
      wrapRef.current.requestFullscreen().catch(() => setFull((f) => !f));
    } else {
      setFull((f) => !f);
    }
  };

  const detectLocation = () => {
    if (!navigator.geolocation) {
      setNote("Location is not supported by this browser.");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        const pair = [Number(coords.longitude.toFixed(6)), Number(coords.latitude.toFixed(6))];
        setMe(pair);
        if (pickRef.current) selectPoint(pair[1], pair[0]);
        leafletMap?.setView([pair[1], pair[0]], Math.max(leafletMap.getZoom(), 15));
      },
      () => setNote("Location permission was denied or unavailable."),
      { enableHighAccuracy: true, timeout: 10000 },
    );
  };

  const selected = selectedId ? pts.find((p) => p.id === selectedId) : null;
  const camera = cameraRef.current;
  const streetFocus = selected?.location || (centerValid && centerLabel !== null ? center : pts.length === 1 ? pts[0].location : camera ? [camera.lng, camera.lat] : pts[0]?.location || center || DEFAULT_CENTER);

  return (
    <div className="ef-map-shell">
      {canSearch && (
        <AddressSearch
          placeholder={t(searchPlaceholder)}
          onPick={(p) => {
            selectPoint(p.lat, p.lng, p.address);
            leafletMap?.setView([p.lat, p.lng], 16);
          }}
        />
      )}
      <div
        className="ef-map-stage"
        ref={wrapRef}
        data-full={full || undefined}
        data-route={Boolean(route) || undefined}
        style={{ "--ef-map-h": typeof height === "number" ? `${height}px` : height }}
      >
      <div className="ef-map" data-view={simple ? "normal" : view} data-simple={simple || undefined}>
        <div className="ef-map-canvas" ref={canvasRef} role="region" aria-label={t(label)} />

        {!simple && (
          <div className="ef-map-views" role="radiogroup" aria-label={t("Map view")} ref={viewsRef}>
            <i style={marker} aria-hidden="true" />
            {VIEWS.map(([k, name, Icon]) => (
              <button key={k} type="button" role="radio" aria-checked={view === k} onClick={() => setView(k)}>
                <Icon size={15} aria-hidden="true" /> <span>{t(name)}</span>
              </button>
            ))}
            {USE_GOOGLE && view === "satellite" && (
              <label className="ef-map-labels">
                <input type="checkbox" checked={labels} onChange={(e) => setLabels(e.target.checked)} />{" "}{t("Labels")}
              </label>
            )}
          </div>
        )}

        {!simple && view === "street" && <StreetView focus={streetFocus} full={full} onFullscreen={toggleFull} onBack={() => setView("normal")} />}

        <div className="ef-map-controls" hidden={view === "street"}>
          <button
            type="button"
            aria-label={t("Zoom in")}
            title={t("Zoom in")}
            onClick={() => leafletMap?.zoomIn()}
          >
            <Plus size={16} />
          </button>
          <button
            type="button"
            aria-label={t("Zoom out")}
            title={t("Zoom out")}
            onClick={() => leafletMap?.zoomOut()}
          >
            <Minus size={16} />
          </button>
          <button type="button" aria-label={t("My location")} title={t("My location")} onClick={detectLocation}>
            <LocateFixed size={16} />
          </button>
          <button type="button" aria-label={t("Recenter")} title={t("Recenter")} onClick={recenter}>
            <Crosshair size={16} />
          </button>
          <button
            type="button"
            aria-label={t(full ? "Exit fullscreen" : "Fullscreen")}
            title={t(full ? "Exit fullscreen" : "Fullscreen")}
            onClick={toggleFull}
          >
            {full ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
          </button>
        </div>

        {failure && view !== "street" && (
          <div className="ef-map-notice" data-tone="warning" role="alert">
            {t(failure)}
            <button
              type="button"
              onClick={() => {
                if (USE_GOOGLE) invalidateTileSession(lang);
                setFailure("");
                setAttempt((a) => a + 1);
              }}
            >
              {t("Retry")}
            </button>
          </div>
        )}

        {emptyText && !pts.length && !centerValid && <div className="ef-map-empty">{emptyText}</div>}

        {(() => {
          const node = renderSelected?.(selected);
          return node ? (
            <div className="ef-map-card" role="group" aria-label={t("Selected location")}>
              <button
                type="button"
                className="ef-map-card-close"
                aria-label={t("Close details")}
                onClick={() => onSelect?.(null)}
              >
                <X size={14} />
              </button>
              {node}
            </div>
          ) : null;
        })()}

        {/* Legend, status and the provider's credit share the bottom edge, so none can cover another. */}
        {view !== "street" && (
          <div className="ef-map-foot">
            {(note || routeData || (loading && !failure)) && (
              <div className="ef-map-status" role="status">
                {note ? t(note) : routeData ? routeText(routeData, t) : t("Loading map…")}
              </div>
            )}
            <div className="ef-map-bar">
              {USE_GOOGLE && <img src="/google-maps-logo-outlined.png" alt="Google Maps" height="18" draggable={false} />}
              {!!legend.length && (
                <ul className="ef-map-legend" aria-label={t("Map legend")}>
                  {legend.map((x) => (
                    <li key={x.label}>
                      <span className="ef-dot" data-shape={x.shape} style={{ background: x.color }} />
                      {t(x.label)}
                    </li>
                  ))}
                </ul>
              )}
              {/* Only our own configured text or the escaped text of the tile provider. */}
              {credit && <p className="ef-map-credit" dangerouslySetInnerHTML={{ __html: credit }} />}
            </div>
          </div>
        )}
      </div>
      {route && (
        <RoutePanel
          state={routeState}
          status={routeStatus}
          own={routeOwn}
          accuracy={routeState.accuracy ?? routeAccuracy}
          nav={nav}
          following={following}
          onStart={startNav}
          onStop={stopNav}
          onWhole={() => {
            setFollowing(false);
            fitRoute();
          }}
          onRecenter={recenter}
          onChoose={(n) => {
            fittedRouteRef.current = "";
            routeState.choose(n);
          }}
        />
      )}
      </div>
      {pick && centerValid && centerLabel !== null && (
        <div className="ef-map-meta">
          <span className="ef-map-meta-info">
            {t("Pinned:")}{" "}{Number(center[1]).toFixed(5)}, {Number(center[0]).toFixed(5)}
          </span>
        </div>
      )}
    </div>
  );
}

// Explicit address search using Nominatim (/api/maps/geocode).
// Public Nominatim is NEVER queried on keystroke/autocomplete; only on explicit Search click or Enter.
function AddressSearch({ placeholder, onPick }) {
  const { t } = useTranslation();
  const [text, setText] = useState("");
  const [items, setItems] = useState([]);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const token = useRef(crypto.randomUUID());

  // Optional Google Places autocomplete only when VITE_MAP_PROVIDER=google and key is present.
  useEffect(() => {
    if (!USE_GOOGLE) return;
    if (text.trim().length < 3) return setItems([]);
    let active = true;
    const timer = setTimeout(() => {
      api
        .get("/maps/autocomplete", { params: { q: text.trim(), session: token.current } })
        .then((data) => {
          if (!active) return;
          const rows = Array.isArray(data) ? data : [];
          setItems(rows.map((r) => ({ ...r, kind: "google" })));
          setNote(rows.length ? "" : "No matching places. Click the map to pick a location.");
        })
        .catch(() => active && setItems([]));
    }, 350);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [text]);

  async function runSearch() {
    const q = text.trim();
    if (q.length < 3) {
      setNote("Enter at least 3 characters to search an address.");
      return;
    }
    setBusy(true);
    setNote("");
    try {
      const data = await api.get("/maps/geocode", { params: { address: q } });
      const results = Array.isArray(data?.results) && data.results.length ? data.results : data?.lat != null ? [data] : [];
      if (!results.length) {
        setItems([]);
        setNote("No matching places found. Click the map to set a pin.");
        return;
      }
      if (results.length === 1) {
        setItems([]);
        setText(results[0].address || q);
        onPick(results[0]);
      } else {
        setItems(results.map((r, i) => ({ id: `nom-${i}`, text: r.address, lat: r.lat, lng: r.lng, address: r.address, kind: "osm" })));
      }
    } catch {
      setItems([]);
      setNote("Address not found or search unavailable. Enter the address manually or click on the map.");
    } finally {
      setBusy(false);
    }
  }

  async function choose(item) {
    setItems([]);
    setText(item.text);
    if (item.kind === "google") {
      try {
        const data = await api.get("/maps/place/" + encodeURIComponent(item.id), { params: { session: token.current } });
        onPick({ ...data, address: data.address || item.text });
      } catch {
        setNote("Place unavailable. Select a point on the map.");
      }
      token.current = crypto.randomUUID();
      return;
    }
    onPick({ lat: item.lat, lng: item.lng, address: item.address || item.text });
  }

  return (
    <div className="ef-map-search">
      <input
        type="search"
        className="ef-map-search-input"
        aria-label={t("Search address")}
        placeholder={placeholder}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          if (!USE_GOOGLE && items.length) setItems([]);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            e.stopPropagation();
            if (items[0]) choose(items[0]);
            else runSearch();
          }
        }}
      />
      <button type="button" className="ef-map-search-btn" disabled={busy} onClick={runSearch}>
        <Search size={14} /> {busy ? t("Searching…") : t("Search")}
      </button>
      {!!items.length && (
        <ul role="listbox" aria-label={t("Address suggestions")} className="ef-map-search-list">
          {items.map((it) => (
            <li
              key={it.id}
              role="option"
              aria-selected="false"
              className="ef-map-search-item"
              onMouseDown={(e) => {
                e.preventDefault();
                choose(it);
              }}
            >
              {it.text}
            </li>
          ))}
          <li className="ef-map-search-credit">
            {USE_GOOGLE ? "Powered by Google" : "Geocoding by OpenStreetMap Nominatim"}
          </li>
        </ul>
      )}
      {note && <small className="block basis-full text-amber-800">{note}</small>}
    </div>
  );
}
