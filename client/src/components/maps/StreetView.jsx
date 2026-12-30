// Street View: genuine street-level photographs from Panoramax and KartaView, both openly licensed, shown over the map.
// The map stays in place underneath, so the booking, route and navigation are untouched by looking around.
// 360 degree photographs can be turned in every direction (Panorama.jsx). Ordinary ones can be moved and zoomed.
// Both can be followed along the street. Nothing is shown in their place where no photograph exists.
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronLeft, ChevronRight, ImageOff, Map as MapIcon, Maximize2, Minimize2, Minus, Plus, Shuffle } from "lucide-react";
import { api } from "../../services/api";
import Panorama from "./Panorama";

const TRIES = 8; // photos skipped in a row when their files no longer exist
const MAX_SCALE = 4;
const NEAR = 2000; // metres; photos farther away are offered, not shown as if they were this place
// Photos reached along the street come without a distance, so it is worked out here.
const metres = (place, p) => {
  const [lng, lat] = place.split(",").map(Number);
  return Math.round(Math.hypot((p.lat - lat) * 110540, (p.lng - lng) * 111320 * Math.cos((lat * Math.PI) / 180)));
};
const distance = (m, t) => (m < 1000 ? t("{{n}} m from this location", { n: m }) : t("{{n}} km from this location", { n: (m / 1000).toFixed(1) }));
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

