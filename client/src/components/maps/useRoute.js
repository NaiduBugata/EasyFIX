// Road route for one booking or verification visit. It is kept outside the map view, so changing the view never loses it.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../services/api";
import { validCoord } from "./mapConfig";

export const JOURNEY = ["Assigned", "On the way"];
const EVERY = 10000; // shortest time between two route updates
const OFF_ROUTE = 60; // metres away from the route that count as leaving it
const ARRIVED = 40; // metres left at which the destination is reached
const ERRORS = {
  maps_no_route: "No road route was found between these locations.",
  maps_no_destination: "The destination has no map location.",
  maps_no_position: "The professional's live location is not available right now.",
  maps_journey_closed: "This journey has ended.",
  maps_visit_closed: "This verification visit is complete.",
};
const GPS = {
  1: "Location access is blocked. Allow location for EasyFIX in your browser, then try again.",
  2: "Your current location is unavailable. Check that location is turned on for this device, then try again.",
  3: "Your current location took too long. Move to an open area, then try again.",
};
const describe = (e) => {
  const code = e.response?.data?.detail;
  if (ERRORS[code]) return ERRORS[code];
  if (e.response?.status === 429) return "Too many map requests. Try again in a minute.";
  if (e.response?.status === 403) return "You do not have access to this route.";
  return e.response ? "The road route service is not available right now." : "The road route could not be loaded. Check your network connection.";
};

const between = ([a, b], [c, d]) => Math.hypot((c - a) * 110540, (d - b) * 111320 * Math.cos((a * Math.PI) / 180));
export const length = (path) => path.reduce((sum, p, i) => (i ? sum + between(path[i - 1], p) : 0), 0);

// Where a traveller at [lng, lat] is on a known route: what is left of it, and how far away from it they are.
function follow(data, at) {
  const { path } = data;
  const [y, x] = [Number(at[1]), Number(at[0])];
  const kx = 111320 * Math.cos((y * Math.PI) / 180), ky = 110540;
  let best = null;
  for (let i = 1; i < path.length; i += 1) {
    const ax = (path[i - 1][1] - x) * kx, ay = (path[i - 1][0] - y) * ky;
    const dx = (path[i][1] - x) * kx - ax, dy = (path[i][0] - y) * ky - ay;
    const s = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
    const off = Math.hypot(ax + s * dx, ay + s * dy);
    if (!best || off < best.off) best = { off, i, at: [path[i - 1][0] + s * (path[i][0] - path[i - 1][0]), path[i - 1][1] + s * (path[i][1] - path[i - 1][1])] };
  }
  const left = [best.at, ...path.slice(best.i)];
  const share = Math.min(1, length(left) / (length(path) || 1));
  const steps = data.steps.filter((s) => s.index >= best.i).map((s) => ({ ...s, index: s.index - best.i + 1 }));
  return { off: best.off, path: left, steps, metres: Math.round(data.metres * share), seconds: Math.round(data.seconds * share) };
}

