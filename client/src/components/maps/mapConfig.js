// Shared free-first map configuration, endpoints, attributions, and EasyFIX palette tokens.

export const DEFAULT_CENTER = [80.4365, 16.3067]; // [lng, lat] Guntur service region

export const PALETTE = {
  sidebar: "#EBDAFF",
  lavender: "#CCA3FF",
  purple: "#6941A5",
  ink: "#242438",
  steel: "#C5DCF5",
  sage: "#C9E6D9",
  white: "#FFFFFF",
};

export const MARKER = {
  booking: "#6941A5",
  unassigned: "#B42318",
  worker: "#1F7A4D",
  busy: "#B54708",
  travelling: "#1D5FA8",
  locality: "#242438",
};

export const USE_GOOGLE =
  import.meta.env.VITE_MAP_PROVIDER === "google" &&
  Boolean(import.meta.env.VITE_GOOGLE_MAPS_API_KEY);

export const OSM_TILE_URL =
  import.meta.env.VITE_OSM_TILE_URL ||
  import.meta.env.VITE_TILE_URL ||
  "https://tile.openstreetmap.org/{z}/{x}/{y}.png";

export const OSM_ATTRIBUTION =
  import.meta.env.VITE_OSM_ATTRIBUTION ||
  import.meta.env.VITE_TILE_ATTRIBUTION ||
  '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors';

// Sentinel-2 cloudless 2016: the edition that covers India and is licensed CC BY 4.0, which allows commercial use.
// Later editions are CC BY-NC-SA (non-commercial). A sharper licensed provider can be set with VITE_SATELLITE_TILE_URL.
export const SATELLITE_TILE_URL =
  import.meta.env.VITE_SATELLITE_TILE_URL ||
  "https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/GoogleMapsCompatible/{z}/{y}/{x}.jpg";

export const SATELLITE_MAX_ZOOM = Number(import.meta.env.VITE_SATELLITE_MAX_ZOOM) || 15;

export const SATELLITE_ATTRIBUTION =
  import.meta.env.VITE_SATELLITE_ATTRIBUTION ||
  '<a href="https://s2maps.eu" target="_blank" rel="noreferrer">Sentinel-2 cloudless</a> by <a href="https://eox.at" target="_blank" rel="noreferrer">EOX IT Services GmbH</a> (contains modified Copernicus Sentinel data 2016) <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a>';

export const validCoord = (c) =>
  Array.isArray(c) &&
  c.length === 2 &&
  c.every((n) => n != null && n !== "" && Number.isFinite(Number(n)));

export const toLatLng = ([lng, lat]) => [Number(lat), Number(lng)];

export const escapeHtml = (t) =>
  String(t ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]),
  );

/** A circle of `km` around a point, as an outline. */
export function ring([lng, lat], km) {
  const points = Array.from({ length: 73 }, (_, i) => {
    const a = (i / 72) * 2 * Math.PI;
    return [lng + (km / (111.32 * Math.cos((lat * Math.PI) / 180))) * Math.cos(a), lat + (km / 110.574) * Math.sin(a)];
  });
  return { type: "Polygon", coordinates: [points] };
}
