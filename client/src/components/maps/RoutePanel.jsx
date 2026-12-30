// Route summary, next turn, directions and actions for one journey. Shown beside the map, or under it on small screens.
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ArrowUp, ArrowUpLeft, ArrowUpRight, CornerUpLeft, CornerUpRight, Crosshair, Flag, Navigation, RefreshCw, RotateCw, Route, Square, Undo2, Volume2, VolumeX } from "lucide-react";
import { Fields, Status } from "../admin/ui";
import { length } from "./useRoute";

const clock = (ts, seconds) => new Date(ts * 1000).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", timeStyle: seconds ? "medium" : "short" });
const useUnits = () => {
  const { t } = useTranslation();
  return {
    far: (m) => (m < 1000 ? t("{{n}} m", { n: Math.max(10, Math.round(m / 10) * 10) }) : t("{{n}} km", { n: (m / 1000).toFixed(1) })),
    time: (min) => (min < 60 ? t("{{n}} min", { n: min }) : t("{{h}} h {{n}} min", { h: Math.floor(min / 60), n: min % 60 })),
  };
};
const TURNS = { left: "Turn left", right: "Turn right", "slight left": "Keep slightly left", "slight right": "Keep slightly right", "sharp left": "Turn sharp left", "sharp right": "Turn sharp right", straight: "Continue straight", uturn: "Make a U-turn" };
function instruction(s, t) {
  const road = s.road ? " " + t("onto {{road}}", { road: s.road }) : "";
  if (s.type === "depart") return t("Start") + road;
  if (s.type === "arrive") return t("Arrive at the destination");
  if (s.type.startsWith("exit r")) return t("Leave the roundabout") + road;
  if (s.type === "roundabout" || s.type === "rotary") return (s.exit ? t("At the roundabout, take exit {{n}}", { n: s.exit }) : t("Enter the roundabout")) + road;
  return t(TURNS[s.modifier] || "Continue straight") + road;
}
export function routeText(data, t) {
  return t("By road") + ": " + data.km + " km, " + data.minutes + " min";
}

const ICONS = { left: CornerUpLeft, "sharp left": CornerUpLeft, right: CornerUpRight, "sharp right": CornerUpRight, "slight left": ArrowUpLeft, "slight right": ArrowUpRight, uturn: Undo2 };
const iconFor = (s) => (s.type === "arrive" ? Flag : /round|rotary/.test(s.type) ? RefreshCw : ICONS[s.modifier] || ArrowUp);
const VOICE_KEY = "easyfix.voice";
const canSpeak = typeof window !== "undefined" && "speechSynthesis" in window;

// Speaks the next turn when it comes up, and again shortly before it. Telugu is used when the device has a Telugu voice.
function useVoice(on, step, metres, arrived) {
  const { i18n } = useTranslation();
  const said = useRef("");
  const key = !on ? "" : arrived ? "arrived" : step ? [step.at.join(), step.type, metres <= 80 ? "now" : metres <= 400 ? "soon" : "next"].join("|") : "";
  useEffect(() => {
    if (!key || said.current === key) return;
    said.current = key;
    const telugu = i18n.language?.startsWith("te") && window.speechSynthesis.getVoices().some((v) => v.lang.startsWith("te"));
    const t = i18n.getFixedT(telugu ? "te" : "en");
    const far = metres < 1000 ? t("{{n}} metres", { n: Math.max(10, Math.round(metres / 10) * 10) }) : t("{{n}} kilometres", { n: (metres / 1000).toFixed(1) });
    const words = arrived ? t("You have reached the destination.") : (metres > 80 ? t("in {{distance}}", { distance: far }) + ", " : "") + instruction(step, t);
    const say = new SpeechSynthesisUtterance(words);
    say.lang = telugu ? "te-IN" : "en-IN";
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(say);
  }, [key]);
  useEffect(() => {
    if (!on || !canSpeak) return;
    return () => window.speechSynthesis.cancel();
  }, [on]);
}