// route: booking id, or "visit:<worker id>". own: the viewer is the traveller. origin: the viewer's known position.
// stamp: changes whenever a watched traveller's position changes. live: the viewer is navigating, so GPS is followed.
// The traveller's progress is worked out here from the known route. The server is asked again only when they leave it.
export function useRoute({ route, own, origin, stamp, live }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [gpsError, setGpsError] = useState("");
  const [loading, setLoading] = useState(false);
  const [gps, setGps] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [ask, setAsk] = useState(0);
  const [lost, setLost] = useState(false);
  const lastAt = useRef(0);
  const choice = useRef(0);
  const away = useRef(0);
  const given = validCoord(origin) ? origin.map(Number) : null;
  const from = own ? gps?.at || given : null;
  const fromRef = useRef(from);
  fromRef.current = from;
  const accuracyRef = useRef(0);
  accuracyRef.current = gps?.accuracy || 0;
  const locate = Boolean(route && own && (live || !given));

  useEffect(() => {
    setData(null);
    setError("");
    setGpsError("");
    setGps(null);
    setLost(false);
    lastAt.current = 0;
    choice.current = 0;
    away.current = 0;
  }, [route]);

  useEffect(() => {
    if (!locate) {
      setGpsError("");
      return;
    }
    if (!navigator.geolocation) return setGpsError("Location is not supported by this browser.");
    const id = navigator.geolocation.watchPosition(
      ({ coords, timestamp }) => {
        setGpsError("");
        setGps((old) => {
          // Late or very rough positions never replace a good one.
          if (old && (timestamp < old.time || (coords.accuracy > 200 && old.accuracy <= 200 && timestamp - old.time < 60000))) return old;
          const heading = coords.speed > 0.7 && Number.isFinite(coords.heading) ? coords.heading : old?.heading;
          return { at: [coords.longitude, coords.latitude], accuracy: coords.accuracy, heading, time: timestamp };
        });
      },
      (e) => setGpsError(GPS[e.code] || GPS[2]),
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 2000 },
    );
    return () => navigator.geolocation.clearWatch(id);
  }, [locate, route, attempt]);

  // The traveller asks once their position is known; a watcher asks when the traveller's position changes.
  const sig = own ? (from ? "own" : "") : "watch:" + (stamp || "");
  useEffect(() => {
    if (!route || !sig) return;
    let current = true;
    const timer = setTimeout(async () => {
      lastAt.current = Date.now();
      setLoading(true);
      try {
        const [kind, id] = route.startsWith("visit:") ? ["visit", route.slice(6)] : ["route", route];
        const at = fromRef.current;
        const params = own ? { origin_lng: at[0], origin_lat: at[1], accuracy: Math.min(100000, accuracyRef.current), choice: choice.current } : undefined;
        const next = await api.get(`/maps/${kind}/${encodeURIComponent(id)}`, { params });
        if (!current) return;
        choice.current = 0;
        away.current = 0;
        // A start away from any road (a yard, a field) is not a wrong turn, so that gap is allowed for.
        setData(own ? { ...next, gap: between([at[1], at[0]], next.path[0]) } : next);
        setLost(false);
        setError("");
      } catch (e) {
        if (!current) return;
        setError(describe(e));
        if ([403, 404, 409].includes(e.response?.status)) setData(null);
      } finally {
        if (current) setLoading(false);
      }
    }, Math.max(0, lastAt.current + EVERY - Date.now()));
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [route, sig, attempt, ask]);

  const place = from ? from.map((n) => n.toFixed(5)).join() : "";
  const progress = useMemo(() => (own && data?.path?.length > 1 && place ? follow(data, place.split(",")) : null), [own, data, place]);
  // Leaving the route counts only when it is clearly more than the GPS error, and twice in a row while GPS is followed.
  useEffect(() => {
    if (!progress) return;
    if (progress.off <= Math.max(OFF_ROUTE + data.gap, Math.min(gps?.accuracy || 0, 300))) {
      away.current = 0;
      return;
    }
    away.current += 1;
    if (away.current < (gps ? 2 : 1)) return;
    away.current = 0;
    setLost(true);
    setAsk((n) => n + 1);
  }, [progress]);

  const retry = useCallback(() => {
    lastAt.current = 0;
    setError("");
    setGpsError("");
    setAttempt((n) => n + 1);
  }, []);
  const choose = useCallback((n) => {
    lastAt.current = 0;
    choice.current = n;
    setAsk((k) => k + 1);
  }, []);
  const shown = useMemo(() => {
    if (!route || !data) return null;
    if (!progress) return data;
    const { off, ...rest } = progress;
    const time = gps ? gps.time / 1000 : data.updated;
    return { ...data, ...rest, km: Math.round(rest.metres / 100) / 10, minutes: Math.max(1, Math.round(rest.seconds / 60)), eta: Date.now() / 1000 + rest.seconds, updated: time, stale: false };
  }, [route, data, progress, gps]);
  return {
    data: shown,
    error: route ? error || gpsError : "",
    loading,
    lost: Boolean(shown && lost),
    arrived: Boolean(own && progress && progress.off <= OFF_ROUTE + data.gap && progress.metres <= ARRIVED),
    retry,
    choose,
    at: route ? gps?.at : null,
    from: route ? from : null,
    heading: gps?.heading,
    accuracy: gps?.accuracy,
  };
}

// Everything a booking map needs for the signed-in person. Positions and routes exist only during the journey.
export function bookingRoute(j, role, self) {
  const travelling = Boolean(j.worker || j.contact) && Boolean(j.location?.coordinates) && (JOURNEY.includes(j.status) || (role === "worker" && j.status === "Confirmed"));
  const mine = role === "worker" && self?.locationSource !== "locality" && self?.location?.coordinates;
  const position = travelling ? mine || j.tracking?.coordinates || null : null;
  return {
    position,
    props: travelling
      ? { route: j._id, routeOwn: role === "worker", routeOrigin: mine || undefined, routeStamp: j.trackedAt, routeStatus: j.status, routeAccuracy: role === "worker" ? self?.accuracy : j.trackingAccuracy }
      : {},
  };
}