export default function StreetView({ focus, full, onFullscreen, onBack }) {
  const { t } = useTranslation();
  const [near, setNear] = useState(null);
  const [drive, setDrive] = useState([]);
  const [photo, setPhoto] = useState(null);
  const [file, setFile] = useState(0);
  const [ready, setReady] = useState(false);
  const [problem, setProblem] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [look, setLook] = useState({ scale: 1, x: 0, y: 0 });
  const pano = useRef(null);
  const boxRef = useRef(null);
  const imgRef = useRef(null);
  const dragRef = useRef(null);
  const skipped = useRef(0);
  const step = useRef(0); // the direction last moved in: -1, 1, or 0 for a nearby photo
  const place = focus.map((n) => Number(n).toFixed(4)).join();

  const show = useCallback((p) => {
    setPhoto(p);
    setFile(0);
    setReady(false);
    setLook({ scale: 1, x: 0, y: 0 });
  }, []);

  useEffect(() => {
    let current = true;
    const [lng, lat] = place.split(",").map(Number);
    setNear(null);
    setDrive([]);
    setPhoto(null);
    setProblem("");
    skipped.current = 0;
    step.current = 0;
    api
      .get("/maps/street", { params: { lat, lng } })
      .then((rows) => {
        if (!current) return;
        setNear(rows);
        if (rows[0]?.away <= NEAR) show(rows[0]);
      })
      .catch((e) => current && setProblem(e.response?.status === 401 ? "Sign in to EasyFIX to use Street View." : "Street photos could not be loaded. Check your network connection, then try again."));
    return () => {
      current = false;
    };
  }, [place, attempt, show]);

  const sequence = photo?.sequence;
  useEffect(() => {
    if (!sequence) return;
    let current = true;
    setDrive([]);
    api
      .get("/maps/street/" + sequence)
      .then((rows) => current && setDrive(rows))
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [sequence]);

  const index = photo ? drive.findIndex((p) => p.id === photo.id) : -1;
  const move = (by) => {
    const next = index >= 0 && drive[index + by];
    if (!next) return false;
    step.current = by;
    show(next);
    return true;
  };
  const other = () => {
    const others = near.filter((p, i) => near.findIndex((q) => q.sequence === p.sequence) === i);
    const at = others.findIndex((p) => p.sequence === sequence);
    step.current = 0;
    show(others[(at + 1) % others.length]);
  };
  // Some listed photos no longer have a file. The next one is tried, a limited number of times.
  const failed = () => {
    if (file + 1 < photo.urls.length) return setReady(false), setFile(file + 1);
    skipped.current += 1;
    if (skipped.current < TRIES) {
      if (step.current && move(step.current)) return;
      const next = near[near.findIndex((p) => p.id === photo.id) + 1];
      if (!step.current && next) return show(next);
    }
    setPhoto(null);
    setProblem("The street photos recorded for this location can no longer be opened.");
  };

  // How far the picture can move before its edge would show.
  const limit = useCallback((next) => {
    const box = boxRef.current, img = imgRef.current;
    if (!box || !img) return next;
    const scale = clamp(next.scale, 1, MAX_SCALE);
    const mx = Math.max(0, (img.offsetWidth * scale - box.clientWidth) / 2);
    const my = Math.max(0, (img.offsetHeight * scale - box.clientHeight) / 2);
    return { scale, x: clamp(next.x, -mx, mx), y: clamp(next.y, -my, my) };
  }, []);
  const zoom = useCallback((by) => pano.current ? pano.current.zoom(by) : setLook((l) => limit({ scale: l.scale * by, x: l.x * by, y: l.y * by })), [limit]);

  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const wheel = (e) => {
      e.preventDefault();
      zoom(e.deltaY < 0 ? 1.2 : 1 / 1.2);
    };
    box.addEventListener("wheel", wheel, { passive: false });
    const size = new ResizeObserver(() => setLook((l) => limit(l)));
    size.observe(box);
    return () => {
      box.removeEventListener("wheel", wheel);
      size.disconnect();
    };
  }, [zoom, limit]);

  const keys = (e) => {
    const by = { ArrowLeft: [60, 0], ArrowRight: [-60, 0], ArrowUp: [0, 60], ArrowDown: [0, -60] }[e.key];
    if (by && pano.current) pano.current.turn(-by[0] / 300, by[1] / 300);
    else if (by) setLook((l) => limit({ ...l, x: l.x + by[0], y: l.y + by[1] }));
    else if (e.key === "+" || e.key === "=") zoom(1.3);
    else if (e.key === "-") zoom(1 / 1.3);
    else return;
    e.preventDefault();
  };
  const far = near && !photo && !problem && near[0]?.away > NEAR ? near[0] : null;
  const drives = near ? new Set(near.map((p) => p.sequence)).size : 0;
  const message = problem || (near && !near.length ? "Street View is not available here yet. Nobody has shared street photos of this area." : "");

  return (
    <div className="ef-street">
      <div
        className="ef-street-view"
        ref={boxRef}
        tabIndex={photo ? 0 : -1}
        role="img"
        aria-label={t("Street photo")}
        onKeyDown={keys}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          dragRef.current = [e.clientX, e.clientY];
        }}
        onPointerMove={(e) => {
          if (!dragRef.current) return;
          const [x, y] = dragRef.current;
          dragRef.current = [e.clientX, e.clientY];
          if (pano.current) return pano.current.turn((x - e.clientX) / 320, (e.clientY - y) / 320);
          setLook((l) => limit({ ...l, x: l.x + e.clientX - x, y: l.y + e.clientY - y }));
        }}
        onPointerUp={() => (dragRef.current = null)}
        onPointerCancel={() => (dragRef.current = null)}
      >
        {photo?.pano && <Panorama key={photo.id + file} ref={pano} src={photo.urls[file]} onReady={() => ((skipped.current = 0), setReady(true))} onError={failed} />}
        {photo && !photo.pano && (
          <img
            key={photo.id + file}
            ref={imgRef}
            src={photo.urls[file]}
            alt=""
            draggable={false}
            referrerPolicy="no-referrer"
            style={{ transform: `translate(calc(-50% + ${look.x}px), calc(-50% + ${look.y}px)) scale(${look.scale})`, opacity: ready ? 1 : 0 }}
            onLoad={() => {
              skipped.current = 0;
              setReady(true);
            }}
            onError={failed}
          />
        )}
      </div>
      {!message && !far && !ready && <p className="ef-map-status" role="status">{t("Loading street photos…")}</p>}
      {(message || far) && (
        <div className="ef-street-empty" role="alert">
          <ImageOff size={28} aria-hidden="true" />
          <p>{message ? t(message) : <><b>{t("There are no street photos of this place yet.")}</b><span>{t("The nearest ones are {{n}} km away.", { n: (far.away / 1000).toFixed(1) })}</span></>}</p>
          <div className="ef-btn-row">
            <button type="button" className="ef-btn ef-btn-primary ef-btn-sm" onClick={onBack}>
              <MapIcon size={14} /> {t("Back to map")}
            </button>
            {far && <button type="button" className="ef-btn ef-btn-secondary ef-btn-sm" onClick={() => show(far)}>{t("Show nearest photos")}</button>}
            {problem && (
              <button type="button" className="ef-btn ef-btn-secondary ef-btn-sm" onClick={() => setAttempt((n) => n + 1)}>
                {t("Retry")}
              </button>
            )}
          </div>
        </div>
      )}
      {photo && (
        <>
          <div className="ef-map-controls">
            {[
              ["Zoom in", Plus, () => zoom(1.3), !photo.pano && look.scale >= MAX_SCALE],
              ["Zoom out", Minus, () => zoom(1 / 1.3), !photo.pano && look.scale <= 1],
              ["Previous photo", ChevronLeft, () => move(-1), index < 1],
              ["Next photo", ChevronRight, () => move(1), index < 0 || index >= drive.length - 1],
              ["Another view nearby", Shuffle, other, drives < 2],
              [full ? "Exit fullscreen" : "Fullscreen", full ? Minimize2 : Maximize2, onFullscreen],
            ].map(([name, Icon, act, off]) => (
              <button key={name} type="button" aria-label={t(name)} title={t(name)} disabled={off} onClick={act}>
                <Icon size={16} />
              </button>
            ))}
          </div>
          <div className="ef-map-foot">
            <div className="ef-map-bar">
              <p className="ef-map-legend">
                {photo.pano && <span>{t("360° photo")}</span>}
                <span>{distance(photo.away ?? metres(place, photo), t)}</span>
                {photo.date && <span>{t("Taken {{date}}", { date: new Date(photo.date + "T00:00:00").toLocaleDateString("en-IN", { dateStyle: "medium" }) })}</span>}
              </p>
              <p className="ef-map-credit">
                <a href={photo.page} target="_blank" rel="noreferrer">{photo.source}</a>
                {photo.by && <span>{photo.by}</span>}
                <a href={photo.licenceUrl} target="_blank" rel="noreferrer">{photo.licence}</a>
              </p>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