export default function RoutePanel({ state, status, own, accuracy, nav, following, onStart, onStop, onWhole, onRecenter, onChoose }) {
  const { t } = useTranslation();
  const { far, time } = useUnits();
  const { data, error, loading, lost, arrived, retry } = state;
  const [voice, setVoice] = useState(() => localStorage.getItem(VOICE_KEY) === "on");
  const turns = data?.steps?.filter((s) => s.type !== "depart") || [];
  const [next, after] = turns;
  const toNext = next ? length(data.path.slice(0, next.index + 1)) : 0;
  const poor = accuracy > 100;
  useVoice(Boolean(nav && voice && canSpeak && !lost), next, toNext, arrived);
  const NextIcon = next && iconFor(next);
  return (
    <div className="ef-panel ef-route" data-nav={nav || undefined} role="group" aria-label={t("Road route")}>
      {data ? (
        <Fields
          columns={2}
          items={[
            ["Total distance", far(data.totalMetres ?? data.metres)],
            ["Remaining distance", far(data.metres)],
            ["Travel time", time(data.minutes)],
            ["Estimated arrival", clock(data.eta)],
            [data.stale ? "Last known location" : "Location updated", clock(data.updated, true)],
            status && ["Status", <Status value={status} />],
          ]}
        />
      ) : (
        !error && <p className="ef-muted" role="status">{t(loading || own ? "Finding the road route…" : "Waiting for the live location…")}</p>
      )}
      {data?.stale && <p className="ef-note" data-tone="warning">{t("The live location has stopped updating. Distance and arrival are from the last known location.")}</p>}
      {data && poor && <p className="ef-note" data-tone="warning">{t("Location accuracy is low (about {{n}} m), so the route may start from a nearby road.", { n: Math.round(accuracy) })}</p>}
      {error && <p className="ef-note" data-tone="warning" role="alert">{t(error)}{data ? " " + t("Showing the last route received.") : ""}</p>}
      {own && data && lost && !error && <p className="ef-note" data-tone="info" role="status">{t("You have left the route. Finding a new one from your location…")}</p>}
      {own && arrived && <p className="ef-note" data-tone="success" role="status">{t("You have reached the destination.")} {t("Record your arrival yourself. It is not marked automatically.")}</p>}
      {own && next && !lost && !arrived && (
        <div className="ef-route-next" role="status">
          <NextIcon size={22} aria-hidden="true" />
          <div>
            <b>{instruction(next, t)}</b>
            <span className="ef-muted">{t("in {{distance}}", { distance: far(toNext) })}</span>
            {after && <span className="ef-muted">{t("Then")}: {instruction(after, t)}</span>}
          </div>
        </div>
      )}
      <div className="ef-btn-row">
        {own && !nav && (
          <button type="button" className="ef-btn ef-btn-primary ef-btn-sm" onClick={onStart}>
            <Navigation size={14} /> {t("Start Navigation")}
          </button>
        )}
        {own && nav && (
          <button type="button" className="ef-btn ef-btn-primary ef-btn-sm" onClick={onStop}>
            <Square size={14} /> {t("Stop Navigation")}
          </button>
        )}
        {data && (
          <button type="button" className="ef-btn ef-btn-secondary ef-btn-sm" onClick={onWhole}>
            <Route size={14} /> {t("Show Complete Route")}
          </button>
        )}
        {data && (
          <button type="button" className="ef-btn ef-btn-secondary ef-btn-sm" aria-pressed={nav ? following : undefined} onClick={onRecenter}>
            <Crosshair size={14} /> {t("Recenter Map")}
          </button>
        )}
        {(own || error) && (
          <button type="button" className="ef-btn ef-btn-secondary ef-btn-sm" disabled={loading} onClick={retry}>
            <RotateCw size={14} /> {t("Retry Route")}
          </button>
        )}
        {own && nav && canSpeak && (
          <button
            type="button"
            className="ef-btn ef-btn-secondary ef-btn-sm"
            aria-pressed={voice}
            onClick={() => {
              localStorage.setItem(VOICE_KEY, voice ? "off" : "on");
              setVoice(!voice);
            }}
          >
            {voice ? <Volume2 size={14} /> : <VolumeX size={14} />} {t(voice ? "Voice on" : "Voice off")}
          </button>
        )}
      </div>
      {own && data?.others?.length > 0 && (
        <div className="ef-route-others">
          <b>{t("Other routes")}</b>
          {data.others.map((x, i) => (
            <button key={i} type="button" className="ef-btn ef-btn-ghost ef-btn-sm" disabled={loading} onClick={() => onChoose(i + 1)}>
              {far(x.metres)}, {time(x.minutes)}
            </button>
          ))}
        </div>
      )}
      {own && turns.length > 0 && !lost && (
        <details open={window.innerWidth >= 1024 || undefined}>
          <summary>{t("Navigation instructions")}</summary>
          <ol className="ef-list ef-list-scroll">
            {turns.map((s) => {
              const Icon = iconFor(s);
              return (
                <li key={s.at.join() + s.type + s.index} className="ef-list-item">
                  <Icon size={16} aria-hidden="true" />
                  <span className="ef-cell-main">{instruction(s, t)}</span>
                  {s.metres > 0 && <span className="ef-muted ef-nowrap">{far(s.metres)}</span>}
                </li>
              );
            })}
          </ol>
        </details>
      )}
    </div>
  );
}
